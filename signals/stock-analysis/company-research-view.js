function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatNumber(value, currency = "USD") {
  const number = Number(value);
  if (!Number.isFinite(number)) return "待补证";
  return new Intl.NumberFormat("zh-CN", { style: "currency", currency, notation: "compact", maximumFractionDigits: 2 }).format(number);
}

function formatTimestamp(value) {
  if (!value) return "更新时间待确认";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("zh-CN", { hour12: false });
}

function safeExternalUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function yearOverYearPeriod(periods) {
  const latest = periods[0];
  const latestDate = new Date(`${latest?.periodEnd || ""}T00:00:00Z`);
  if (Number.isNaN(latestDate.getTime())) return null;
  return periods.slice(1).find((period) => {
    const candidate = new Date(`${period?.periodEnd || ""}T00:00:00Z`);
    if (Number.isNaN(candidate.getTime()) || candidate.getUTCFullYear() !== latestDate.getUTCFullYear() - 1) return false;
    return Math.abs(candidate.getUTCMonth() - latestDate.getUTCMonth()) <= 1;
  }) || null;
}

function growthRate(current, previous) {
  const a = Number(current);
  const b = Number(previous);
  return Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? (a / b - 1) * 100 : null;
}

function growthMarkup(periods) {
  const latest = periods[0];
  const comparable = yearOverYearPeriod(periods);
  if (!latest || !comparable) return `<p class="company-growth-note">同比增长待补证：当前返回期间不足以匹配上年同期，系统不会用相邻季度冒充同比。</p>`;
  const metrics = [
    ["营收同比", growthRate(latest.revenue, comparable.revenue)],
    ["净利润同比", growthRate(latest.netIncome, comparable.netIncome)],
    ["自由现金流同比", growthRate(latest.freeCashFlow, comparable.freeCashFlow)],
  ];
  return `<section class="company-growth-strip" aria-label="同报告期增长比较">${metrics.map(([label, value]) => `<article><span>${label}</span><strong class="${value == null ? "" : value >= 0 ? "positive" : "negative"}">${value == null ? "待补证" : `${value >= 0 ? "+" : ""}${value.toFixed(1)}%`}</strong><small>${escapeHtml(latest.periodEnd)} 对比 ${escapeHtml(comparable.periodEnd)}</small></article>`).join("")}</section>`;
}

function fundamentalsMarkup(research) {
  const fundamentals = research?.fundamentals;
  const periods = fundamentals?.periods || [];
  if (!periods.length) {
    return `<div class="company-research-empty"><strong>财务事实待补证</strong><p>${escapeHtml(fundamentals?.reason || "当前没有可验证的结构化财报，系统不会填入中性分或推测值。")}</p></div>`;
  }
  const latest = periods[0];
  const rows = periods.map((period) => `<tr>
    <th scope="row">${escapeHtml(period.periodEnd || "期间待确认")}<small>${escapeHtml(period.form || "财报")} · 申报 ${escapeHtml(period.filedAt || "待确认")}</small></th>
    <td>${formatNumber(period.revenue, period.currency)}</td>
    <td>${formatNumber(period.netIncome, period.currency)}</td>
    <td>${formatNumber(period.freeCashFlow, period.currency)}</td>
    <td>${formatNumber(period.assets, period.currency)}</td>
    <td>${formatNumber(period.liabilities, period.currency)}</td>
  </tr>`).join("");
  const source = fundamentals.source || {};
  const sourceUrl = safeExternalUrl(source.url);
  const latestFiledAt = Date.parse(latest?.filedAt || latest?.periodEnd || "");
  const observedAt = Date.parse(research?.meta?.fetchedAt || "") || Date.now();
  const ageDays = Number.isFinite(latestFiledAt) ? Math.max(0, (observedAt - latestFiledAt) / 86_400_000) : null;
  const recentlyChanged = ageDays != null && ageDays <= 120;
  const cadenceLabel = recentlyChanged ? "最近有变化" : "几个月没有变化";
  const cadenceDetail = recentlyChanged
    ? `最新报告期 ${latest.periodEnd || "待确认"}，申报于 ${latest.filedAt || "待确认"}；优先复核增长与风险变化。`
    : `最近可核验报告仍是 ${latest.periodEnd || "待确认"}；没有新披露时不重复铺满整张表。`;
  return `<section class="company-change-state ${recentlyChanged ? "is-recent" : "is-quiet"}" aria-label="财报变化状态">
    <span>${cadenceLabel}</span><strong>${escapeHtml(cadenceDetail)}</strong><small>财报属于季度/事件触发数据，不代表实时经营状态。</small>
  </section>
  ${growthMarkup(periods)}
  <details class="company-fundamentals-details">
    <summary><span><strong>完整季度财报与指标表</strong><small>${periods.length} 个报告期 · 原始数据最后查看</small></span><em>展开</em></summary>
    <div class="table-wrap company-fundamentals-table"><table>
    <thead><tr><th scope="col">报告期</th><th scope="col">营收</th><th scope="col">净利润</th><th scope="col">自由现金流</th><th scope="col">资产</th><th scope="col">负债</th></tr></thead>
    <tbody>${rows}</tbody>
    </table></div>
    <p class="company-source-note">结构化事实来源：${sourceUrl ? `<a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.label || "查看来源")}</a>` : escapeHtml(source.label || "来源待补证")}。当前仅展示已返回字段，空值不会被推算。</p>
  </details>`;
}

