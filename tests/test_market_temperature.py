import json
import math
import random
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

import market_temperature as model
from backtest.temperature import simulate
from market_timing import apply_market_timing_range


def make_history(days=1100, seed=7):
    rng, start = random.Random(seed), date(2010, 1, 1)
    series = {symbol: [] for symbol in model.SYMBOLS}
    price = {symbol: 100.0 for symbol in model.SYMBOLS}
    for i in range(days):
        day = (start + timedelta(days=i)).isoformat()
        stress = 1 + math.sin(i / 60)
        for symbol in model.SYMBOLS:
            price[symbol] *= 1 + rng.gauss(0.0003, 0.006 + 0.008 * stress)
            value = {"^VIX": 12 + 12 * stress, "^VIX3M": 17 + 6 * stress}.get(symbol, price[symbol])
            series[symbol].append({"date": day, "close": value + rng.random() * 0.01, "volume": 1000 + rng.random() * 100})
    return series


class TemperatureModelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.series = make_history()
        cls.rows = model.temperature_history(cls.series)

    def test_history_never_uses_future_data(self):
        cut = {symbol: rows[:-40] for symbol, rows in self.series.items()}
        earlier = model.temperature_history(cut)
        self.assertGreater(len(earlier), 50)
        self.assertEqual(earlier, self.rows[: len(earlier)])

    def test_cap_is_bounded_and_follows_the_published_formula(self):
        for row in self.rows:
            self.assertTrue(0 <= row["cap"] <= min(1.0, 15 / row["vix"]) + 1e-12)
            if row["probability"] <= row["baseProbability"]:
                self.assertAlmostEqual(row["cap"], min(1.0, 15 / row["vix"]))

    def test_missing_series_is_an_error_instead_of_a_guess(self):
        with self.assertRaises(ValueError):
            model.build_temperature({**self.series, "^VIX": []})


class TemperatureDeliveryTests(unittest.TestCase):
    def setUp(self):
        model._STATE.update(checked=0.0, result=None)
        self.addCleanup(lambda: model._STATE.update(checked=0.0, result=None))
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.cache = Path(directory.name) / "temperature.json"

    @staticmethod
    def offline():
        raise OSError("offline")

    def stored(self, days_old):
        return {"status": "live", "asOf": (date.today() - timedelta(days=days_old)).isoformat(), "positionCapPct": 62.0, "fetchedAt": 0}

    def test_failure_uses_a_recent_result_and_labels_it(self):
        self.cache.write_text(json.dumps(self.stored(2)), encoding="utf-8")
        result = model.get_market_temperature(fetcher=self.offline, cache_path=self.cache)
        self.assertEqual((result["status"], result["positionCapPct"]), ("stale", 62.0))

    def test_failure_without_a_recent_result_gives_no_cap(self):
        self.cache.write_text(json.dumps(self.stored(30)), encoding="utf-8")
        result = model.get_market_temperature(fetcher=self.offline, cache_path=self.cache)
        self.assertEqual((result["status"], result["positionCapPct"]), ("error", None))

    def test_cap_replaces_the_timing_band_only_while_current(self):
        def view(days_old):
            market = {"id": "united-states", "benchmark": None, "temperature": self.stored(days_old),
                      "regime": {"score": 60, "exposureBand": "60%–80%"}}
            return apply_market_timing_range({"markets": [market]})["markets"][0]

        self.assertEqual(view(1)["regime"]["exposureBand"], "62%")
        self.assertEqual(view(1)["regime"]["timingExposureBand"], "60%–80%")
        self.assertEqual(view(30)["regime"]["exposureBand"], "60%–80%")
        self.assertIsNone(view(30)["temperature"]["positionCapPct"])


class TemperatureBacktestTests(unittest.TestCase):
    def test_a_decision_takes_effect_only_after_the_next_close(self):
        closes = {"2020-01-01": 100, "2020-01-02": 200, "2020-01-03": 220}
        result = simulate(closes, {"2020-01-01": 1.0}, "2020-01-01")
        self.assertAlmostEqual((1 + result["cagr"]) ** (1 / 252) - 1, 0.1 - 0.0005)


if __name__ == "__main__":
    unittest.main()
