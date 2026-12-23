"""Entry/exit replay using the live rules: batches by trend layers, 63-day wait, exits as reminders only."""

from __future__ import annotations

import math

import price_ruler
from sector_rotation_sources import US_SECTORS
from trade_plan import batch_count

from .data import STOCK_UNIVERSE

STEP = 21
HOLD = 252


def _trends(frame) -> dict[str, str]:
    rising = frame["average50"] > frame["average50"].shift(20)
    above = frame["close"] > frame["average200"]
    return {day: "up" if a and r else "down" if not a and not r else "mixed" for day, a, r in zip(frame.index, above, rising)}


def run(series: dict[str, list[dict]]) -> dict:
    etfs = {sector["id"]: sector["symbol"] for sector in US_SECTORS}
    table = price_ruler.load_calibration()["groups"]["stock"]
    needed = {"SPY", *STOCK_UNIVERSE, *(etfs[sector] for sector in STOCK_UNIVERSE.values())}
    frames = {symbol: price_ruler.ruler_frame(series[symbol]) for symbol in needed}
    trends = {symbol: _trends(frame) for symbol, frame in frames.items()}
    rows = []
    for symbol, sector in STOCK_UNIVERSE.items():
        frame = frames[symbol]
        closes, highs, lows = (frame[key].tolist() for key in ("close", "high", "low"))
        for i in range(price_ruler.MINIMUM_ROWS, len(closes) - HOLD - 1, STEP):
            volatility, day = float(frame["volatility"].iloc[i]), frame.index[i]
            if not volatility > 0:
                continue
            batches = batch_count([trends["SPY"].get(day), trends[etfs[sector]].get(day), trends[symbol].get(day)])
            move = price_ruler.levels(volatility, table)
            low, end = min(lows[i + 1 : i + 1 + price_ruler.HORIZON]), closes[i + HOLD]
            waited = closes[i + price_ruler.HORIZON]
            targets = [closes[i] * (1 + move[key]) for key in ("down50", "down80")][: batches - 1]
            paid = [closes[i], *(target if low <= target else waited for target in targets)]
            peak = max(highs[i + 1 : i + 1 + HOLD])
            hold = end / closes[i] - 1
            thirds = [move[key] if peak >= closes[i] * (1 + move[key]) else hold for key in ("up50", "up80")]
            rows.append({
                "batches": batches, "all": hold,
                "plan": sum(end / price - 1 for price in paid) / batches,
                "onlyBottom": end / targets[0] - 1 if low <= targets[0] else 0.0,
                "sellAtTops": (sum(thirds) + hold) / 3,
            })
    return {"samples": len(rows), "cold": _summary([r for r in rows if r["batches"] == 3]), "everything": _summary(rows)}


def _summary(rows: list[dict]) -> dict:
    result = {"samples": len(rows)}
    for key in ("all", "plan", "onlyBottom", "sellAtTops"):
        values = sorted(row[key] for row in rows)
        result[key] = {
            "mean": math.fsum(values) / len(values), "median": values[len(values) // 2],
            "wins": sum(value > 0 for value in values) / len(values), "worst10": values[len(values) // 10],
        }
    return result


def key_metrics(result: dict) -> dict:
    return {"plan.mean_f252": result["everything"]["plan"]["mean"], "plan.worst10_f252": result["everything"]["plan"]["worst10"]}


def markdown(result: dict) -> str:
    names = {"all": "一次买完，拿 1 年", "plan": "进出场卡：分批，最多等 63 天", "onlyBottom": "只等一般底部才买", "sellAtTops": "一次买完，到两个顶部各卖三分之一"}
    lines = ["## 进出场卡（买入后 1 年）", "", "股票池是活到今天的大公司，回报偏乐观；未计成本，等待中的现金收益按 0 计。", ""]
    for group, title in (("everything", "全部决策点"), ("cold", "至少两层趋势向下（分三批）")):
        lines += [f"### {title}：{result[group]['samples']} 个", "", "| 做法 | 平均 | 中位 | 赚钱比例 | 最差 10% |", "|---|---:|---:|---:|---:|"]
        lines += [f"| {name} | {v['mean'] * 100:.1f}% | {v['median'] * 100:.1f}% | {v['wins'] * 100:.0f}% | {v['worst10'] * 100:.1f}% |" for key, name in names.items() for v in [result[group][key]]]
        lines.append("")
    return "\n".join(lines)
