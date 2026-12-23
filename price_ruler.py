"""进出场卡的价位引擎（顶底尺子）：一只美股或指数现在处在什么位置，未来 3 个月大概还有多少上下空间。

- 位置（0–100）：价格偏离 200 日均线的程度，在自己过去 5 年里的排位。只描述现在，不预测涨跌。
- 潜在顶部 / 底部：历史上 63 个交易日内碰到的最高 / 最低价，按该标的自己的波动折算。
  “一般”约一半情况会碰到，“较强 / 较差”约五分之一会碰到，“极端底部”约二十分之一会碰到。
  失守会集中发生：市场暴跌时几乎所有股票会同时跌穿，这些价位都不是最低点。

折算表由 `python -m backtest --suite ruler` 的数据生成，见 price_ruler_calibration.json。
回放显示位置高低几乎不改变之后的上下空间，因此范围只由波动决定，不用位置去推测涨跌。
每次给出的判断都会存档，63 个交易日后用实际最高、最低价自动打分。
"""

from __future__ import annotations

import json
import math
import re
import sqlite3
import threading
import time
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
CALIBRATION_PATH = ROOT / "price_ruler_calibration.json"
RECORDS_PATH = ROOT / ".local" / "price-ruler.sqlite3"  # 判断存档，不放进可随时清空的 .cache
METHOD = "1"  # 算法或折算表改变时加一，让新旧判断分开打分
HORIZON = 63
PERCENTILE_WINDOW = 1260
MINIMUM_HISTORY = 500
MINIMUM_ROWS = MINIMUM_HISTORY + 200
HISTORY_DAYS = 8 * 365
WARNING_DROP = 0.15
CACHE_SECONDS = 6 * 60 * 60
RETRY_SECONDS = 5 * 60
MAX_AGE_DAYS = 7
MARKET_SYMBOLS = ("SPY", "QQQ")
FUNDS = frozenset(
    "SPY VOO IVV QQQ QQQM IWM RSP DIA VTI XLB XLC XLE XLF XLI XLK XLP XLRE XLU XLV XLY ^GSPC ^NDX ^IXIC ^DJI ^RUT".split()
)
SYMBOL_PATTERN = re.compile(r"^(?:\^[A-Z]{2,5}|[A-Z]{1,5}(?:-[A-Z]{1,2})?)$")
MAX_TRACKED = 80
RECENT_ROWS = 320  # 供已锁定的计划核对之后到过的价位

_LOCK = threading.Lock()
_CACHE: dict[str, dict] = {}


def group_of(symbol: str) -> str:
    return "fund" if symbol in FUNDS else "stock"


def ruler_frame(rows: list[dict]):
    """Point-in-time daily position and volatility; every value only uses rows up to that day."""
    import numpy as np
    import pandas as pd

    frame = pd.DataFrame(rows).set_index("date")[["high", "low", "close"]].astype(float)
    close = frame["close"]
    returns = np.log(close).diff()
    variance = (
        returns.rolling(63).var()
        + returns.rolling(252).var()
        + returns.rolling(PERCENTILE_WINDOW, min_periods=MINIMUM_HISTORY).var()
    ) / 3
    frame["volatility"] = np.sqrt(variance * HORIZON)
    average = close.rolling(200).mean()
    stretch = (close / average - 1) / frame["volatility"]
    frame["position"] = stretch.rolling(PERCENTILE_WINDOW, min_periods=min(MINIMUM_HISTORY, 200)).rank(pct=True) * 100
    frame["average200"] = average
    frame["average50"] = close.rolling(50).mean()
    return frame


@lru_cache(maxsize=1)
def load_calibration() -> dict:
    return json.loads(CALIBRATION_PATH.read_text(encoding="utf-8"))


def levels(volatility: float, table: dict) -> dict[str, float]:
    """Fractional moves from the close. `table` holds the 1%–99% quantiles of volatility-scaled log moves."""
    up, down = table["up"], table["down"]
    threshold = math.log(1 - WARNING_DROP) / volatility
    return {
        "up50": math.expm1(up[49] * volatility),
        "up80": math.expm1(up[79] * volatility),
        "down50": math.expm1(down[49] * volatility),
        "down80": math.expm1(down[19] * volatility),
        "down95": math.expm1(down[4] * volatility),
        "dropChance": sum(value <= threshold for value in down) / len(down),
    }


def zone_of(position: float) -> dict[str, str]:
    for limit, zone, label in ((10, "very-low", "明显偏低"), (30, "low", "偏低"), (70, "middle", "中间"), (90, "high", "偏高")):
        if position < limit:
            return {"id": zone, "label": label}
    return {"id": "very-high", "label": "明显偏高"}