function newsMarkup(research) {
  const news = research?.news || [];
  const mediaNews = research?.mediaNews || news.filter((item) => item.sourceType === "media-news");
  const officialEvents = research?.officialEvents || news.filter((item) => item.sourceType !== "media-news");
  const cards = (items) => `<div class="company-news-list">${items.map((item) => { const itemUrl = safeExternalUrl(item.url); const sourceLabel = item.sourceType === "official-filing" || item.sourceType === "official-announcement" ? "官方披露" : "媒体新闻"; return `<article data-source-type="${escapeHtml(item.sourceType || "media-news")}">
    <div><span>${escapeHtml(sourceLabel)} · ${escapeHtml(item.category === "earnings" ? "财报/指引" : "公司事件")}</span><time>${escapeHtml(formatTimestamp(item.publishedAt))}</time></div>
    <h4>${itemUrl ? `<a href="${escapeHtml(itemUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>` : escapeHtml(item.title)}</h4>
    <p>${escapeHtml(item.summary || "来源未提供摘要，请打开原文核验。")}</p>
    <small>${escapeHtml(item.publisher || "来源待核验")} · 事件相关性需由事实与价格共同验证</small>
  </article>`; }).join("")}</div>`;
  const mediaProviders = (research?.providers || []).filter(({ channel, id }) => channel === "媒体新闻" || ["finnhub", "gnews", "tushare-news"].includes(id));
  const mediaEmptyTitle = mediaProviders.some(({ status }) => status === "not-configured") ? "媒体新闻接口待配置" : "当前窗口暂无相关媒体报道";
  const mediaEmptyDetail = mediaProviders.map(({ label, detail }) => `${label}：${detail}`).join(" ") || "媒体新闻连接尚未返回数据；系统不会把空结果解释为公司没有新闻。";
  const officialProvider = (research?.providers || []).find(({ channel }) => /公告|披露/.test(channel));
  return `<section class="company-news-source-legend" aria-label="事件来源说明">
    <div><strong>官方披露</strong><span>监管申报或交易所公告，作为可核验事实来源</span></div>
    <div><strong>媒体新闻</strong><span>补充市场叙事与催化，需要独立核验</span></div>
  </section>
  <section class="company-news-group" aria-labelledby="company-media-news-title">
    <header><div><h3 id="company-media-news-title">最新媒体新闻</h3></div><em>${mediaNews.length} 条</em></header>
    ${mediaNews.length ? cards(mediaNews) : `<div class="company-research-empty"><strong>${escapeHtml(mediaEmptyTitle)}</strong><p>${escapeHtml(mediaEmptyDetail)}</p></div>`}
  </section>
  <section class="company-news-group" aria-labelledby="company-official-news-title">
    <header><div><h3 id="company-official-news-title">官方披露与公告</h3></div><em>${officialEvents.length} 条</em></header>
    ${officialEvents.length ? cards(officialEvents) : `<div class="company-research-empty"><strong>官方披露暂不可用</strong><p>${escapeHtml(officialProvider?.detail || "官方披露链路尚未返回数据，系统会在下一刷新周期重试。")}</p></div>`}
  </section>`;
}

