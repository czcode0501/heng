/** 锁定的计划保存在浏览器里。价位每天会按新收盘价重算；不锁定，下跌时买入价会跟着下移，永远等不到。 */
export const TRADE_PLAN_STORAGE_KEY = "quant-desk.trade-plans.v1";

const positive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

function isValidPlan(plan) {
  return /^\d{4}-\d{2}-\d{2}$/.test(plan?.asOf || "") && positive(plan.close) && positive(plan.reviewPrice) && positive(plan.extremePrice) && positive(plan.waitDays)
    && Array.isArray(plan.entries) && plan.entries.length > 0 && plan.entries.every(({ price, sharePct }) => positive(price) && positive(sharePct))
    && Array.isArray(plan.exits) && plan.exits.every(positive);
}

export function loadLockedPlans(storage) {
  try {
    const saved = JSON.parse(storage.getItem(TRADE_PLAN_STORAGE_KEY) || "{}");
    return new Map(Object.entries(saved || {}).filter(([, plan]) => isValidPlan(plan)));
  } catch {
    return new Map();
  }
}

export function saveLockedPlans(storage, plans) {
  try {
    storage.setItem(TRADE_PLAN_STORAGE_KEY, JSON.stringify(Object.fromEntries(plans)));
    return true;
  } catch {
    return false;
  }
}

export function lockPlan({ asOf, close, waitDays, entries, exits, reviewPrice, extremePrice }) {
  return { asOf, close, waitDays, entries, exits, reviewPrice, extremePrice };
}

/** 用锁定日之后真实到过的最高、最低价核对计划。`since` 与当前复权口径一致，拆股后按比例换算。 */
export function lockedPlanProgress(lock, since) {
  if (!since || !positive(since.close)) return null;
  const scale = since.close / lock.close;
  const at = (price) => price * scale;
  const reachedLow = (price) => since.low != null && since.low <= at(price);
  const expired = since.sessions >= lock.waitDays;
  return {
    sessions: since.sessions,
    latest: since.latest,
    entries: lock.entries.map((entry, index) => ({
      ...entry,
      price: at(entry.price),
      state: index === 0 ? "start" : reachedLow(entry.price) ? "reached" : expired ? "expired" : "waiting",
    })),
    exits: lock.exits.map((price) => ({ price: at(price), reached: since.high != null && since.high >= at(price) })),
    review: { price: at(lock.reviewPrice), reached: reachedLow(lock.reviewPrice) },
    extreme: { price: at(lock.extremePrice), reached: reachedLow(lock.extremePrice) },
    daysLeft: Math.max(0, lock.waitDays - since.sessions),
  };
}
