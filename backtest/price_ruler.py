"""Price-ruler replay: do highs and lows of the next 63 days stay inside the stated range as often as claimed?

`python -m backtest.price_ruler --write` rebuilds price_ruler_calibration.json from all available history.
The scores below always use a table built only from earlier years.
"""

from __future__ import annotations

import json
import sys

import price_ruler as model

FIRST_YEAR = 2014
EXCLUDED = {"HYG", "LQD"}  # 债券基金


def samples(series: dict[str, list[dict]]):
    """One row per symbol and day with scaled forward extremes in log terms."""
    import numpy as np
    import pandas as pd

    parts = []
    for symbol, rows in series.items():
        if symbol.startswith("^") or symbol in EXCLUDED or len(rows) < model.MINIMUM_ROWS:
            continue
        frame = model.ruler_frame(rows)
        ahead = lambda column, how: getattr(column[::-1].rolling(model.HORIZON), how)()[::-1].shift(-1)  # noqa: E731
        frame["up"] = np.log(np.maximum(ahead(frame["high"], "max") / frame["close"], 1)) / frame["volatility"]
        frame["down"] = np.log(np.minimum(ahead(frame["low"], "min") / frame["close"], 1)) / frame["volatility"]
        frame["group"], frame["symbol"] = model.group_of(symbol), symbol
        frame["ordinal"] = range(len(frame))
        # 63 天后才知道结果：训练时按结果确定的日期切分，避免偷看未来。
        frame["known"] = pd.Series(frame.index, index=frame.index).shift(-model.HORIZON)
        parts.append(frame.dropna(subset=["up", "down", "position", "known"]))
    return pd.concat(parts)


def build_table(data) -> dict:
    grid = [k / 100 for k in range(1, 100)]
    return {side: [round(float(v), 5) for v in data[side].quantile(grid)] for side in ("up", "down")}


def evaluate(data) -> dict:
    import numpy as np
    import pandas as pd

    scored = []
    last_year = int(max(data.index)[:4])
    for year in range(FIRST_YEAR, last_year + 1):
        train = data[data["known"] < f"{year}-01-01"]
        test = data[(data.index >= f"{year}-01-01") & (data.index < f"{year + 1}-01-01")]
        for group, rows in test.groupby("group"):
            table = build_table(train[train["group"] == group])
            down = np.array(table["down"])
            limit = np.log(1 - model.WARNING_DROP) / rows["volatility"].to_numpy()
            scored.append(pd.DataFrame({
                "group": group, "symbol": rows["symbol"], "volatility": rows["volatility"],
                "top50": rows["up"] <= table["up"][49], "top80": rows["up"] <= table["up"][79],
                "bottom50": rows["down"] >= down[49], "bottom80": rows["down"] >= down[19], "bottom95": rows["down"] >= down[4],
                "chance": np.searchsorted(down, limit, side="right") / len(down),
                "dropped": rows["down"].to_numpy() <= limit,
            }))
    result = pd.concat(scored)
    summary = {}
    for group, rows in result.groupby("group"):
        bands = rows.groupby(pd.cut(rows["chance"], [-0.01, 0.1, 0.2, 0.3, 0.4, 1]), observed=True)
        summary[group] = {
            "from": str(FIRST_YEAR), "samples": len(rows), "symbols": int(rows["symbol"].nunique()),
            **{f"{key}Pct": round(float(rows[key].mean()) * 100) for key in ("top50", "top80", "bottom50", "bottom80", "bottom95")},
            "dropChance": [{"predictedPct": round(float(b["chance"].mean()) * 100), "actualPct": round(float(b["dropped"].mean()) * 100), "samples": len(b)} for _, b in bands],
        }
    return summary


def run(series: dict[str, list[dict]]) -> dict:
    return evaluate(samples(series))


def key_metrics(result: dict) -> dict:
    return {
        f"ruler.{group}.{side}_error": abs(row[f"{side}80Pct"] - 80) / 100
        for group, row in result.items() for side in ("top", "bottom")
    }


def markdown(result: dict) -> str:
    names = {"stock": "个股", "fund": "指数 / 行业基金"}
    lines = ["## 顶底尺子（未来 63 个交易日的上下范围）", "", "每年只用之前年份的数据制表；目标：“一般”50%，“较强 / 较差”80%，“极端”95%。", "",
             "| 分组 | 样本 | 没超过一般顶部 | 没超过较强顶部 | 没跌破一般底部 | 没跌破较差底部 | 没跌破极端底部 |", "|---|---:|---:|---:|---:|---:|---:|"]
    for group, row in result.items():
        lines.append(f"| {names[group]} | {row['samples']} | {row['top50Pct']}% | {row['top80Pct']}% | {row['bottom50Pct']}% | {row['bottom80Pct']}% | {row['bottom95Pct']}% |")
    lines += ["", "| 分组 | 预计先跌 15% 的概率 | 实际发生 | 样本 |", "|---|---:|---:|---:|"]
    for group, row in result.items():
        lines += [f"| {names[group]} | {b['predictedPct']}% | {b['actualPct']}% | {b['samples']} |" for b in row["dropChance"]]
    return "\n".join([*lines, ""])


def main() -> None:
    from backtest import data

    rows = samples(data.load_us())
    summary = evaluate(rows)
    print(markdown(summary))
    if "--write" in sys.argv:
        table = {
            "dataEnd": max(rows["known"]),
            "groups": {group: build_table(part) for group, part in rows.groupby("group")},
            "backtest": {group: {key: value for key, value in row.items() if key != "dropChance"} for group, row in summary.items()},
        }
        model.CALIBRATION_PATH.write_text(json.dumps(table, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