def build_ruler(symbol: str, rows: list[dict], calibration: dict | None = None) -> dict:
    if len(rows) < MINIMUM_ROWS:
        raise ValueError(f"上市时间太短：需要约 3 年日线，现在只有 {len(rows)} 天")
    calibration = calibration or load_calibration()
    group = group_of(symbol)
    frame = ruler_frame(rows)
    last = frame.iloc[-1]
    volatility, position, close = float(last["volatility"]), float(last["position"]), float(last["close"])
    if not (volatility > 0 and math.isfinite(volatility) and math.isfinite(position)):
        raise ValueError("历史日线不完整，无法计算位置")
    move = levels(volatility, calibration["groups"][group])
    year = frame.iloc[-252:]
    average50 = frame["average50"]
    rising = float(average50.iloc[-1]) > float(average50.iloc[-21])
    above = close > float(last["average200"])

    def level(key: str) -> dict:
        return {"price": round(close * (1 + move[key]), 2), "changePct": round(move[key] * 100, 1)}

    return {
        "status": "live",
        "symbol": symbol,
        "asOf": str(frame.index[-1]),
        "close": round(close, 2),
        "horizonDays": HORIZON,
        "position": round(position),
        "zone": zone_of(position),
        "fromHighPct": round((close / float(year["high"].max()) - 1) * 100, 1),
        "fromLowPct": round((close / float(year["low"].min()) - 1) * 100, 1),
        "top": {"usual": level("up50"), "strong": level("up80")},
        "bottom": {"usual": level("down50"), "severe": level("down80"), "extreme": level("down95")},
        "warningDropPct": round(WARNING_DROP * 100),
        "dropChancePct": round(move["dropChance"] * 100),
        "trend": "up" if above and rising else "down" if not above and not rising else "mixed",
        "backtest": calibration["backtest"][group],
        "method": METHOD,
    }


# ---- 存档与打分 ----

def _connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=10)
    connection.execute(
        """CREATE TABLE IF NOT EXISTS forecasts (
            symbol TEXT, as_of TEXT, method TEXT, made_at TEXT, position REAL,
            up50 REAL, up80 REAL, down50 REAL, down80 REAL, drop_chance REAL,
            actual_high REAL, actual_low REAL, scored_at TEXT,
            PRIMARY KEY (symbol, as_of, method))"""
    )
    return connection


def record_and_score(ruler: dict, rows: list[dict], path: Path = RECORDS_PATH) -> dict:
    """Store today's judgement once, score the ones whose 63 days have passed, return this symbol's record."""
    symbol = ruler["symbol"]
    now = datetime.now(timezone.utc).isoformat()
    index = {row["date"]: i for i, row in enumerate(rows)}
    with closing(_connect(path)) as connection, connection:
        connection.execute(
            "INSERT OR IGNORE INTO forecasts VALUES (?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL)",
            (symbol, ruler["asOf"], ruler["method"], now, ruler["position"],
             ruler["top"]["usual"]["changePct"], ruler["top"]["strong"]["changePct"],
             ruler["bottom"]["usual"]["changePct"], ruler["bottom"]["severe"]["changePct"], ruler["dropChancePct"]),
        )
        pending = connection.execute(
            "SELECT as_of, method FROM forecasts WHERE symbol = ? AND scored_at IS NULL", (symbol,)
        ).fetchall()
        for as_of, method in pending:
            start = index.get(as_of)
            if start is None or start + HORIZON >= len(rows):
                continue
            # 用同一份复权日线的当日收盘作基准，拆股和分红不会造成误判。
            window, base = rows[start + 1 : start + 1 + HORIZON], rows[start]["close"]
            connection.execute(
                "UPDATE forecasts SET actual_high = ?, actual_low = ?, scored_at = ? WHERE symbol = ? AND as_of = ? AND method = ?",
                ((max(row["high"] for row in window) / base - 1) * 100,
                 (min(row["low"] for row in window) / base - 1) * 100, now, symbol, as_of, method),
            )
        saved, scored, top_held, bottom_held, since = connection.execute(
            """SELECT COUNT(*), COUNT(scored_at), SUM(scored_at IS NOT NULL AND actual_high <= up80),
                      SUM(scored_at IS NOT NULL AND actual_low >= down80), MIN(as_of)
               FROM forecasts WHERE symbol = ? AND method = ?""",
            (symbol, ruler["method"]),
        ).fetchone()
    return {
        "saved": saved,
        "scored": scored,
        "since": since,
        "topHeldPct": round(top_held / scored * 100) if scored else None,
        "bottomHeldPct": round(bottom_held / scored * 100) if scored else None,
    }


