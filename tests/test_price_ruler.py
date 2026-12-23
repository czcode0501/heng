import math
import random
import tempfile
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import price_ruler as model


def history(days=900, seed=3, end=None):
    rng, price, first = random.Random(seed), 100.0, (end or date.today()) - timedelta(days=days - 1)
    rows = []
    for i in range(days):
        price *= math.exp(rng.gauss(0.0003, 0.02))
        rows.append({"date": (first + timedelta(days=i)).isoformat(), "high": price * 1.01, "low": price * 0.99, "close": price})
    return rows


class RulerModelTests(unittest.TestCase):
    def test_values_never_use_later_rows(self):
        rows = history()
        full, cut = model.ruler_frame(rows), model.ruler_frame(rows[:-70])
        for column in ("position", "volatility"):
            self.assertAlmostEqual(cut[column].iloc[-1], full[column].iloc[-71])

    def test_levels_are_ordered_around_the_close(self):
        ruler = model.build_ruler("AMD", history())
        prices = [ruler["bottom"]["extreme"], ruler["bottom"]["severe"], ruler["bottom"]["usual"], {"price": ruler["close"]}, ruler["top"]["usual"], ruler["top"]["strong"]]
        self.assertEqual([p["price"] for p in prices], sorted(p["price"] for p in prices))
        self.assertTrue(0 <= ruler["position"] <= 100)
        self.assertTrue(0 <= ruler["dropChancePct"] <= 100)

    def test_short_history_is_refused(self):
        with self.assertRaises(ValueError):
            model.build_ruler("NEWCO", history(300))

    def test_only_us_symbols_are_accepted(self):
        self.assertEqual(model.normalize_symbol("brk.b"), "BRK-B")
        for value in ("600519.SS", "", "A B"):
            with self.assertRaises(ValueError):
                model.normalize_symbol(value)


class RulerRecordTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "ruler.sqlite3"
        model._CACHE.clear()
        self.addCleanup(model._CACHE.clear)

    def test_forecast_is_kept_once_and_scored_only_after_its_horizon(self):
        rows = history(900)
        made = model.build_ruler("AMD", rows[:-model.HORIZON])
        first = model.record_and_score(made, rows[:-model.HORIZON], self.path)
        model.record_and_score(made, rows[:-model.HORIZON], self.path)
        early = model.record_and_score(made, rows[:-1], self.path)
        final = model.record_and_score(made, rows, self.path)
        self.assertEqual((first["saved"], first["scored"], first["topHeldPct"]), (1, 0, None))
        self.assertEqual(early["scored"], 0)
        self.assertEqual((final["saved"], final["scored"]), (1, 1))
        window, base = rows[-model.HORIZON:], rows[-model.HORIZON - 1]["close"]
        held = (min(r["low"] for r in window) / base - 1) * 100 >= made["bottom"]["severe"]["changePct"]
        self.assertEqual(final["bottomHeldPct"], 100 if held else 0)

    def test_viewed_symbols_join_the_daily_list(self):
        self.assertEqual(model.tracked_symbols(self.path), ["SPY", "QQQ"])
        model.get_price_ruler("AMD", fetcher=lambda symbol: history(), records_path=self.path)
        self.assertEqual(model.tracked_symbols(self.path), ["SPY", "QQQ", "AMD"])

    def test_failure_is_labelled_stale_or_error(self):
        def offline(symbol):
            raise OSError("offline")

        self.assertEqual(model.get_price_ruler("AMD", fetcher=offline, records_path=self.path)["position"], None)
        model._CACHE.clear()
        good = model.get_price_ruler("AMD", fetcher=lambda symbol: history(), records_path=self.path)
        model._CACHE["AMD"]["expires"] = 0
        stale = model.get_price_ruler("AMD", fetcher=offline, records_path=self.path)
        self.assertEqual((stale["status"], stale["close"]), ("stale", good["close"]))

    def test_unfinished_session_is_excluded(self):
        import pandas as pd

        frame = pd.DataFrame({"High": [2.0, 3.0], "Low": [1.0, 1.0], "Close": [1.5, 2.0]}, index=pd.to_datetime(["2026-12-21", "2026-12-22"]))
        with patch("yfinance.Ticker") as ticker:
            ticker.return_value.history.return_value = frame
            during = model.fetch_rows("AMD", datetime(2026, 12, 22, 11, 0))
            after = model.fetch_rows("AMD", datetime(2026, 12, 22, 17, 0))
        self.assertEqual([len(during), len(after)], [1, 2])


if __name__ == "__main__":
    unittest.main()
