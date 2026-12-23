function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

const STATE_PRESENTATION = {
  online: ["本地服务在线", "is-ready"],
  ready: ["已就绪", "is-ready"],
  gateway_reachable: ["网关可达 · 待握手", "is-warning"],
  client_ready: ["客户端可用 · 待授权", "is-warning"],
  credential_ready: ["Key 格式通过 · 待验权", "is-warning"],
  adapter_required: ["需要开发适配器", "is-warning"],
  unavailable: ["尚未连接", "is-error"],
  api_offline: ["本地服务离线", "is-error"],
  degraded: ["上游降级", "is-warning"],
  checking: ["正在检查", "is-checking"],
  error: ["检查失败", "is-error"],
  planned: ["后续开放", "is-planned"],
  data_only: ["仅行情数据", "is-warning"],
  pending: ["等待连接", "is-pending"],
  "not-configured": ["尚未配置", "is-pending"],
};

function statusBadge(status) {
  const [label, className] = STATE_PRESENTATION[status.state] || ["等待配置", "is-pending"];
  return `<span class="data-source-status ${className}"><i aria-hidden="true"></i>${label}</span>`;
}

export function describeMarketRouting(routing = {}) {
  return routing?.sourceId === "ibkr"
    ? { sourceId: "ibkr", label: `IBKR（端口 ${routing.port ?? "--"}）` }
    : { sourceId: "free", label: "Yahoo（有延迟）" };
}

function renderNewsCredentialCard(providerId, title, environmentName, description, documentationUrl, status = {}) {
  const normalizedStatus = status?.state ? status : {
    providerId,
    configured: false,
    state: "not-configured",
    source: "none",
    message: `尚未配置 ${environmentName}。`,
  };
  const sourceLabel = normalizedStatus.source === "environment"
    ? "环境变量"
    : normalizedStatus.source === "local-user-config"
      ? "本机用户配置"
      : "未保存";
  return `<article class="news-credential-card" data-news-provider="${providerId}">
    <header><div><p class="eyebrow">${escapeHtml(environmentName)}</p><h4>${escapeHtml(title)}</h4></div>${statusBadge(normalizedStatus)}</header>
    <p>${escapeHtml(description)}</p>
    <div class="news-credential-source"><span>凭证来源</span><strong>${escapeHtml(sourceLabel)}</strong></div>
    <p class="news-credential-message" role="status">${escapeHtml(normalizedStatus.message)}</p>
    <form class="data-connector-form news-credential-form" data-news-credential-form="${providerId}">
      <label class="news-credential-username sr-only">供应商标识<input name="credentialProvider" type="text" autocomplete="username" value="${providerId}" readonly tabindex="-1" aria-hidden="true"></label>
      <label>API Key<input name="apiKey" type="password" autocomplete="new-password" spellcheck="false" required minlength="8" maxlength="512" placeholder="粘贴 ${escapeHtml(environmentName)}"></label>
      <button class="button primary" type="submit">保存并检查</button>
    </form>
    <a class="text-link" href="${escapeHtml(documentationUrl)}" target="_blank" rel="noopener noreferrer">查看官方接口说明 →</a>
  </article>`;
}

function renderIbkrForm(status, saved) {
  return `<section class="panel connect-panel" aria-labelledby="connect-ibkr-title">
    <div class="panel-header"><div><h2 id="connect-ibkr-title">连接 IBKR</h2><p>连接后，首页会自动显示你的真实持仓和现金，并算出每批买多少股。只读取，不会下单。</p></div>${statusBadge(status)}</div>
    <ol class="connect-steps">
      <li>在这台电脑上登录 TWS 或 IB Gateway。</li>
      <li>在它的 API 设置里打开 Socket 客户端，并保持“只读 API”。</li>
      <li>确认下面的端口，再点“连接”。</li>
    </ol>
    <form class="data-connector-form" data-broker-form="ibkr">
      <input name="host" type="hidden" value="127.0.0.1">
      <label>端口<input name="port" type="number" min="1" max="65535" value="${saved?.port || 7497}" required><small>TWS：模拟账户 7497，实盘 7496。IB Gateway：模拟 4002，实盘 4001。</small></label>
      <label>账户号（有多个账户才填）<input name="accountId" autocomplete="off" placeholder="例如 U1234567"></label>
      <details><summary>连不上时再改</summary><label>连接编号（Client ID）<input name="clientId" type="number" min="0" max="999999" value="${saved?.clientId ?? 18}" required><small>提示编号被占用时，换一个数字。</small></label><p>第一次使用要先装 <a class="text-link" href="https://www.interactivebrokers.com/campus/ibkr-api-page/twsapi-doc/" target="_blank" rel="noopener noreferrer">IBKR 官方的 TWS API Python 包</a>。</p></details>
      <button class="button primary" type="submit">连接</button>
    </form>
    <p class="connect-message" role="status" aria-live="polite">${escapeHtml(status.message)}</p>
  </section>`;
}

function renderNewsKeys(newsCredentials) {
  return `<details class="panel connect-news">
    <summary>可选：让“新闻”页显示更多媒体报道</summary>
    <p>不填也能用，官方公告不受影响。Key 只保存在你这台电脑上。</p>
    <div class="news-credential-grid">
      ${renderNewsCredentialCard("finnhub", "Finnhub", "FINNHUB_API_KEY", "美股公司新闻。", "https://www.finnhub.io/docs/api/company-news", newsCredentials.finnhub)}
      ${renderNewsCredentialCard("gnews", "GNews", "GNEWS_API_KEY", "按公司名称搜索媒体报道。", "https://docs.gnews.io/endpoints/search-endpoint", newsCredentials.gnews)}
    </div>
  </details>`;
}

export function renderDataSourceCenter({ statuses = {}, newsCredentials = {}, savedConfig = null } = {}) {
  const service = statuses.service || { state: "pending", message: "正在检查本地数据服务。" };
  const route = describeMarketRouting(statuses.routing?.["united-states"]);
  const offline = service.state !== "online" ? `<p>${escapeHtml(service.message || "")}</p>` : "";
  return `${renderIbkrForm(statuses.ibkr || { state: "pending", message: "还没有连接。不连接也能用，价格来自 Yahoo，会有延迟。" }, savedConfig)}
  <section class="panel connect-status" aria-label="现在的数据来源">
    <p><strong>现在的价格来自：${escapeHtml(route.label)}</strong>${statusBadge(service)}</p>${offline}
  </section>
  ${renderNewsKeys(newsCredentials)}`;
}
