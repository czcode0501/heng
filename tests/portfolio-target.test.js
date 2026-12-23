import test from "node:test";
import assert from "node:assert/strict";

import { calculatePortfolioTarget } from "../portfolio-target.js";
import { applyManagerExposurePolicy } from "../portfolio-managers.js";

const timing = {
  markets: [
    { id: "china", regime: { exposureBand: "40%–60%" } },
    { id: "united-states", regime: { exposureBand: "60%–80%" } },
  ],
};

test("same-market portfolios receive materially different targets when quality and concentration differ", () => {
  const diversified = calculatePortfolioTarget({
    positions: [
      { symbol: "AAA", marketId: "united-states", sectorId: "information-technology", value: 25, stockScore: 78 },
      { symbol: "BBB", marketId: "united-states", sectorId: "information-technology", value: 25, stockScore: 72 },
      { symbol: "CCC", marketId: "united-states", sectorId: "health-care", value: 25, stockScore: 70 },
      { symbol: "DDD", marketId: "united-states", sectorId: "health-care", value: 25, stockScore: 68 },
    ],
    timingPayload: timing,
  });
  const concentrated = calculatePortfolioTarget({
    positions: [
      { symbol: "ZZZ", marketId: "united-states", sectorId: "utilities", value: 100, stockScore: 34 },
    ],
    timingPayload: timing,
  });

  assert.equal(diversified.breakdown.marketBasePct, concentrated.breakdown.marketBasePct);
  assert.ok(diversified.targetExposurePct - concentrated.targetExposurePct >= 20);
  assert.ok(concentrated.breakdown.concentrationPenaltyPct >= 10);
  assert.match(diversified.targetLabel, /组合自适应/);
});

test("target remains evidence-transparent when stock scores are unavailable", () => {
  const target = calculatePortfolioTarget({
    positions: [
      { symbol: "AAPL", marketId: "united-states", value: 60 },
      { symbol: "MSFT", marketId: "united-states", value: 40 },
    ],
    timingPayload: timing,
  });

  assert.equal(target.breakdown.marketBasePct, 70);
  assert.equal(target.breakdown.stockCoveragePct, 0);
  assert.match(target.detailLabel, /个股待补/);
});

test("market timing still anchors mixed China and US portfolios", () => {
  const target = calculatePortfolioTarget({
    positions: [
      { symbol: "600519", marketId: "china", value: 75 },
      { symbol: "AAPL", marketId: "united-states", value: 25 },
    ],
    timingPayload: timing,
  });

  assert.equal(target.breakdown.marketBasePct, 55);
});

test("sector rotation ranking never changes the exposure target", () => {
  const input = {
    positions: [{ symbol: "AAA", marketId: "united-states", sectorId: "energy", value: 100, stockScore: 60 }],
    timingPayload: timing,
  };
  const withRanking = (score) => calculatePortfolioTarget({
    ...input,
    sectorRotationPayload: { markets: [{ id: "united-states", sectors: [{ id: "energy", score }] }] },
  });

  assert.deepEqual(withRanking(95), withRanking(5));
  assert.doesNotMatch(withRanking(95).detailLabel, /板块/);
});

test("market temperature is a hard ceiling for US exposure", () => {
  const temperatureTiming = (cap) => ({ markets: [{ id: "united-states", regime: { exposureBand: "60%–80%" }, temperature: { positionCapPct: cap } }] });
  const positions = Array.from({ length: 8 }, (_, index) => ({ symbol: `S${index}`, marketId: "united-states", value: 10, stockScore: 95 }));
  const capped = calculatePortfolioTarget({ positions, timingPayload: temperatureTiming(42) });
  const weak = calculatePortfolioTarget({ positions: positions.map((item) => ({ ...item, stockScore: 20 })), timingPayload: temperatureTiming(42) });
  const fallback = calculatePortfolioTarget({ positions, timingPayload: temperatureTiming(null) });

  assert.equal(capped.targetExposurePct, 42);
  assert.equal(capped.maxExposurePct, 42);
  assert.match(capped.detailLabel, /市场温度上限 42/);
  assert.ok(weak.targetExposurePct < 42);
  assert.equal(calculatePortfolioTarget({ positions, timingPayload: temperatureTiming(6) }).targetExposurePct, 6);
  assert.equal(calculatePortfolioTarget({ positions: [], timingPayload: temperatureTiming(42) }).targetExposurePct, 42);
  assert.equal(fallback.maxExposurePct, null);
  assert.equal(fallback.breakdown.marketBasePct, 70);
});

test("manager bias and risk budget cannot lift exposure above the market temperature", () => {
  const target = { value: 40, maxExposurePct: 42, label: "市场温度上限 42" };
  assert.equal(applyManagerExposurePolicy(target, "buffett", { targetReturn: 12, riskCapacity: 100 }).value, 42);
  assert.ok(applyManagerExposurePolicy(target, "graham", { targetReturn: 12, riskCapacity: 10 }).value < 40);
});
