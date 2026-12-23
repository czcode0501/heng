import { lockedPlanProgress } from "./locked-plans.js";

const TRENDS = { up: "向上", down: "向下", mixed: "不明" };
const ENVIRONMENTS = { cold: "环境偏冷", hot: "环境偏热", normal: "环境适中" };
const ORDINALS = ["第一批", "第二批", "第三批"];
const SINGLE_STOCK_CAP = 0.1;
const CRASH_DROP = 0.35; // 2020 年 2–3 月标普 500 的跌幅

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

const money = (value) => `$${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (value) => `${value >= 0.05 ? "+" : value <= -0.05 ? "−" : ""}${Math.abs(value).toFixed(1)}%`;
const change = (price, base) => signed((price / base - 1) * 100);

/** 回放显示概率只有大致准确，所以只说“几成”。 */
export function chanceWords(percent) {
  if (percent < 20) return "不到两成";
  if (percent < 30) return "两三成";
  if (percent < 40) return "三四成";
  return "四成以上";
}

/** 这只股票还能买多少：受现金、总仓位目标和单只 10% 上限约束。算不出时返回原因，不当作 0。 */
export function planBudget(plan, { sizing = null, quantity = 0 } = {}) {
  const capital = Number(sizing?.capital);
  const cash = Number(sizing?.cash);
  if (!(capital > 0) || !Number.isFinite(cash)) return { known: false };
  if (sizing.targetExposurePct == null) return { known: false, issue: "市场温度暂时读不到，先不算每批买多少股。" };
  if (sizing.stockToBaseRate === null) return { known: false, issue: "没有美元汇率，先不算每批买多少股。" };
  const rate = Number(sizing.stockToBaseRate) > 0 ? Number(sizing.stockToBaseRate) : 1;
  const target = Number(sizing.targetExposurePct);
  const limits = [
    ["cash", Math.max(0, cash)],
    ["exposure", capital * Math.max(0, target - Number(sizing.currentExposurePct || 0)) / 100],
    ["single", Math.max(0, capital * SINGLE_STOCK_CAP - Number(quantity || 0) * plan.close * rate)],
  ];
  const [limit, amount] = limits.reduce((lowest, item) => (item[1] < lowest[1] ? item : lowest));
  const shares = plan.entries.map((entry) => Math.floor(amount * entry.sharePct / 100 / (entry.price * rate)));
  return { known: true, amount, limit, shares, target, currency: sizing.currency || "CNY", affordable: shares[0] >= 1 };
}

const LIMIT_REASONS = {
  cash: "现金不够买一股",
  exposure: "总仓位已经到上限",
  single: "这只股票已接近单只 10% 的上限",
};

export function planConclusion(plan, { held = false, budget = { known: false } } = {}) {
  const batches = plan.entries.length;
  const environment = ENVIRONMENTS[plan.environment];
  if (budget.known && !budget.affordable) {
    return held
      ? { title: "继续持有，先不加仓", detail: `${LIMIT_REASONS[budget.limit]}。` }
      : { title: "先不买", detail: `${LIMIT_REASONS[budget.limit]}。` };
  }
  const pace = batches === 3 ? "大盘、板块、个股里至少两层在下跌，所以买得更慢。" : "";
  return held
    ? { title: `继续持有；想加仓就分 ${batches} 批`, detail: `${environment}。${pace}` }
    : { title: `想买可以开始，分 ${batches} 批`, detail: `${environment}。${pace}` };
}

/** 锁定后只说这份计划的下一步，不再重复当天的新建议。 */
export function lockedConclusion(progress) {
  if (progress.review.reached) return { title: "先检查买入理由，再决定下一步", detail: "价格已经跌到计划里的较差底部。" };
  const due = progress.entries.flatMap(({ state }, index) => (state === "reached" || state === "expired" ? [ORDINALS[index]] : []));
  const next = progress.entries.findIndex(({ state }) => state === "waiting");
  const detail = due.length ? `${due.join("、")}已经到了买入条件；买过就不用再买。` : "还没有新的买入条件。";
  return next < 0
    ? { title: "计划的每一批都到了，继续持有", detail }
    : { title: `等${ORDINALS[next]}：${money(progress.entries[next].price)}`, detail };
}

function renderLayers(layers) {
  return `<ul class="plan-layers">${layers.map((layer) => layer.position == null
    ? `<li><span>${escapeHtml(layer.title)}</span><strong>暂不可用</strong><small>${escapeHtml(layer.issue)}</small></li>`
    : `<li><span>${escapeHtml(layer.title)}</span><strong>${escapeHtml(layer.temperature)} · ${layer.position}</strong><i class="plan-meter" aria-hidden="true"><b style="left:${Math.min(100, Math.max(0, layer.position))}%"></b></i><small>趋势${TRENDS[layer.trend] || "不明"}${layer.status === "stale" ? " · 上次成功数据" : ""}</small></li>`).join("")}</ul>`;
}

const sharesText = (budget, index) => (budget.known && budget.affordable && budget.shares[index] >= 1 ? ` · 约 ${budget.shares[index]} 股` : "");

function renderFreshSteps(plan, budget) {
  const entries = plan.entries.map((entry, index) => `<li><span>${ORDINALS[index]} · ${entry.sharePct}%</span><strong>${money(entry.price)}${index ? ` <em>${change(entry.price, plan.close)}</em>` : " <em>现价附近</em>"}</strong><small>${index ? `等 ${plan.waitDays} 个交易日；没等到就按当时价格买` : "现在就可以买"}${sharesText(budget, index)}</small></li>`).join("");
  const exits = plan.exits.map((price, index) => `<li><span>${index ? "较强" : "一般"}顶部</span><strong>${money(price)} <em>${change(price, plan.close)}</em></strong><small>${index ? "约五分之一会碰到" : "约一半会碰到"}</small></li>`).join("");
  return { entries, exits, review: `<li><span>较差底部</span><strong>${money(plan.reviewPrice)} <em>${change(plan.reviewPrice, plan.close)}</em></strong><small>到了先检查买入理由，不自动割肉</small></li><li><span>极端底部</span><strong>${money(plan.extremePrice)} <em>${change(plan.extremePrice, plan.close)}</em></strong><small>约二十分之一会碰到，仍不是最低点</small></li>` };
}

function renderLockedSteps(progress) {
  const notes = {
    start: () => "制定计划当天",
    reached: () => "已经到过这个价，按计划在这里买",
    expired: () => "等待期已满，按计划用当时价格买",
    waiting: (price) => `还没到，离现价 ${change(price, progress.latest)}；还剩 ${progress.daysLeft} 个交易日`,
  };
  const item = (label, price, note, state) => `<li class="is-${state}"><span>${label}</span><strong>${money(price)}</strong><small>${note}</small></li>`;
  return {
    entries: progress.entries.map((entry, index) => item(`${ORDINALS[index]} · ${entry.sharePct}%`, entry.price, notes[entry.state](entry.price), entry.state)).join(""),
    exits: progress.exits.map(({ price, reached }, index) => item(`${index ? "较强" : "一般"}顶部`, price, reached ? "已经到过，可以想想要不要落袋一部分" : `还没到，离现价 ${change(price, progress.latest)}`, reached ? "reached" : "waiting")).join(""),
    review: item("较差底部", progress.review.price, progress.review.reached ? "已经跌到：先看财报和新闻，确认买入理由还在" : `还没到，离现价 ${change(progress.review.price, progress.latest)}`, progress.review.reached ? "alert" : "waiting")
      + item("极端底部", progress.extreme.price, progress.extreme.reached ? "已经跌到：很可能是市场暴跌或公司出了问题" : `还没到，离现价 ${change(progress.extreme.price, progress.latest)}`, progress.extreme.reached ? "alert" : "waiting"),
  };
}

function holdingLine(plan, cost) {
  if (!(Number(cost) > 0)) return "";
  const at = (price) => change(price, cost);
  return `<p class="plan-holding"><strong>你的成本 ${money(cost)}，按收盘价现在 ${at(plan.close)}。</strong>涨到一般顶部是 ${at(plan.exits[0])}；跌到一般底部是 ${at(plan.bottoms[0])}，较差底部是 ${at(plan.bottoms[1])}。</p>`;
}

/** 买之前先看到暴跌时的损失；没有组合金额时只提醒，不编数字。 */
export function crashWarning(sizing) {
  const invested = Number(sizing?.capital) * Number(sizing?.currentExposurePct) / 100;
  const loss = invested > 0
    ? `如果现有持仓像 2020 年那样整体再跌 35%，会亏约 ${(invested * CRASH_DROP).toLocaleString("zh-CN", { maximumFractionDigits: 0 })} ${escapeHtml(sizing.currency || "CNY")}，占总资金 ${(Number(sizing.currentExposurePct) * CRASH_DROP).toFixed(0)}%。`
    : "";
  return `<p class="plan-crash"><strong>市场暴跌时，所有股票会一起跌破这些价位，而且事前看不出来。</strong>${loss}真正能保护你的是仓位别太重，并留一些现金。</p>`;
}

function accuracyText({ backtest, record, waitDays }) {
  const live = !record ? "这次的判断没有存档成功。"
    : record.scored ? `实际打分 ${record.scored} 次：${record.topHeldPct}% 没超过较强顶部，${record.bottomHeldPct}% 没跌破较差底部。`
      : `已存档 ${record.saved} 次判断，满 ${waitDays} 个交易日后自动打分。`;
  return `${escapeHtml(backtest.from)} 年以来的回放：${backtest.top80Pct}% 没超过较强顶部，${backtest.bottom80Pct}% 没跌破较差底部，目标都是 80%；${backtest.bottom95Pct}% 没跌破极端底部，目标 95%。${live}`;
}

export function renderTradePlan(plan, { position = null, sizing = null, lock = null } = {}) {
  if (!plan) return "";
  if (plan.status === "loading") return `<section class="trade-plan" aria-label="进出场卡" aria-busy="true"><p role="status">正在计算三层温度和进出场价位…</p></section>`;
  if (!plan.entries?.length) return `<section class="trade-plan" aria-label="进出场卡"><h3>进出场卡暂不可用</h3><p role="status">${escapeHtml(plan.issue || "历史日线暂时不可用")}</p></section>`;
  const held = Boolean(position);
  const budget = planBudget(plan, { sizing, quantity: position?.quantity });
  const progress = lock ? lockedPlanProgress(lock, plan.since) : null;
  const conclusion = progress ? lockedConclusion(progress) : planConclusion(plan, { held, budget });
  const steps = progress ? renderLockedSteps(progress) : renderFreshSteps(plan, budget);
  const budgetText = budget.known
    ? budget.affordable ? `按你的组合，这只股票最多再买约 ${budget.amount.toLocaleString("zh-CN", { maximumFractionDigits: 0 })} ${escapeHtml(budget.currency)}；总仓位目标 ${budget.target.toFixed(0)}%，单只不超过 10%。` : ""
    : budget.issue || "填写现金或连接券商账户后，会显示每批买多少股。";
  const lockControls = progress
    ? `<p>正在按 ${escapeHtml(lock.asOf)} 锁定的计划跟踪，已过 ${progress.sessions} 个交易日，价位不再变动。</p><button class="button secondary" type="button" data-clear-plan>放弃并重新制定</button>`
    : lock
      ? `<p>${escapeHtml(lock.asOf)} 锁定的计划暂时无法核对，下面先显示今天的计划。</p><button class="button secondary" type="button" data-clear-plan>放弃旧计划</button>`
      : `<p>价位每天会按新收盘价重算。决定执行时请锁定，之后按固定价位跟踪。</p><button class="button primary" type="button" data-lock-plan>锁定这份计划</button>`;
  const drop = plan.dropChancePct == null ? "" : `<li>未来 3 个月内，从现价先跌 ${plan.warningDropPct}% 以上的可能：<strong>${chanceWords(plan.dropChancePct)}</strong></li>`;
  return `<section class="trade-plan" aria-labelledby="trade-plan-title">
    <header><div><span>进出场卡</span><h3 id="trade-plan-title">${conclusion.title}</h3><p>${conclusion.detail}</p></div><small>截至 ${escapeHtml(plan.asOf)} 收盘 ${money(plan.close)}${plan.status === "stale" ? " · 使用上次成功数据" : ""}</small></header>
    ${renderLayers(plan.layers)}
    <div class="plan-lock">${lockControls}</div>
    <div class="plan-steps">
      <div><h4>入场</h4><ol>${steps.entries}</ol></div>
      <div><h4>离场提醒</h4><ol>${steps.exits}</ol><p>到价不等于该卖。历史上到价就分批卖，1 年平均回报会少约四成。</p></div>
      <div><h4>重新检查</h4><ol>${steps.review}</ol></div>
    </div>
    ${crashWarning(sizing)}
    ${holdingLine(plan, position?.averageCost ?? position?.cost)}
    <ul class="plan-facts">
      ${budgetText ? `<li>${budgetText}</li>` : ""}
      ${drop}
      <li>离近一年最高 ${signed(plan.fromHighPct)}，离近一年最低 ${signed(plan.fromLowPct)}</li>
      <li>这张卡只回答怎么买、在哪里留意，不判断这家公司值不值得买；请先看“财报”和“新闻”。</li>
    </ul>
    <details><summary>依据和准确度</summary><p>温度是价格在自己过去 5 年里的高低排位，0 最冷，100 最热；它只决定买得快慢，不能预测涨跌。上下价位是未来 3 个月可能碰到的范围，按这只股票自己的波动折算。${accuracyText(plan)}分批买的 1 年平均回报略低于一次买完，好处是途中浮亏小一些。</p></details>
  </section>`;
}

/** 持仓表里的一格：温度和趋势。 */
export function temperatureCell(row, loading = false) {
  if (!row) return loading ? "读取中" : "—";
  return row.position == null ? "暂不可用" : `${escapeHtml(row.temperature)} ${row.position}<small>趋势${TRENDS[row.trend] || "不明"}</small>`;
}

function temperatureRow(row) {
  const name = `${escapeHtml(row.title)}${row.title === row.symbol ? "" : ` <small>${escapeHtml(row.symbol)}</small>`}`;
  const label = `<span>${name}</span>`;
  return row.position == null
    ? `<li>${label}<em>暂不可用</em></li>`
    : `<li>${label}<i class="plan-meter" aria-hidden="true"><b style="left:${Math.min(100, Math.max(0, row.position))}%"></b></i><em><strong>${escapeHtml(row.temperature)} ${row.position}</strong> 趋势${TRENDS[row.trend] || "不明"}</em></li>`;
}

export function renderTemperatureTable(data) {
  const heading = `<header class="panel-header"><div><h2>市场温度</h2></div>`;
  if (!data) return `${heading}</header><p class="temperature-note" role="status">正在读取大盘和板块的温度…</p>`;
  if (data.error) return `${heading}</header><p class="temperature-note" role="status">暂时读取不到：${escapeHtml(data.error)}</p>`;
  const asOf = [...data.market, ...data.sectors].map((row) => row.asOf).filter(Boolean).sort().at(-1);
  const byHeat = (rows) => [...rows].sort((a, b) => (a.position ?? 101) - (b.position ?? 101));
  const group = (title, rows) => `<section><h3>${title}</h3><ul>${rows.map(temperatureRow).join("")}</ul></section>`;
  return `${heading}<small>${asOf ? `截至 ${escapeHtml(asOf)} 收盘 · ` : ""}0 最冷，100 最热</small></header>
    <div class="temperature-groups">
      ${group("大盘", data.market)}
      ${group("板块（从冷到热）", byHeat(data.sectors))}
    </div>
    <p class="temperature-note">温度是现在的价格在自己过去 5 年里的高低排位。冷不等于见底，热不等于见顶。</p>`;
}
