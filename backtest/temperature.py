"""US market-temperature replay: does the exposure cap reduce losses without wasting too much return?"""

from __future__ import annotations

import statistics

from market_temperature import temperature_history

from .metrics import performance
from .timing import BAND_MIDPOINT

COST = 0.0005  # 每次调仓按变动金额的 0.05% 计


def simulate(closes: dict[str, float], exposures: dict[str, float], start: str) -> dict:
    """Hold each decision from the next close until the following decision takes effect; cash earns 0."""
    days = [day for day in sorted(closes) if day >= start]
    returns, held, pending, invested = [], None, None, []
    for previous, day in zip(days, days[1:]):
        cost = 0.0
        if pending is not None:
            cost = COST * abs(pending - (held or 0.0))
            held, pending = pending, None
        if previous in exposures:
            pending = exposures[previous]
        if held is None:
            continue
        invested.append(held)
        returns.append(held * (closes[day] / closes[previous] - 1) - cost)
    return {"averageExposure": statistics.fmean(invested), **performance(returns)}


def run(series: dict[str, list[dict]], timing_rows: list[dict]) -> dict:
    """Same weekly decision dates and rules for the temperature cap and the timing band it replaces."""
    caps = {row["date"]: row["cap"] for row in temperature_history(series)}
    closes = {row["date"]: row["close"] for row in series["SPY"]}
    rows = [row for row in timing_rows if row["date"] in caps and row["date"] in closes]
    dates, start = [row["date"] for row in rows], rows[0]["date"]
    temperature = simulate(closes, {day: caps[day] for day in dates}, start)
    return {
        "start": start, "end": max(closes), "samples": len(rows),
        "strategies": {
            "temperature": temperature,
            "timingBand": simulate(closes, {row["date"]: BAND_MIDPOINT[row["band"]] for row in rows}, start),
            "constant": simulate(closes, {day: temperature["averageExposure"] for day in dates}, start),
            "buyHold": simulate(closes, {day: 1.0 for day in dates}, start),
        },
    }


def key_metrics(result: dict) -> dict:
    strategy = result["strategies"]
    return {
        "temperature.us.cagr": strategy["temperature"]["cagr"],
        "temperature.us.sharpe": strategy["temperature"]["sharpe"],
        "temperature.us.max_drawdown": strategy["temperature"]["maxDrawdown"],
        "temperature.us.cagr_vs_constant": strategy["temperature"]["cagr"] - strategy["constant"]["cagr"],
    }


def markdown(result: dict) -> str:
    names = {"temperature": "市场温度上限（现在用于总仓位）", "timingBand": "市场择时区间中值（原来的做法）",
             "constant": "固定仓位（同市场温度的平均仓位）", "buyHold": "买入持有 SPY"}
    lines = ["## 市场温度（美股总仓位）", "", f"{result['start']} → {result['end']}，{result['samples']} 个决策点；次日收盘执行，含 0.05% 成本，现金收益按 0 计", "",
             "| 做法 | 平均仓位 | 年化收益 | 年化波动 | 最大回撤 | Sharpe |", "|---|---:|---:|---:|---:|---:|"]
    for key, name in names.items():
        p = result["strategies"][key]
        lines.append(f"| {name} | {p['averageExposure'] * 100:.0f}% | {p['cagr'] * 100:.1f}% | {p['volatility'] * 100:.1f}% | {p['maxDrawdown'] * 100:.1f}% | {p['sharpe']:.2f} |")
    return "\n".join([*lines, ""])