def tracked_symbols(path: Path = RECORDS_PATH) -> list[str]:
    """SPY, QQQ and the symbols most recently looked at; these are recorded every day."""
    if not path.is_file():
        return list(MARKET_SYMBOLS)
    with closing(_connect(path)) as connection:
        seen = [row[0] for row in connection.execute(
            "SELECT symbol FROM forecasts GROUP BY symbol ORDER BY MAX(as_of) DESC, MAX(made_at) DESC LIMIT ?", (MAX_TRACKED,)
        )]
    return list(dict.fromkeys([*MARKET_SYMBOLS, *seen]))


# ---- 数据与缓存 ----

def fetch_rows(symbol: str, now: datetime | None = None) -> list[dict]:
    """Adjusted daily rows for finished sessions only."""
    import yfinance as yf

    current = now or datetime.now(ZoneInfo("America/New_York"))
    finished = (current.hour, current.minute) >= (16, 15)
    start = (current.date() - timedelta(days=HISTORY_DAYS)).isoformat()
    frame = yf.Ticker(symbol).history(start=start, interval="1d", auto_adjust=True, timeout=20)
    if frame.empty:
        raise LookupError("没有读取到历史日线")
    today = current.date().isoformat()
    rows = []
    for day, high, low, close in zip(frame.index, frame["High"], frame["Low"], frame["Close"]):
        label = day.strftime("%Y-%m-%d")
        if all(value == value and value > 0 for value in (high, low, close)) and (finished or label < today):
            rows.append({"date": label, "high": float(high), "low": float(low), "close": float(close)})
    return rows


def normalize_symbol(value: str) -> str:
    symbol = str(value or "").strip().upper().replace(".", "-")
    if not SYMBOL_PATTERN.fullmatch(symbol):
        raise ValueError("顶底尺子目前只支持美股代码")
    return symbol


def _is_recent(ruler: dict | None) -> bool:
    return bool(ruler) and date.today() - date.fromisoformat(ruler["asOf"]) <= timedelta(days=MAX_AGE_DAYS)


def get_price_ruler(value: str, *, fetcher=fetch_rows, records_path: Path = RECORDS_PATH) -> dict:
    """Current ruler. Data problems return an explicit stale or error state, never invented levels."""
    symbol = normalize_symbol(value)
    now = time.time()
    with _LOCK:
        cached = _CACHE.get(symbol)
    if cached and now < cached["expires"]:
        return dict(cached["result"])
    previous = cached["result"] if cached and cached["result"].get("position") is not None else None
    try:
        rows = fetcher(symbol)
        result, ttl, recent = build_ruler(symbol, rows), CACHE_SECONDS, rows[-RECENT_ROWS:]
        try:
            result["record"] = record_and_score(result, rows, records_path)
        except (sqlite3.Error, OSError) as error:
            print(f"price ruler record failed: {type(error).__name__}: {error}")
            result["record"] = None
    except Exception as error:
        recent = cached["recent"] if cached else []
        issue = str(error) if isinstance(error, (ValueError, LookupError)) else f"{type(error).__name__}: 历史日线暂时不可用"
        result = {**previous, "status": "stale", "issue": issue} if _is_recent(previous) else {
            "status": "error", "symbol": symbol, "position": None, "issue": issue,
        }
        ttl = RETRY_SECONDS
    with _LOCK:
        _CACHE[symbol] = {"expires": now + ttl, "result": result, "recent": recent}
    return dict(result)


def price_since(symbol: str, day: str) -> dict | None:
    """What happened after a locked plan's day. `close` lets the page rescale after splits or dividends."""
    with _LOCK:
        rows = (_CACHE.get(symbol) or {}).get("recent") or []
    start = next((i for i, row in enumerate(rows) if row["date"] == day), None)
    if start is None:
        return None
    later = rows[start + 1 :]
    return {
        "close": rows[start]["close"], "sessions": len(later), "latest": rows[-1]["close"],
        "high": max((row["high"] for row in later), default=None), "low": min((row["low"] for row in later), default=None),
    }


def run_daily_recorder(interval_seconds: int = 60 * 60) -> None:
    """Background loop: while the app is open, keep recording every tracked symbol after each close."""
    while True:
        try:
            for symbol in tracked_symbols():
                get_price_ruler(symbol)
                time.sleep(1)
        except Exception as error:
            print(f"price ruler recorder failed: {type(error).__name__}: {error}")
        time.sleep(interval_seconds)
