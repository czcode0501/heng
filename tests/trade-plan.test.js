import assert from "node:assert/strict";
import test from "node:test";
import { positionRecordGuard } from "../position-guard.js";
import { renderStockAnalysisMarkup } from "../signals/stock-analysis/view.js";
import { loadLockedPlans, lockPlan, lockedPlanProgress, saveLockedPlans } from "../signals/trade-plan/locked-plans.js";
import { crashWarning, lockedConclusion, planBudget, planConclusion, renderTemperatureTable, renderTradePlan, temperatureCell } from "../signals/trade-plan/view.js";

const layer = (kind, title, position, temperature, trend) => ({ kind, title, symbol: title, status: "live", asOf: "2026-12-23", position, temperature, trend });
const plan = {
  status: "live", symbol: "AMD", asOf: "2026-12-23", close: 100, waitDays: 63, environment: "cold",
  layers: [layer("market", "大盘", 24, "偏冷", "mixed"), layer("sector", "板块", 20, "偏冷", "down"), layer("stock", "AMD", 43, "适中", "mixed")],
  entries: [{ price: 100, sharePct: 50 }, { price: 80, sharePct: 50 }], exits: [130, 160], reviewPrice: 70, extremePrice: 60, bottoms: [80, 70],
  warningDropPct: 15, dropChancePct: 55, fromHighPct: -26, fromLowPct: 159.1, backtest: { from: "2014", top80Pct: 76, bottom80Pct: 75, bottom95Pct: 92 }, record: { saved: 1, scored: 0 },
};
const sizing = { capital: 100000, cash: 50000, currentExposurePct: 20, targetExposurePct: 60, stockToBaseRate: 1, currency: "USD" };

