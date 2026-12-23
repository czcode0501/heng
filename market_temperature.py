"""US market temperature: one number for how much total equity exposure is allowed.

仓位上限 = min(1, 15% ÷ VIX) × (1 − 超出历史平均的回撤概率)

- 15% ÷ VIX：市场预期波动越大，仓位越低。
- 回撤概率：当前综合风险分所在档位，历史上“之后 20 个交易日最多跌 5% 以上”的频率。
  只用当时已经知道结果的历史逐日滚动计算，不使用未来数据。

移植自期权看板的 market/model.py。原版还用约 500 只标普成分股计算宽度；历史回放中去掉这四个
因子后结果几乎不变（年化 8.20% 对 8.18%，最大回撤相同），因此这里只需要 11 个指数和 ETF。
它能识别风险，不能预测涨跌。
"""

from __future__ import annotations

import json
import math
import threading
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

HORIZON = 20
DRAWDOWN_EVENT = -0.05
PERCENTILE_WINDOW = 1260
PERCENTILE_MINIMUM = 250
BINS = 10
PRIOR_STRENGTH = 20
WARMUP = 500
VOLATILITY_TARGET = 0.15
HISTORY_START = "2000-01-01"
MAX_AGE_DAYS = 7  # 超过一周的结果不再用于控制仓位
REFRESH_SECONDS = 6 * 60 * 60
RETRY_SECONDS = 5 * 60
SYMBOLS = ("^GSPC", "SPY", "RSP", "IWM", "SMH", "HYG", "LQD", "^VIX", "^VIX3M", "^TNX", "DX-Y.NYB")
CACHE_PATH = Path(__file__).resolve().parent / ".cache" / "market-temperature.json"

# 因子：组名，数值越高是否越危险
FACTORS = {
    "trend_dist": ("趋势", False),
    "trend_slope": ("趋势", False),
    "rsp_spy": ("宽度", False),
    "hyg_lqd": ("信用与流动性", False),
    "tnx_chg": ("信用与流动性", True),
    "dxy_chg": ("信用与流动性", True),
    "vix": ("波动", True),
    "vix_ratio": ("波动", True),
    "rv20": ("波动", True),
    "dist_days": ("量能", True),
    "iwm_spy": ("风险偏好", False),
    "smh_spy": ("风险偏好", False),
}
GROUPS = ("趋势", "宽度", "信用与流动性", "波动", "量能", "风险偏好")

_LOCK = threading.Lock()
_STATE: dict[str, object] = {"checked": 0.0, "result": None}


def _factors(series: dict[str, list[dict]]):
    import numpy as np
    import pandas as pd

    missing = [symbol for symbol in SYMBOLS if not series.get(symbol)]
    if missing:
        raise ValueError(f"市场温度缺少序列: {', '.join(missing)}")
    index = pd.Index([row["date"] for row in series["^GSPC"]])
    close = {
        symbol: pd.Series({row["date"]: row["close"] for row in series[symbol]}, dtype=float).reindex(index).ffill()
        for symbol in SYMBOLS
    }
    spy_volume = pd.Series({row["date"]: row["volume"] for row in series["SPY"]}, dtype=float).reindex(index)

    def relative(left: str, right: str):
        return close[left] / close[left].shift(20) - close[right] / close[right].shift(20)

    spx = close["^GSPC"]
    ma50 = spx.rolling(50).mean()
    factors = pd.DataFrame({
        "trend_dist": spx / spx.rolling(200).mean() - 1,
        "trend_slope": ma50 / ma50.shift(20) - 1,
        "rsp_spy": relative("RSP", "SPY"),
        "hyg_lqd": relative("HYG", "LQD"),
        "tnx_chg": close["^TNX"] - close["^TNX"].shift(20),
        "dxy_chg": close["DX-Y.NYB"] / close["DX-Y.NYB"].shift(20) - 1,
        "vix": close["^VIX"],
        "vix_ratio": close["^VIX"] / close["^VIX3M"],
        "rv20": np.log(spx).diff().rolling(20).std() * math.sqrt(252),
        "dist_days": ((close["SPY"].pct_change() <= -0.002) & (spy_volume > spy_volume.shift(1))).astype(float).rolling(25).sum(),
        "iwm_spy": relative("IWM", "SPY"),
        "smh_spy": relative("SMH", "SPY"),
    })
    return factors, spx, close["^VIX"]


def _composite(factors):
    import pandas as pd

    scores = {}
    for name, (_, high_is_risk) in FACTORS.items():
        percentile = factors[name].rolling(PERCENTILE_WINDOW, min_periods=PERCENTILE_MINIMUM).rank(pct=True)
        scores[name] = (percentile if high_is_risk else 1 - percentile) * 100
    scores = pd.DataFrame(scores)
    groups = pd.DataFrame({
        group: scores[[name for name, (owner, _) in FACTORS.items() if owner == group]].mean(axis=1) for group in GROUPS
    })
    return groups.mean(axis=1).where(groups.notna().sum(axis=1) >= 4), groups


def _drawdown_events(closes: list[float]) -> list[bool | None]:
    events: list[bool | None] = [None] * len(closes)
    for i in range(len(closes) - HORIZON):
        events[i] = min(closes[i + 1 : i + 1 + HORIZON]) / closes[i] - 1 <= DRAWDOWN_EVENT
    return events


