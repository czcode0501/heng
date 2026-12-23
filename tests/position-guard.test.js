import test from "node:test";
import assert from "node:assert/strict";
import { positionRecordGuard } from "../position-guard.js";

const plan = { entries: [{ price: 100, sharePct: 50 }, { price: 80, sharePct: 50 }] };

test("adding without a plan, or against the card, needs an acknowledgement", () => {
  for (const guard of [positionRecordGuard(), positionRecordGuard({ plan, planBlocked: "总仓位已经到上限。" })]) {
    assert.equal(guard.requiresAcknowledgement, true);
    assert.equal(guard.submitLabel, "记录这笔成交");
    assert.match(guard.warnings[0], /只有已经在券商成交时才记录/);
  }
});

test("a usable plan keeps the normal flow and flags a price above the first batch", () => {
  assert.equal(positionRecordGuard({ plan, cost: 101 }).warnings.length, 1);
  assert.match(positionRecordGuard({ plan, cost: 110 }).warnings[1], /高 10\.0%/);
});
