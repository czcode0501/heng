"""进出场卡：把大盘、板块、个股三层温度和未来 3 个月的上下空间合成一份分批计划。

规则都来自历史回放（python -m backtest --suite plan）：
- 三层里至少两层趋势向下时分三批，否则分两批。环境差时不回避，只是买得更慢。
- 每一批最多等 63 个交易日；没等到价位就按当时价格买入，避免一直等底部而错过修复。
- 上方价位只作提醒：到价就卖会明显降低长期回报。
- 跌到较差底部时重新检查买入理由，不自动割肉。

它只回答“怎么买、在哪里留意”，不判断这家公司值不值得买。
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from market_temperature import get_market_temperature, is_current
from price_ruler import FUNDS, HORIZON, get_price_ruler, normalize_symbol, price_since
from sector_rotation_sources import US_SECTORS

MARKET = ("SPY", "大盘（标普 500）")
SECTORS = {sector["id"]: (sector["symbol"], sector["title"]) for sector in US_SECTORS}
MAX_HOLDINGS = 40
TEMPERATURES = {"very-low": "很冷", "low": "偏冷", "middle": "适中", "high": "偏热", "very-high": "很热"}


def batch_count(trends: list[str | None]) -> int:
    return 3 if sum(trend == "down" for trend in trends) >= 2 else 2


def _layer(kind: str, title: str, ruler: dict | None) -> dict:
    if not ruler or ruler.get("position") is None:
        return {"kind": kind, "title": title, "position": None, "issue": (ruler or {}).get("issue") or "没有匹配到所属板块"}
    return {
        "kind": kind, "title": title, "symbol": ruler["symbol"], "status": ruler["status"], "asOf": ruler["asOf"],
        "position": ruler["position"], "temperature": TEMPERATURES[ruler["zone"]["id"]], "trend": ruler["trend"],
    }


def build_plan(stock: dict, market: dict | None, sector: dict | None, sector_title: str = "") -> dict:
    """`stock` must be a usable ruler; missing market or sector layers stay visibly missing."""
    layers = [_layer("market", MARKET[1], market)]
    if stock["symbol"] not in FUNDS:
        layers.append(_layer("sector", f"板块（{sector_title}）" if sector_title else "板块", sector))
    if stock["symbol"] != MARKET[0]:
        layers.append(_layer("stock", stock["symbol"], stock))
    batches = batch_count([layer.get("trend") for layer in layers])
    prices = [stock["close"], stock["bottom"]["usual"]["price"], stock["bottom"]["severe"]["price"]]
    known = [layer for layer in layers if layer["position"] is not None]
    average = sum(layer["position"] for layer in known) / len(known)
    return {
        "status": stock["status"],
        "issue": stock.get("issue"),
        "symbol": stock["symbol"],
        "asOf": stock["asOf"],
        "close": stock["close"],
        "waitDays": HORIZON,
        "layers": layers,
        "environment": "cold" if batches == 3 or average < 30 else "hot" if average >= 70 else "normal",
        "entries": [{"price": round(price, 2), "sharePct": round(100 / batches)} for price in prices[:batches]],
        "exits": [stock["top"]["usual"]["price"], stock["top"]["strong"]["price"]],
        "reviewPrice": stock["bottom"]["severe"]["price"],
        "extremePrice": stock["bottom"]["extreme"]["price"],
        "bottoms": [stock["bottom"]["usual"]["price"], stock["bottom"]["severe"]["price"]],
        "warningDropPct": stock["warningDropPct"],
        "dropChancePct": None if stock["symbol"] in FUNDS else stock["dropChancePct"],
        "fromHighPct": stock["fromHighPct"],
        "fromLowPct": stock["fromLowPct"],
        "backtest": stock["backtest"],
        "record": stock.get("record"),
    }


def get_trade_plan(value: str, sector_id: str = "", since: str = "") -> dict:
    symbol = normalize_symbol(value)
    sector_symbol, sector_title = SECTORS.get(sector_id, (None, ""))
    symbols = list(dict.fromkeys(item for item in (symbol, MARKET[0], sector_symbol) if item))
    with ThreadPoolExecutor(max_workers=len(symbols)) as executor:
        rulers = dict(zip(symbols, executor.map(get_price_ruler, symbols)))
    stock = rulers[symbol]
    if stock.get("position") is None:
        return {"status": "error", "symbol": symbol, "entries": [], "issue": stock.get("issue")}
    plan = build_plan(stock, rulers[MARKET[0]], rulers.get(sector_symbol), sector_title)
    if since:
        plan["since"] = price_since(symbol, since)
    return plan


def get_temperatures(held: list[str]) -> dict:
    """Market, all sectors and held US symbols in one table. Each row reports its own failure."""
    holdings = []
    for value in held[:MAX_HOLDINGS]:
        try:
            holdings.append(normalize_symbol(value))
        except ValueError:
            continue
    groups = {
        "market": [("SPY", "标普 500"), ("QQQ", "纳指 100")],
        "sectors": list(SECTORS.values()),
        "holdings": [(symbol, symbol) for symbol in dict.fromkeys(holdings)],
    }
    symbols = list(dict.fromkeys(symbol for rows in groups.values() for symbol, _ in rows))
    with ThreadPoolExecutor(max_workers=7) as executor:
        temperature = executor.submit(get_market_temperature)
        rulers = dict(zip(symbols, executor.map(get_price_ruler, symbols)))
    cap = temperature.result()
    if cap.get("positionCapPct") is not None and not is_current(cap):
        cap = {"status": "error", "positionCapPct": None, "issue": f"市场温度停在 {cap.get('asOf')}"}
    rows = {name: [{**_layer(name, title, rulers[symbol]), "symbol": symbol} for symbol, title in items] for name, items in groups.items()}
    return {**rows, "cap": {key: cap.get(key) for key in ("status", "asOf", "positionCapPct", "issue")}}