test("the card gives one conclusion with entries, exit reminders and a review price", () => {
  const html = renderTradePlan(plan, { sizing });
  for (const text of ["想买可以开始，分 2 批", "$80.00", "−20.0%", "$160.00", "到价不等于该卖", "不自动割肉", "四成以上", "data-lock-plan", "约 50 股"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /undefined|NaN|你的成本/);
});

test("a full portfolio blocks new buying in the conclusion and in the add button", () => {
  const full = { ...sizing, currentExposurePct: 60 };
  const budget = planBudget(plan, { sizing: full });
  assert.equal(planConclusion(plan, { budget }).title, "先不买");
  assert.match(planConclusion(plan, { held: true, budget }).title, /继续持有，先不加仓/);
  assert.equal(positionRecordGuard({ plan, planBlocked: "总仓位已经到上限。" }).requiresAcknowledgement, true);
  assert.equal(positionRecordGuard({ plan }).requiresAcknowledgement, false);
  assert.match(positionRecordGuard({ plan, cost: 110 }).warnings[1], /高 10\.0%/);
});

test("holding value counts toward the single-stock limit and missing cash is not treated as zero", () => {
  assert.equal(planBudget(plan, { sizing, quantity: 60 }).amount, 4000);
  assert.equal(planBudget(plan, { sizing: null }).known, false);
  assert.match(renderTradePlan(plan, {}), /填写现金或连接券商账户/);
});

test("a held stock shows results at the top and both bottoms", () => {
  assert.match(renderTradePlan(plan, { position: { quantity: 10, cost: 80 }, sizing }), /你的成本 \$80\.00，按收盘价现在 \+25\.0%。<\/strong>涨到一般顶部是 \+62\.5%；跌到一般底部是 0\.0%，较差底部是 −12\.5%/);
});

test("a locked plan keeps its prices while the market falls and rescales after a split", () => {
  const lock = lockPlan(plan);
  const falling = lockedPlanProgress(lock, { close: 100, sessions: 10, latest: 82, high: 104, low: 81 });
  assert.deepEqual(falling.entries.map(({ price, state }) => [price, state]), [[100, "start"], [80, "waiting"]]);
  assert.equal(falling.daysLeft, 53);
  assert.equal(lockedPlanProgress(lock, { close: 100, sessions: 63, latest: 95, high: 104, low: 85 }).entries[1].state, "expired");
  const split = lockedPlanProgress(lock, { close: 50, sessions: 5, latest: 36, high: 52, low: 34 });
  assert.deepEqual([split.entries[1].price, split.entries[1].state, split.review.reached], [40, "reached", true]);
  assert.equal(lockedPlanProgress(lock, null), null);
  assert.equal(lockedConclusion(falling).title, "等第二批：$80.00");
  assert.match(lockedConclusion(split).title, /先检查买入理由/);
  const html = renderTradePlan({ ...plan, since: { close: 100, sessions: 10, latest: 82, high: 135, low: 69 } }, { lock });
  assert.match(html, /已经到过这个价，按计划在这里买/);
  assert.match(html, /先看财报和新闻/);
  assert.match(html, /data-clear-plan/);
});

test("the crash warning shows the loss on current holdings and never invents one", () => {
  assert.match(crashWarning(sizing), /会亏约 7,000 USD，占总资金 7%/);
  assert.doesNotMatch(crashWarning(null), /会亏约|NaN/);
  assert.match(renderTradePlan(plan, { sizing }), /极端底部<\/span><strong>\$60\.00/);
});

test("locked plans survive a reload and damaged entries are ignored", () => {
  const store = new Map();
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  assert.equal(saveLockedPlans(storage, new Map([["AMD", lockPlan(plan)], ["BAD", { asOf: "x" }]])), true);
  assert.deepEqual([...loadLockedPlans(storage).keys()], ["AMD"]);
  storage.setItem("quant-desk.trade-plans.v1", "{oops");
  assert.equal(loadLockedPlans(storage).size, 0);
});

test("the stock page shows only the card, with charts folded below it", () => {
  const payload = { price: 100, currency: "USD", providerSymbol: "AMD", analysis: {}, chart: {} };
  const withPlan = renderStockAnalysisMarkup(payload, { tradePlan: plan });
  assert.ok(withPlan.indexOf("进出场卡") < withPlan.indexOf("stock-raw-data-mode"));
  assert.doesNotMatch(withPlan, /原决策模型|个股决策卡|经理/);
  assert.match(renderStockAnalysisMarkup(payload, { tradePlan: { status: "error", entries: [], issue: "上市时间太短 <b>" } }), /上市时间太短 &lt;b&gt;/);
  assert.match(renderStockAnalysisMarkup({ ...payload, currency: "CNY" }, {}), /只支持美股/);
});

test("share counts are withheld when the temperature limit or the exchange rate is missing", () => {
  assert.match(renderTradePlan(plan, { sizing: { ...sizing, targetExposurePct: null } }), /市场温度暂时读不到/);
  assert.match(renderTradePlan(plan, { sizing: { ...sizing, stockToBaseRate: null } }), /没有美元汇率/);
  assert.equal(planBudget(plan, { sizing: { ...sizing, targetExposurePct: null } }).known, false);
});

test("a holding cell never invents a temperature", () => {
  assert.equal(temperatureCell(null, true), "读取中");
  assert.equal(temperatureCell(null), "—");
  assert.equal(temperatureCell({ position: null }), "暂不可用");
  assert.match(temperatureCell({ position: 8, temperature: "很冷", trend: "down" }), /很冷 8.*趋势/);
});

test("temperature table sorts sectors from cold to hot and keeps failures visible", () => {
  const html = renderTemperatureTable({
    market: [layer("market", "标普 500", 24, "偏冷", "mixed")],
    sectors: [layer("sectors", "医疗保健", 85, "偏热", "up"), { title: "能源", symbol: "XLE", position: null, issue: "x" }, layer("sectors", "工业", 19, "偏冷", "down")],
    holdings: [],
  });
  assert.ok(html.indexOf("工业") < html.indexOf("医疗保健") && html.indexOf("医疗保健") < html.indexOf("能源"));
  assert.match(html, /暂不可用/);
  assert.match(renderTemperatureTable({ error: "断网" }), /断网/);
});
