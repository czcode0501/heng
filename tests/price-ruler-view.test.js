import assert from "node:assert/strict";
import test from "node:test";
import { chanceWords, renderPriceRuler, rulerSummary } from "../signals/price-ruler/view.js";

const level = (price, changePct) => ({ price, changePct });
const ruler = {
  status: "live", symbol: "AMD", asOf: "2026-12-23", close: 100, horizonDays: 63, position: 43, zone: { id: "middle", label: "中间" },
  fromHighPct: -26, fromLowPct: 159.1, top: { usual: level(130, 30), strong: level(160, 60) }, bottom: { usual: level(85, -15), severe: level(70, -30) },
  warningDropPct: 15, dropChancePct: 45, trend: "mixed", backtest: { from: "2014", top80Pct: 76, bottom80Pct: 75 }, record: { saved: 1, scored: 0 },
};

test("ruler shows position, both ranges and the pending record", () => {
  const html = renderPriceRuler(ruler);
  for (const text of ["43 / 100 · 中间", "$70.00", "−30.0%", "$160.00", "+60.0%", "四成以上", "已存档 1 次判断"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /你的成本|undefined|NaN/);
});

test("a held stock shows the result at each potential bottom", () => {
  const html = renderPriceRuler(ruler, { holding: { cost: 80 } });
  assert.match(html, /你的成本 \$80\.00，按收盘价现在 \+25\.0%/);
  assert.match(html, /一般底部，变成 \+6\.3%/);
  assert.match(html, /较差底部，变成 −12\.5%/);
});

test("a deep fall in a downtrend is never described as a confirmed bottom", () => {
  assert.match(rulerSummary({ position: 5, trend: "down" }), /不能当作已经见底/);
  assert.match(rulerSummary({ position: 95, trend: "up" }), /不等于马上会跌/);
  assert.equal(chanceWords(8), "不到两成");
});

test("missing data shows the reason without any level", () => {
  const html = renderPriceRuler({ status: "error", position: null, issue: "上市时间太短 <b>" });
  assert.match(html, /上市时间太短 &lt;b&gt;/);
  assert.doesNotMatch(html, /潜在|\$/);
  assert.equal(renderPriceRuler(undefined), "");
});
