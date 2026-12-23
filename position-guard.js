// 记录持仓前的提醒：衡策不下单，“加入持仓”只是记账。
// 没有进出场卡，或卡片说“先不买”时，要求用户确认已在券商成交，避免把记账理解为买入建议。

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function positionRecordGuard({ cost, plan = null, planBlocked = "" } = {}) {
  if (!plan?.entries?.length || planBlocked) {
    const reason = planBlocked ? `进出场卡的结论是“先不买”：${planBlocked}` : "还没有这只股票的进出场价位。";
    return { requiresAcknowledgement: true, buttonLabel: "记录已买入", title: "记录已在券商成交的买入", submitLabel: "记录这笔成交", warnings: [`${reason}只有已经在券商成交时才记录。`] };
  }
  const first = finite(plan.entries[0].price);
  const paid = finite(cost);
  const warnings = [`进出场卡建议分 ${plan.entries.length} 批，第一批约 ${plan.entries[0].sharePct}%，不要一次买满。`];
  if (first && paid && paid > first * 1.03) warnings.push(`买入价比计划的第一批价格高 ${((paid / first - 1) * 100).toFixed(1)}%。`);
  return { requiresAcknowledgement: false, buttonLabel: "加入我的持仓", title: "填写买入数量", submitLabel: "加入我的持仓", warnings };
}
