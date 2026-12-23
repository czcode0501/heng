// 首页最上面的一句话：总仓位还能不能加。市场温度读不到时不给数字。
const GAP_TOLERANCE_PCT = 3;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function buildHomeAdvice({ limit = null, currentPct = 0, total = 0, loading = false, waitingForBroker = false } = {}) {
  if (waitingForBroker) return { tone: "neutral", title: "券商还没连上", detail: "请先登录 TWS 或 IB Gateway，再点下面的“刷新”。", meter: false };
  if (loading) return { tone: "neutral", title: "正在读取市场温度…", detail: "第一次打开可能要等一会儿。", meter: false };
  if (!limit) return { tone: "caution", title: "市场温度暂时读不到", detail: "先不要按这里的仓位加仓，1 分钟后会自动重试。", meter: false };
  const cap = Math.round(limit.targetPct);
  const reason = limit.concentrationPct >= 0.5
    ? `按现在的市场温度最多 ${Math.round(limit.capPct)}%，因为持仓比较集中，再减 ${Math.round(limit.capPct) - cap}%。`
    : "按现在的市场温度算出来的。";
  if (!(total > 0)) return { tone: "neutral", title: `股票最多买到总资金的 ${cap}%`, detail: `${reason}先填写你的现金，才能算出每只股票买多少股。`, meter: false, needsCash: true };
  const current = Math.round(currentPct);
  const room = limit.targetPct - currentPct;
  const base = { meter: true, currentPct, targetPct: limit.targetPct };
  if (room < -GAP_TOLERANCE_PCT) return { ...base, tone: "caution", title: "先别加仓", detail: `股票已占 ${current}%，超过上限 ${cap}%。${reason}不用急着卖，新买入先停。` };
  if (room <= GAP_TOLERANCE_PCT) return { ...base, tone: "neutral", title: "仓位差不多满了，先拿着", detail: `股票占 ${current}%，上限 ${cap}%。${reason}` };
  return { ...base, tone: "positive", title: "还可以买，但要分批", detail: `股票占 ${current}%，上限 ${cap}%。${reason}`, roomAmount: total * room / 100 };
}

export function renderHomeAdvice(advice, { currency = "CNY" } = {}) {
  const amount = advice.roomAmount > 0
    ? `<p class="home-room">最多还能买约 <strong>${new Intl.NumberFormat("zh-CN", { style: "currency", currency, maximumFractionDigits: 0 }).format(advice.roomAmount)}</strong> 的股票；每只股票买多少，看它的进出场卡。</p>`
    : "";
  const meter = advice.meter
    ? `<div class="home-meter" role="img" aria-label="股票占 ${Math.round(advice.currentPct)}%，上限 ${Math.round(advice.targetPct)}%"><i style="width:${Math.min(100, Math.max(0, advice.currentPct))}%"></i><b style="left:${Math.min(100, Math.max(0, advice.targetPct))}%"></b></div>`
    : "";
  return `<div class="home-advice-body tone-${advice.tone}">
    <p class="home-label">今天的仓位</p>
    <h2>${escapeHtml(advice.title)}</h2>
    <p>${escapeHtml(advice.detail)}</p>
    ${meter}${amount}
    ${advice.needsCash ? `<div class="home-actions"><button class="button primary" type="button" data-edit-cash>填写现金</button><a class="button secondary" href="#data-sources">连接 IBKR</a></div>` : ""}
  </div>
  <ol class="home-steps" aria-label="怎么用">
    <li><strong>搜股票</strong><span>在上面输入代码，例如 AMD</span></li>
    <li><strong>看进出场卡</strong><span>分几批买、每批什么价、买多少股</span></li>
    <li><strong>锁定计划</strong><span>价位不再变，之后照着执行</span></li>
  </ol>`;
}