def temperature_history(series: dict[str, list[dict]]) -> list[dict]:
    """Point-in-time daily cap; each row only uses data available at that close."""
    factors, spx, vix = _factors(series)
    composite, groups = _composite(factors)
    events = _drawdown_events(spx.tolist())
    bins = [None if value != value else min(int(value / 100 * BINS), BINS - 1) for value in composite]
    counts, hits = [0] * BINS, [0] * BINS
    rows = []
    for t, day in enumerate(composite.index):
        known = t - HORIZON  # 这一天的结果在第 t 天收盘时刚好确定
        if known >= 0 and bins[known] is not None:
            counts[bins[known]] += 1
            hits[bins[known]] += bool(events[known])
        total, current, vix_now = sum(counts), bins[t], float(vix.iloc[t])
        if current is None or total < WARMUP or not vix_now > 0:
            continue
        base = sum(hits) / total
        probability = (hits[current] + PRIOR_STRENGTH * base) / (counts[current] + PRIOR_STRENGTH)
        excess = max(0.0, probability - base) / max(1 - base, 1e-6)
        rows.append({
            "date": day,
            "cap": min(1.0, VOLATILITY_TARGET / (vix_now / 100)) * max(0.0, 1 - excess),
            "probability": probability,
            "baseProbability": base,
            "vix": vix_now,
            "composite": float(composite.iloc[t]),
            "groups": {group: float(groups[group].iloc[t]) for group in GROUPS if groups[group].iloc[t] == groups[group].iloc[t]},
        })
    return rows


def build_temperature(series: dict[str, list[dict]]) -> dict:
    rows = temperature_history(series)
    if not rows or rows[-1]["date"] != series["^GSPC"][-1]["date"]:
        raise ValueError("市场温度的历史数据不足")
    latest = rows[-1]
    return {
        "status": "live",
        "asOf": latest["date"],
        "positionCapPct": round(latest["cap"] * 100, 1),
        "vix": round(latest["vix"], 2),
        "drawdownProbabilityPct": round(latest["probability"] * 100, 1),
        "averageProbabilityPct": round(latest["baseProbability"] * 100, 1),
        "riskScore": round(latest["composite"], 1),
        "groups": {group: round(score, 1) for group, score in latest["groups"].items()},
    }


def fetch_history(start: str = HISTORY_START, now: datetime | None = None) -> dict[str, list[dict]]:
    """Long adjusted daily rows; today's unfinished session is excluded because the model uses closes."""
    import yfinance as yf

    current = now or datetime.now(ZoneInfo("America/New_York"))
    session_closed = (current.hour, current.minute) >= (16, 15)
    frame = yf.download(list(SYMBOLS), start=start, auto_adjust=True, group_by="ticker", progress=False, threads=True, timeout=20)
    result = {}
    for symbol in SYMBOLS:
        rows = frame[symbol].dropna(subset=["Close"])
        result[symbol] = [
            {"date": day.strftime("%Y-%m-%d"), "close": float(close), "volume": 0.0 if volume != volume else float(volume)}
            for day, close, volume in zip(rows.index, rows["Close"], rows["Volume"])
            if session_closed or day.strftime("%Y-%m-%d") < current.strftime("%Y-%m-%d")
        ]
    return result


def is_current(temperature: dict | None, today: date | None = None) -> bool:
    """Whether a stored result is recent enough to control exposure."""
    try:
        as_of = date.fromisoformat(str(temperature["asOf"]))
        cap = float(temperature["positionCapPct"])
    except (KeyError, TypeError, ValueError):
        return False
    return 0 <= cap <= 100 and (today or date.today()) - as_of <= timedelta(days=MAX_AGE_DAYS)


def _unavailable(issue: str) -> dict:
    return {"status": "error", "positionCapPct": None, "issue": issue}


def _read_cache(path: Path) -> dict | None:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def get_market_temperature(*, force: bool = False, fetcher=fetch_history, cache_path: Path = CACHE_PATH) -> dict:
    """Latest temperature. Never raises: falls back to a recent result, then to an explicit error state."""
    with _LOCK:
        now = time.time()
        if _STATE["result"] is not None and now < float(_STATE["checked"]):
            return dict(_STATE["result"])
        cached = _read_cache(cache_path)
        if not force and cached and 0 <= now - float(cached.get("fetchedAt") or 0) < REFRESH_SECONDS and is_current(cached):
            _STATE.update(result=cached, checked=float(cached["fetchedAt"]) + REFRESH_SECONDS)
            return dict(cached)
        try:
            result = {**build_temperature(fetcher()), "fetchedAt": now}
            cache_path.parent.mkdir(parents=True, exist_ok=True)
            temporary = cache_path.with_suffix(".tmp")
            temporary.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
            temporary.replace(cache_path)
            _STATE.update(result=result, checked=now + REFRESH_SECONDS)
        except Exception as error:
            issue = f"{type(error).__name__}: 市场温度数据暂时不可用"
            result = {**cached, "status": "stale", "issue": issue} if is_current(cached) else _unavailable(issue)
            _STATE.update(result=result, checked=now + RETRY_SECONDS)
        return dict(result)


def apply_temperature_cap(market: dict) -> dict:
    """Let a current temperature replace the timing exposure band of the US market, in place."""
    temperature = market.get("temperature")
    if not temperature:
        return market
    if temperature.get("positionCapPct") is not None and not is_current(temperature):
        temperature = market["temperature"] = _unavailable(f"市场温度停在 {temperature.get('asOf')}，已超过 {MAX_AGE_DAYS} 天")
    if market.get("regime") and temperature.get("positionCapPct") is not None:
        market["regime"]["timingExposureBand"] = market["regime"]["exposureBand"]
        market["regime"]["exposureBand"] = f"{temperature['positionCapPct']:.0f}%"
    return market
