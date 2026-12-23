import unittest
from datetime import date
from unittest.mock import patch

import price_ruler
import trade_plan


def ruler(symbol, position=50, trend="up", zone="middle"):
    return {
        "status": "live", "symbol": symbol, "asOf": "2026-12-23", "close": 100.0, "position": position, "zone": {"id": zone}, "trend": trend,
        "top": {"usual": {"price": 130.0}, "strong": {"price": 160.0}}, "bottom": {"usual": {"price": 80.0}, "severe": {"price": 70.0}, "extreme": {"price": 60.0}},
        "warningDropPct": 15, "dropChancePct": 30, "fromHighPct": -5.0, "fromLowPct": 20.0, "backtest": {}, "record": None,
    }


class TradePlanTests(unittest.TestCase):
    def test_two_falling_layers_slow_buying_to_three_batches(self):
        calm = trade_plan.build_plan(ruler("AMD"), ruler("SPY", trend="down"), ruler("XLK"), "信息技术")
        falling = trade_plan.build_plan(ruler("AMD"), ruler("SPY", trend="down"), ruler("XLK", trend="down"), "信息技术")
        self.assertEqual([entry["price"] for entry in calm["entries"]], [100.0, 80.0])
        self.assertEqual([entry["price"] for entry in falling["entries"]], [100.0, 80.0, 70.0])
        self.assertEqual(falling["environment"], "cold")

    def test_missing_layers_stay_missing(self):
        plan = trade_plan.build_plan(ruler("AMD"), {"status": "error", "position": None, "issue": "断网"}, None)
        self.assertEqual([layer["position"] for layer in plan["layers"]], [None, None, 50])
        self.assertEqual(plan["layers"][0]["issue"], "断网")

    def test_unusable_stock_gives_no_prices(self):
        with patch("trade_plan.get_price_ruler", return_value={"status": "error", "position": None, "issue": "上市时间太短"}):
            plan = trade_plan.get_trade_plan("NEWCO", "information-technology")
        self.assertEqual((plan["status"], plan["entries"], plan["issue"]), ("error", [], "上市时间太短"))

    def test_temperatures_cover_market_sectors_and_valid_holdings(self):
        with patch("trade_plan.get_price_ruler", side_effect=ruler), patch("trade_plan.get_market_temperature", return_value={"status": "live", "asOf": date.today().isoformat(), "positionCapPct": 84.3}):
            table = trade_plan.get_temperatures(["AMD", "600519.SS", "AMD"])
        self.assertEqual(table["cap"]["positionCapPct"], 84.3)
        self.assertEqual([len(table[key]) for key in ("market", "sectors", "holdings")], [2, 11, 1])

    def test_outdated_market_temperature_gives_no_limit(self):
        with patch("trade_plan.get_price_ruler", side_effect=ruler), patch("trade_plan.get_market_temperature", return_value={"status": "live", "asOf": "2020-01-02", "positionCapPct": 84.3}):
            cap = trade_plan.get_temperatures([])["cap"]
        self.assertIsNone(cap["positionCapPct"])
        self.assertIn("2020-01-02", cap["issue"])

    def test_price_since_reports_only_later_sessions(self):
        rows = [{"date": f"2026-12-{day}", "high": high, "low": low, "close": close} for day, high, low, close in ((21, 999, 1, 100), (22, 105, 90, 95), (23, 110, 92, 108))]
        with patch.dict(price_ruler._CACHE, {"AMD": {"recent": rows}}):
            self.assertEqual(price_ruler.price_since("AMD", "2026-12-21"), {"close": 100, "sessions": 2, "latest": 108, "high": 110, "low": 90})
            self.assertIsNone(price_ruler.price_since("AMD", "2025-01-01"))


if __name__ == "__main__":
    unittest.main()
