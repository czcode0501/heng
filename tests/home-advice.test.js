import test from "node:test";
import assert from "node:assert/strict";
import { buildHomeAdvice, renderHomeAdvice } from "../home-advice.js";

const limit = { targetPct: 74, capPct: 84, concentrationPct: 10 };

test("home advice gives one conclusion from the exposure limit", () => {
  const room = buildHomeAdvice({ limit, currentPct: 24, total: 1000 });
  assert.match(room.title, /还可以买/);
  assert.equal(room.roomAmount, 500);
  assert.match(room.detail, /最多 84%.*再减 10%/);
  assert.match(buildHomeAdvice({ limit, currentPct: 73, total: 1000 }).title, /先拿着/);
  const over = buildHomeAdvice({ limit, currentPct: 94, total: 1000 });
  assert.equal(over.title, "先别加仓");
  assert.equal(over.roomAmount, undefined);
});

test("home advice never shows a limit it does not have", () => {
  for (const state of [{}, { loading: true }, { waitingForBroker: true }]) {
    assert.doesNotMatch(renderHomeAdvice(buildHomeAdvice({ total: 1000, currentPct: 20, ...state })), /\d+%|NaN|undefined/);
  }
  assert.match(renderHomeAdvice(buildHomeAdvice({ limit })), /data-edit-cash/);
});
