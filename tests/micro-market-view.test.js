import test from "node:test";
import assert from "node:assert/strict";

import {
  formatMicroMarketTime,
  getMicroChartPoint,
} from "../signals/micro-data/view.js";

const payload = {
  generatedAt: "2026-08-14T16:00:00Z",
  refreshAfterSeconds: 300,
  selections: {
    china: [{ id: "csi300", title: "沪深300", priceLabel: "沪深300指数", carrier: "510300 沪深300ETF" }],
    "united-states": [{ id: "sp500", title: "标普500", priceLabel: "标普500指数", carrier: "SPY" }],
  },
  markets: [
    {
      id: "china",
      title: "中国市场",
      status: "live",
      instrument: { id: "csi300", title: "沪深300", priceLabel: "沪深300指数", priceSymbol: "000300", flowSymbol: "510300", carrier: "510300 沪深300ETF", unit: "POINTS" },
      source: { name: "BaoStock 指数 + ETF成交代理", access: "无需 API Key" },
      candles: [
        { time: "2026-08-14T09:35:00+08:00", open: 4770, high: 4792, low: 4760, close: 4780, volume: 1000, buyVolume: 650, sellVolume: 350, delta: 300, rsi14: 48, macd: -1.2, macdSignal: -1.5, macdHistogram: 0.3, vwap: 4776 },
        { time: "2026-08-14T09:40:00+08:00", open: 4780, high: 4795, low: 4775, close: 4785.76, volume: 1500, buyVolume: 900, sellVolume: 600, delta: 300, rsi14: 56, macd: 1.4, macdSignal: 0.8, macdHistogram: 0.6, vwap: 4780.4 },
      ],
      profile: {
        poc: 4780,
        valueAreaHigh: 4790,
        valueAreaLow: 4770,
        support: 4772.5,
        resistance: 4792.25,
        bins: [{ low: 4770, high: 4780, midpoint: 4775, buyVolume: 650, sellVolume: 350, totalVolume: 1000, share: 40 }],
        vacuumZones: [{ low: 4788, high: 4790, label: "低成交真空区" }],
      },
      summary: { close: 4785.76, changePercent: 0.33, buyShare: 62, sellShare: 38, delta: 600 },
      indicatorConfig: { rsi: 14, macd: [12, 26, 9], timeframe: "5分钟", vwapMode: "session", vwapEstimated: true },
      dataWindow: { start: "2026-08-14 09:35", end: "2026-08-14 09:40", interval: "5分钟", observations: 2 },
    },
  ],
};

test("micro chart pointer returns candle time and estimated buyer/seller flow", () => {
  const point = getMicroChartPoint(payload.markets[0].candles, 1);

  assert.equal(point.time, "2026-08-14T09:40:00+08:00");
  assert.equal(point.buyVolume, 900);
  assert.equal(point.sellVolume, 600);
});

test("micro chart keeps the exchange-local timestamp instead of converting browser timezone", () => {
  assert.equal(formatMicroMarketTime("2026-08-14T09:35:00+08:00"), "08/14 09:35");
  assert.equal(formatMicroMarketTime("2026-08-14T09:30:00-04:00"), "08/14 09:30");
});