function providerMarkup(research) {
  const providers = research?.providers || [];
  if (!providers.length) return "";
  const labels = {
    live: "已连接",
    "live-official-only": "官方披露已连接",
    "live-media-only": "媒体新闻已连接",
    empty: "已连接 · 当前窗口无结果",
    "not-configured": "待配置",
    unavailable: "暂不可用",
    error: "检查失败",
    stale: "使用上次成功数据",
  };
  const issueCount = providers.filter(({ status }) => !["live", "live-official-only", "live-media-only", "empty"].includes(status)).length;
  return `<details class="company-provider-details">
    <summary>数据来源与连接状态 <span>${issueCount ? `${issueCount} 项待处理` : "全部可用"}</span></summary>
    <aside class="company-provider-status" aria-label="公司研究数据源状态">${providers.map((provider) => { const providerUrl = safeExternalUrl(provider.url); return `<article data-status="${escapeHtml(provider.status)}"><div><span>${escapeHtml(provider.channel)}</span><strong>${escapeHtml(provider.label)}</strong></div><em>${escapeHtml(labels[provider.status] || provider.status)}</em><p>${escapeHtml(provider.detail)}</p>${providerUrl ? `<a href="${escapeHtml(providerUrl)}" target="_blank" rel="noopener noreferrer">接口说明</a>` : ""}</article>`; }).join("")}</aside>
  </details>`;
}

export function companyResearchRefreshDelay(research) {
  const seconds = Number(research?.meta?.refreshAfterSeconds);
  return Math.max(30_000, Number.isFinite(seconds) ? seconds * 1000 : 600_000);
}

export function renderCompanyAnalysisShell({ marketMarkup, research = null, activeTab = "market", loading = false } = {}) {
  const tabs = [
    ["market", "进出场"],
    ["fundamentals", "财报"],
    ["news", "新闻"],
  ];
  const selected = tabs.some(([id]) => id === activeTab) ? activeTab : "market";
  const tabMarkup = tabs.map(([id, label]) => `<button id="company-tab-${id}" type="button" role="tab" aria-selected="${id === selected}" aria-controls="company-panel-${id}" tabindex="${id === selected ? 0 : -1}" data-company-analysis-tab="${id}">${label}</button>`).join("");
  const researchStatus = loading
    ? "财报和新闻正在载入"
    : research?.meta?.stale ? `财报和新闻刷新失败，显示的是上次的（${formatTimestamp(research.meta.fetchedAt)}）`
    : research?.meta?.partialStale ? `部分来源刷新失败，已保留上次成功数据（${(research.meta.staleChannels || []).join("、")}）`
    : research?.meta?.fetchedAt ? `财报和新闻更新于 ${formatTimestamp(research.meta.fetchedAt)}` : "";
  return `<section class="company-analysis-shell">
    <header class="company-analysis-nav"><div role="tablist" aria-label="个股分析分类">${tabMarkup}</div><small role="status">${escapeHtml(researchStatus)}</small></header>
    <section id="company-panel-market" role="tabpanel" aria-labelledby="company-tab-market"${selected === "market" ? "" : " hidden"}>${marketMarkup || ""}</section>
    <section id="company-panel-fundamentals" role="tabpanel" aria-labelledby="company-tab-fundamentals"${selected === "fundamentals" ? "" : " hidden"}>${fundamentalsMarkup(research)}</section>
    <section id="company-panel-news" role="tabpanel" aria-labelledby="company-tab-news"${selected === "news" ? "" : " hidden"}>${newsMarkup(research)}</section>
    ${selected === "market" ? "" : providerMarkup(research)}
  </section>`;
}
