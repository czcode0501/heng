import { getSearchResultActions } from "./search-flow.js";
import { getMarketSession } from "./market-session.js";
import { analysisQuoteForStock } from "./quote-change.js";
import { positionRecordGuard } from "./position-guard.js";
import { fxRateLabel, loadCachedFxRate, saveFxRate, usdCnyRate } from "./fx-rate.js";
import { resolveWorkspaceRoute } from "./workspace-route.js";
import { buildHomeAdvice, renderHomeAdvice } from "./home-advice.js";
import {
  calculatePositionSnapshot,
  calculatePortfolioSnapshot,
  createPositionFromPurchase,
  loadPortfolioState,
  migrateLegacyDemoPortfolios,
  savePortfolioState,
  updatePortfolioAllocation,
} from "./portfolio-store.js";
import { formatIndexPoints, formatMicroMarketTime, getMicroChartPoint } from "./signals/micro-data/view.js";
import { renderStockAnalysisMarkup } from "./signals/stock-analysis/view.js";
import { loadLockedPlans, lockPlan, saveLockedPlans } from "./signals/trade-plan/locked-plans.js";
import { planBudget, planConclusion, renderTemperatureTable, temperatureCell } from "./signals/trade-plan/view.js";
import { companyResearchRefreshDelay, renderCompanyAnalysisShell } from "./signals/stock-analysis/company-research-view.js";
import {
  brokerConnectionErrorMessage,
  dataSourceNetworkFailure,
  loadIbkrAutoSyncConfig,
  loadIbkrSnapshotCache,
  saveIbkrAutoSyncConfig,
  saveIbkrSnapshotCache,
} from "./data-sources/model.js";
import { renderDataSourceCenter } from "./data-sources/view.js";
import { brokerExposurePositions, renderBrokerOverview, renderBrokerUnavailable } from "./broker-overview.js";
import { calculatePortfolioTarget } from "./portfolio-target.js";
import { preferBrokerQuote } from "./broker-quote-priority.js";

const BROKER_PORTFOLIO_ID = "broker-real";

const stockCatalog = [
  { symbol: "600519", yahoo: "600519.SS", name: "贵州茅台", market: "A股 · 上海", currency: "CNY", sectorId: "consumer-staples", sector: "日常消费", price: 1341.99, change: -0.98 },
  { symbol: "000001", yahoo: "000001.SZ", name: "平安银行", market: "A股 · 深圳", currency: "CNY", sectorId: "financials", sector: "金融", price: 11.11, change: -1.24 },
  { symbol: "588170", yahoo: "588170.SS", name: "科创半导体ETF", market: "A股 · 上海", currency: "CNY", sectorId: "information-technology", sector: "信息技术", price: 1.021, change: 1.09 },
  { symbol: "588200", yahoo: "588200.SS", name: "科创芯片ETF", market: "A股 · 上海", currency: "CNY", sectorId: "information-technology", sector: "信息技术", price: 1.212, change: 0.66 },
  { symbol: "AAPL", yahoo: "AAPL", name: "Apple", market: "美股 · NASDAQ", currency: "USD", sectorId: "information-technology", sector: "信息技术", price: 305.3, change: 0.17 },
  { symbol: "MSFT", yahoo: "MSFT", name: "Microsoft", market: "美股 · NASDAQ", currency: "USD", sectorId: "information-technology", sector: "信息技术", price: 499.35, change: 0.7 },
  { symbol: "NVDA", yahoo: "NVDA", name: "NVIDIA", market: "美股 · NASDAQ", currency: "USD", sectorId: "information-technology", sector: "信息技术", price: 182.44, change: 1.86 },
  { symbol: "TSLA", yahoo: "TSLA", name: "Tesla", market: "美股 · NASDAQ", currency: "USD", sectorId: "consumer-discretionary", sector: "可选消费", price: 412.76, change: -0.62 },
];
const builtInStockSymbols = new Set(stockCatalog.map(({ symbol }) => symbol));

const defaultPortfolios = [
  {
    id: "custom-default",
    name: "我的自建组合",
    description: "按实际购买股数或投入金额建立持仓",
    color: "#39d98a",
    cash: 0,
    positions: [],
  },
];

const savedPortfolioState = loadPortfolioState(window.localStorage, defaultPortfolios);
const portfolios = migrateLegacyDemoPortfolios(savedPortfolioState.portfolios, defaultPortfolios);
for (const stock of savedPortfolioState.customStocks) {
  if (!stockCatalog.some(({ symbol }) => symbol === stock.symbol)) stockCatalog.push(stock);
}
let activePortfolioId = portfolios.some(({ id }) => id === savedPortfolioState.activePortfolioId)
  ? savedPortfolioState.activePortfolioId
  : portfolios[0].id;
let fxRate = loadCachedFxRate(window.localStorage);
let usdCny = usdCnyRate(fxRate);
let fxRefreshTimer;
let latestSearchResults = [];
let searchTimer;
let searchRequestId = 0;
let analysisRequestId = 0;
let analysisChartRange = "3m";
let portfolioQuoteRefreshTimer;
let portfolioQuoteRequest = null;
const dataSourceStatuses = {};
let newsCredentialStatuses = {};
let dataSourceHealthTimer;
const brokerAccountSnapshots = {};
const cachedIbkrSnapshot = loadIbkrSnapshotCache(window.sessionStorage);
if (cachedIbkrSnapshot) brokerAccountSnapshots.ibkr = cachedIbkrSnapshot;
const brokerSectorRequests = new Map();
let brokerAutoRefreshTimer;
let brokerSnapshotRequest;
let brokerAutoSelected = Boolean(cachedIbkrSnapshot);
let lastBrokerConnectionError = "";
if (cachedIbkrSnapshot) activePortfolioId = BROKER_PORTFOLIO_ID;
let pendingPositionStock = null;
let activeAnalysisResult = null;
let activeAnalysisPayload = null;
const analysisPayloadCache = new Map();
const tradePlans = new Map();
const lockedPlans = loadLockedPlans(window.localStorage);
const temperatureState = { key: null, expires: 0, data: null, timer: null };
let activeCompanyResearch = null;
let activeCompanyAnalysisTab = "market";
let companyResearchRefreshTimer;
const companyResearchCache = new Map();

function persistPortfolioState() {
  savePortfolioState(window.localStorage, {
    portfolios,
    activePortfolioId: activePortfolioId === BROKER_PORTFOLIO_ID ? portfolios[0]?.id : activePortfolioId,
    customStocks: stockCatalog.filter(({ symbol }) => !builtInStockSymbols.has(symbol)),
  });
}

const elements = {
  portfolioList: document.querySelector("#portfolio-list"),
  homeAdvice: document.querySelector("#home-advice"),
  temperaturePanel: document.querySelector("#temperature-panel"),
  portfolioTitle: document.querySelector("#portfolio-title"),
  holdingsBody: document.querySelector("#holdings-body"),
  holdingsEmpty: document.querySelector("#holdings-empty"),
  customHoldingsTableWrap: document.querySelector("#custom-holdings-table-wrap"),
  totalValue: document.querySelector("#total-value"),
  totalReturn: document.querySelector("#total-return"),
  marketDataStatus: document.querySelector("#market-data-status"),
  totalCash: document.querySelector("#total-cash"),
  profitValue: document.querySelector("#profit-value"),
  customPortfolioDashboard: document.querySelector("#custom-portfolio-dashboard"),
  search: document.querySelector("#stock-search"),
  searchResults: document.querySelector("#search-results"),
  dialog: document.querySelector("#create-portfolio-dialog"),
  createForm: document.querySelector("#create-portfolio-form"),
  toast: document.querySelector("#toast"),
  themeToggle: document.querySelector("#theme-toggle"),
  analysisDialog: document.querySelector("#stock-analysis-dialog"),
  analysisContent: document.querySelector("#analysis-content"),
  analysisName: document.querySelector("#analysis-stock-name"),
  analysisAvatar: document.querySelector("#analysis-stock-avatar"),
  analysisMarket: document.querySelector("#analysis-stock-market"),
  analysisMeta: document.querySelector("#analysis-stock-meta"),
  analysisSource: document.querySelector("#analysis-source"),
  analysisAddButton: document.querySelector("#analysis-add-button"),
  overviewWorkspace: document.querySelector("#overview-workspace"),
  dataSourcesWorkspace: document.querySelector("#data-sources-workspace"),
  navOverview: document.querySelector("#nav-overview"),
  navDataSources: document.querySelector("#nav-data-sources"),
  allocationDialog: document.querySelector("#allocation-dialog"),
  allocationForm: document.querySelector("#allocation-form"),
  allocationPortfolioName: document.querySelector("#allocation-portfolio-name"),
  allocationCash: document.querySelector("#allocation-cash"),
  allocationPositions: document.querySelector("#allocation-positions"),
  addPositionDialog: document.querySelector("#add-position-dialog"),
  addPositionForm: document.querySelector("#add-position-form"),
  addPositionStock: document.querySelector("#add-position-stock"),
  purchaseCost: document.querySelector("#purchase-cost"),
  addPositionTitle: document.querySelector("#add-position-title"),
  addPositionGuard: document.querySelector("#add-position-guard"),
  positionAck: document.querySelector("#position-ack"),
  positionAckField: document.querySelector("#position-ack-field"),
  addPositionSubmit: document.querySelector("#add-position-submit"),
  purchaseQuantity: document.querySelector("#purchase-quantity"),
  purchaseAmount: document.querySelector("#purchase-amount"),
  purchaseQuantityField: document.querySelector("#purchase-quantity-field"),
  purchaseAmountField: document.querySelector("#purchase-amount-field"),
  purchaseCurrencyLabel: document.querySelector("#purchase-currency-label"),
  purchasePreview: document.querySelector("#purchase-preview"),
  brokerPositionsPanel: document.querySelector("#broker-positions-panel"),
  brokerPositionsMeta: document.querySelector("#broker-positions-meta"),
  brokerAccountSummary: document.querySelector("#broker-account-summary"),
  brokerAllocation: document.querySelector("#broker-allocation"),
  brokerPositionsBody: document.querySelector("#broker-positions-body"),
  refreshBrokerPositions: document.querySelector("#refresh-broker-positions"),
};

function stockBySymbol(symbol) {
  return stockCatalog.find((stock) => stock.symbol === symbol);
}

function applyQuoteToStock(stock, quote) {
  stock.price = Number(quote.price);
  stock.previousClose = Number(quote.previousClose);
  stock.change = Number.isFinite(Number(quote.changePercent)) ? Number(quote.changePercent) : 0;
  stock.quoteTimestamp = quote.timestamp || null;
  stock.marketDate = quote.marketDate || null;
  stock.quoteSource = quote.source || null;
  stock.marketDataType = quote.marketDataType || null;
  if (quote.currency) stock.currency = quote.currency;
  return stock;
}

function heldQuoteStocks() {
  const held = new Set(portfolios.flatMap((portfolio) => (portfolio.positions || []).map(({ symbol }) => symbol)));
  return stockCatalog.filter((stock) => held.has(stock.symbol) && stock.yahoo);
}

async function requestIbkrMarketQuotes(symbols) {
  const config = loadIbkrAutoSyncConfig(window.localStorage);
  const usSymbols = [...new Set((symbols || []).filter((symbol) => !/\.(SS|SZ|BJ)$/i.test(symbol)))];
  if (!config || !usSymbols.length) return [];
  try {
    const response = await fetch("/api/broker-accounts/quotes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceId: "ibkr", config, symbols: usSymbols }),
    });
    const payload = await response.json();
    return response.ok && Array.isArray(payload.data) ? payload.data : [];
  } catch {
    return [];
  }
}

function renderFxRateStatus() {
  const label = fxRateLabel(fxRate);
  for (const element of document.querySelectorAll("[data-fx-rate-status]")) {
    element.textContent = label;
    element.classList.toggle("is-stale", !fxRate || Boolean(fxRate.stale));
  }
}

async function refreshFxRate() {
  window.clearTimeout(fxRefreshTimer);
  try {
    const response = await fetch("/api/fx", { headers: { Accept: "application/json" } });
    const payload = await response.json();
    if (!response.ok || !payload?.data?.rate) throw new Error(payload?.error?.message || "汇率读取失败");
    const previous = usdCny;
    fxRate = payload.data;
    usdCny = usdCnyRate(fxRate);
    saveFxRate(window.localStorage, fxRate);
    if (Math.abs(previous - usdCny) > 1e-9) render();
  } catch {
    if (fxRate) fxRate = { ...fxRate, stale: true };
  }
  renderFxRateStatus();
  fxRefreshTimer = window.setTimeout(refreshFxRate, 10 * 60_000);
}

async function refreshPortfolioQuotes(force = false) {
  window.clearTimeout(portfolioQuoteRefreshTimer);
  const stocks = heldQuoteStocks();
  if (!stocks.length) {
    elements.marketDataStatus.textContent = getMarketSession("united-states").label;
    portfolioQuoteRefreshTimer = window.setTimeout(() => refreshPortfolioQuotes(false).catch(() => null), 60_000);
    return [];
  }
  if (portfolioQuoteRequest) return portfolioQuoteRequest;
  elements.marketDataStatus.textContent = "正在更新持仓价格…";
  const symbols = [...new Set(stocks.map(({ yahoo }) => yahoo))];
  const params = new URLSearchParams({ symbols: symbols.join(",") });
  if (force) params.set("refresh", "1");
  portfolioQuoteRequest = Promise.all([
    fetch(`/api/quotes?${params.toString()}`),
    requestIbkrMarketQuotes(symbols),
  ])
    .then(async ([response, ibkrMarketQuotes]) => {
      const payload = await response.json();
      if (!response.ok || !Array.isArray(payload.data)) throw new Error(payload?.error?.message || "组合行情读取失败");
      const quotes = new Map(payload.data.map((quote) => [quote.providerSymbol, quote]));
      const ibkrQuotes = new Map(ibkrMarketQuotes.map((quote) => [quote.providerSymbol, quote]));
      const ibkrModes = { live: 0, delayed: 0, account: 0 };
      for (const stock of stocks) {
        const fallbackQuote = quotes.get(stock.yahoo);
        if (!fallbackQuote) continue;
        const marketQuote = ibkrQuotes.get(stock.yahoo);
        const quote = marketQuote || preferBrokerQuote(stock, fallbackQuote, brokerAccountSnapshots.ibkr);
        if (marketQuote?.marketDataType === "live") ibkrModes.live += 1;
        else if (marketQuote) ibkrModes.delayed += 1;
        else if (quote.sourcePriority === "ibkr-position") ibkrModes.account += 1;
        applyQuoteToStock(stock, quote);
      }
      const marketDates = payload.data.map(({ marketDate }) => marketDate).filter(Boolean).sort();
      const newestDate = marketDates.at(-1) || "最新交易日";
      const ibkrCount = ibkrModes.live + ibkrModes.delayed + ibkrModes.account;
      const ibkrParts = [
        ibkrModes.live && `实时 ${ibkrModes.live}`,
        ibkrModes.delayed && `延迟/冻结 ${ibkrModes.delayed}`,
        ibkrModes.account && `账户估值 ${ibkrModes.account}`,
      ].filter(Boolean).join("、");
      const sourceNote = ibkrCount
        ? `IBKR 优先（${ibkrParts}） · 其余 yfinance 回退`
        : "yfinance 行情（IBKR 未返回可用报价）";
      elements.marketDataStatus.textContent = `价格更新到 ${newestDate}`;
      elements.marketDataStatus.title = sourceNote;
      persistPortfolioState();
      renderActivePortfolio();
      return payload.data;
    })
    .catch((error) => {
      elements.marketDataStatus.textContent = "价格更新失败，先用上次的数据";
      return Promise.reject(error);
    })
    .finally(() => {
      portfolioQuoteRequest = null;
      portfolioQuoteRefreshTimer = window.setTimeout(() => refreshPortfolioQuotes(false).catch(() => null), 60_000);
    });
  return portfolioQuoteRequest;
}

function valueInCny(position) {
  const stock = stockBySymbol(position.symbol);
  const rate = stock.currency === "USD" ? usdCny : 1;
  return stock.price * position.quantity * rate;
}

function formatMoney(value, currency = "CNY") {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "CNY" ? 0 : 2,
  }).format(value);
}

function formatPrice(value, currency = "CNY") {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "CNY" ? 3 : 2,
  }).format(value);
}

function hasBrokerSnapshot() {
  return Object.values(brokerAccountSnapshots).some(Boolean);
}

function hasBrokerWorkspace() {
  return hasBrokerSnapshot() || Boolean(loadIbkrAutoSyncConfig(window.localStorage));
}

function isBrokerPortfolioMode() {
  return activePortfolioId === BROKER_PORTFOLIO_ID && hasBrokerWorkspace();
}

function activeCustomPortfolio() {
  return portfolios.find((item) => item.id === activePortfolioId) || portfolios[0];
}

/** 总仓位上限：市场温度给上限，持仓太集中再往下减。温度读不到时返回 null，不用默认值代替。 */
function exposureLimit(positions) {
  const cap = temperatureState.data?.cap?.positionCapPct;
  if (cap == null || !Number.isFinite(Number(cap))) return null;
  const target = calculatePortfolioTarget({
    positions: positions.map((position) => ({ ...position, marketId: "united-states" })),
    timingPayload: { markets: [{ id: "united-states", temperature: { positionCapPct: cap } }] },
  });
  return { targetPct: target.targetExposurePct, capPct: Number(cap), concentrationPct: Number(cap) - target.targetExposurePct };
}

function customExposurePositions(portfolio) {
  return (portfolio?.positions || []).map((position) => ({
    symbol: position.symbol,
    sectorId: stockBySymbol(position.symbol)?.sectorId || null,
    value: valueInCny(position),
  }));
}

function renderAdvice({ positions, currentPct, total, currency, waitingForBroker = false }) {
  elements.homeAdvice.innerHTML = renderHomeAdvice(buildHomeAdvice({
    limit: exposureLimit(positions),
    currentPct,
    total,
    waitingForBroker,
    loading: !temperatureState.data,
  }), { currency });
}

function holdingTemperature(symbol) {
  return temperatureCell(temperatureState.data?.holdings?.find((row) => row.symbol === symbol), !temperatureState.data);
}

function renderPortfolioNav() {
  const brokerButton = hasBrokerWorkspace()
    ? `<button class="portfolio-button broker-portfolio-button${isBrokerPortfolioMode() ? " active" : ""}" type="button" data-portfolio-id="${BROKER_PORTFOLIO_ID}" ${isBrokerPortfolioMode() ? 'aria-current="true"' : ""}>
        <span class="portfolio-color broker-color" aria-hidden="true"></span>
        <span><strong>IBKR 真实账户</strong><small>${hasBrokerSnapshot() ? `${Object.values(brokerAccountSnapshots).reduce((sum, snapshot) => sum + Number(snapshot?.meta?.positionCount || 0), 0)} 个真实持仓` : "连接待恢复"}</small></span>
        <span>›</span>
      </button>`
    : "";
  const customButtons = portfolios
    .map((portfolio) => {
      const active = portfolio.id === activePortfolioId;
      return `<button class="portfolio-button${active ? " active" : ""}" type="button" data-portfolio-id="${portfolio.id}" style="--portfolio-color:${portfolio.color}" ${active ? 'aria-current="true"' : ""}>
        <span class="portfolio-color" aria-hidden="true"></span>
        <span><strong>${escapeHtml(portfolio.name)}</strong><small>${portfolio.positions.length} 个标的</small></span>
        <span>›</span>
      </button>`;
    })
    .join("");
  elements.portfolioList.innerHTML = `${brokerButton}${customButtons}`;
}

function renderActivePortfolio() {
  const brokerMode = isBrokerPortfolioMode();
  elements.customPortfolioDashboard.hidden = brokerMode;
  if (brokerMode) {
    renderBrokerAccountOverview();
    return;
  }
  elements.brokerPositionsPanel.hidden = true;
  const portfolio = activeCustomPortfolio();
  if (!portfolio) return;
  const snapshot = portfolioSnapshot(portfolio);
  const { investedValue, profit, returnRate } = snapshot;
  const totalValue = investedValue + Number(portfolio.cash || 0);
  refreshTemperatures();
  renderAdvice({
    positions: customExposurePositions(portfolio),
    currentPct: totalValue > 0 ? investedValue / totalValue * 100 : 0,
    total: totalValue,
    currency: "CNY",
  });
  elements.totalValue.textContent = formatMoney(totalValue);
  elements.totalCash.textContent = formatMoney(Number(portfolio.cash || 0));
  const tone = profit > 0 ? "gain" : profit < 0 ? "loss" : "";
  elements.profitValue.textContent = `${profit > 0 ? "+" : ""}${formatMoney(profit)}`;
  elements.profitValue.className = tone;
  elements.totalReturn.textContent = `${returnRate > 0 ? "+" : ""}${returnRate.toFixed(2)}%`;
  elements.totalReturn.className = tone;
  elements.holdingsBody.innerHTML = portfolio.positions
    .map((position) => {
      const stock = stockBySymbol(position.symbol);
      const item = calculatePositionSnapshot(position, stock, usdCny);
      const weight = totalValue ? item.marketValue / totalValue * 100 : 0;
      const profitClass = item.profit > 0 ? "gain" : item.profit < 0 ? "loss" : "neutral";
      const sign = item.profit > 0 ? "+" : "";
      return `<tr>
        <td><button class="holding-open" type="button" data-open-symbol="${escapeHtml(stock.symbol)}"><strong>${escapeHtml(stock.name)}</strong><small>${escapeHtml(stock.symbol)} · 看进出场卡</small></button></td>
        <td>${holdingTemperature(stock.symbol)}</td>
        <td>${formatPrice(stock.price, stock.currency)}<small class="${stock.change >= 0 ? "gain" : "loss"}">今日 ${stock.change >= 0 ? "+" : ""}${stock.change.toFixed(2)}%</small></td>
        <td>${formatPrice(item.purchasePrice, stock.currency)}</td>
        <td class="holding-profit-cell ${profitClass}"><strong>${sign}${item.returnRate.toFixed(2)}%</strong><small>${sign}${formatMoney(item.profit)}</small></td>
        <td>${weight.toFixed(1)}%<small>${formatMoney(item.marketValue)}</small></td>
        <td><button class="remove-button" type="button" data-remove-symbol="${escapeHtml(stock.symbol)}" aria-label="从${escapeHtml(portfolio.name)}移除${escapeHtml(stock.name)}">×</button></td>
      </tr>`;
    })
    .join("");
  elements.holdingsEmpty.hidden = portfolio.positions.length > 0;
  elements.customHoldingsTableWrap.hidden = portfolio.positions.length === 0;
}

function renderBrokerAccountOverview() {
  const snapshots = Object.values(brokerAccountSnapshots).filter(Boolean);
  const brokerMode = isBrokerPortfolioMode();
  elements.brokerPositionsPanel.hidden = !brokerMode;
  if (!brokerMode) return;
  refreshTemperatures();
  const rendered = snapshots.length
    ? renderBrokerOverview(snapshots, { temperature: holdingTemperature })
    : renderBrokerUnavailable(lastBrokerConnectionError || "IBKR TWS 当前没有连接");
  elements.brokerPositionsMeta.textContent = rendered.meta;
  elements.brokerAccountSummary.innerHTML = rendered.summary;
  elements.brokerAllocation.innerHTML = rendered.allocation;
  elements.brokerPositionsBody.innerHTML = rendered.rows;
  renderAdvice({
    positions: brokerExposurePositions(snapshots),
    currentPct: rendered.analysis?.currentExposurePct || 0,
    total: rendered.analysis?.totalAsset || 0,
    currency: snapshots[0]?.account?.currency || "USD",
    waitingForBroker: !snapshots.length,
  });
}

function portfolioSnapshot(portfolio) {
  return calculatePortfolioSnapshot(portfolio, stockCatalog, usdCny);
}

function openAllocationDialog() {
  const portfolio = activeCustomPortfolio();
  elements.allocationPortfolioName.textContent = portfolio.name;
  elements.allocationCash.value = String(portfolio.cash);
  elements.allocationPositions.innerHTML = portfolio.positions.length
    ? portfolio.positions.map((position) => {
      const stock = stockBySymbol(position.symbol);
      return `<div class="allocation-edit-row" data-allocation-symbol="${escapeHtml(position.symbol)}">
        <div><strong>${escapeHtml(stock?.name || position.symbol)}</strong><small>${escapeHtml(position.symbol)} · ${stock?.currency === "USD" ? "美元" : "人民币"}</small></div>
        <label><span>数量</span><input data-allocation-quantity type="number" min="0" step="any" required value="${position.quantity}"></label>
        <label><span>成本价</span><input data-allocation-cost type="number" min="0" step="any" required value="${position.cost}"></label>
      </div>`;
    }).join("")
    : '<div class="dialog-empty-state">当前组合还没有持仓，可先通过顶部搜索添加股票。</div>';
  elements.allocationDialog.showModal();
}

function renderDataSourcesWorkspace(focusSelector = "") {
  elements.dataSourcesWorkspace.innerHTML = renderDataSourceCenter({
    statuses: dataSourceStatuses,
    newsCredentials: newsCredentialStatuses,
    savedConfig: loadIbkrAutoSyncConfig(window.localStorage),
  });
  if (focusSelector) queueMicrotask(() => elements.dataSourcesWorkspace.querySelector(focusSelector)?.focus());
}

async function refreshDataSourceHealth() {
  window.clearTimeout(dataSourceHealthTimer);
  try {
    const response = await fetch("/api/data-sources", { headers: { Accept: "application/json" } });
    const payload = await response.json();
    if (!response.ok || !payload?.data?.service) throw new Error(payload?.error?.message || "数据服务健康状态格式不正确");
    dataSourceStatuses.service = payload.data.service;
    Object.assign(dataSourceStatuses, payload.data.sourceStatus || {});
    dataSourceStatuses.routing = payload.data.routingStatus || {};
    newsCredentialStatuses = payload.data.newsCredentials || {};
  } catch (error) {
    const failure = dataSourceNetworkFailure(error);
    dataSourceStatuses.service = failure;
    dataSourceStatuses.free = { ...failure, sourceId: "free" };
  }
  if (resolveWorkspaceRoute(window.location.hash) === "data-sources") {
    renderDataSourcesWorkspace();
    dataSourceHealthTimer = window.setTimeout(refreshDataSourceHealth, 30_000);
  }
}

async function saveNewsCredential(providerId, apiKey) {
  newsCredentialStatuses[providerId] = {
    providerId,
    configured: false,
    state: "checking",
    source: "none",
    message: "正在通过供应商官方接口检查 Key。",
  };
  renderDataSourcesWorkspace();
  try {
    const response = await fetch("/api/news-credentials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerId, apiKey }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || "API Key 检查失败");
    newsCredentialStatuses[providerId] = payload.data;
    renderDataSourcesWorkspace(`[data-news-provider="${providerId}"] input`);
    showToast(payload.data.message);
  } catch (error) {
    newsCredentialStatuses[providerId] = {
      providerId,
      configured: false,
      state: "error",
      source: "none",
      message: error.message || "API Key 检查失败，请稍后重试。",
    };
    renderDataSourcesWorkspace(`[data-news-provider="${providerId}"] input`);
  }
}

async function syncBrokerAccount(sourceId, config) {
  dataSourceStatuses[sourceId] = {
    sourceId,
    state: "checking",
    readyForActivation: false,
    message: "正在通过本机客户端读取持仓快照。",
  };
  renderDataSourcesWorkspace();
  try {
    const snapshot = await requestBrokerSnapshot(sourceId, config);
    installBrokerSnapshot(sourceId, snapshot);
    if (sourceId === "ibkr") saveIbkrAutoSyncConfig(window.localStorage, config);
    dataSourceStatuses[sourceId] = {
      sourceId,
      state: "ready",
      readyForActivation: false,
      message: `券商真实持仓已同步：${snapshot.meta.positionCount} 个标的。前往总览查看。`,
    };
    scheduleBrokerAutoRefresh();
    renderDataSourcesWorkspace("[data-broker-form] button");
    showToast(dataSourceStatuses[sourceId].message);
  } catch (error) {
    dataSourceStatuses[sourceId] = {
      sourceId,
      state: "error",
      readyForActivation: false,
      message: error.message || "券商持仓读取失败，请检查本机客户端。",
    };
    renderDataSourcesWorkspace("[data-broker-form] button");
  }
}

async function requestBrokerSnapshot(sourceId, config) {
  const response = await fetch("/api/broker-accounts/snapshot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sourceId, config }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(brokerConnectionErrorMessage(response.status, payload));
  return payload.data;
}

function brokerProviderSymbol(position) {
  const symbol = String(position.symbol || "").toUpperCase();
  if (String(position.currency || "").toUpperCase() !== "CNY" || !/^\d{6}$/.test(symbol)) return symbol;
  const suffix = /^[48]/.test(symbol) ? "BJ" : /^[569]/.test(symbol) ? "SS" : "SZ";
  return `${symbol}.${suffix}`;
}

async function enrichBrokerPositionSector(position) {
  const existing = stockBySymbol(position.symbol);
  if (existing?.sectorId || existing?.sector) {
    Object.assign(position, { sectorId: existing.sectorId || null, sector: existing.sector || null, industry: existing.industry || null });
    return;
  }
  const providerSymbol = brokerProviderSymbol(position);
  if (!brokerSectorRequests.has(providerSymbol)) {
    brokerSectorRequests.set(providerSymbol, fetch(`/api/instruments/search?q=${encodeURIComponent(providerSymbol)}`)
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok || !Array.isArray(payload.data)) return null;
        return payload.data.find((item) => item.providerSymbol === providerSymbol || item.symbol === position.symbol) || null;
      })
      .catch(() => null));
  }
  const result = await brokerSectorRequests.get(providerSymbol);
  if (!result) return;
  Object.assign(position, {
    name: result.name || position.name,
    sectorId: result.sectorId || null,
    sector: result.sector || null,
    industry: result.industry || null,
  });
}

function installBrokerSnapshot(sourceId, snapshot) {
  snapshot.meta = { ...snapshot.meta, snapshotState: "live" };
  brokerAccountSnapshots[sourceId] = snapshot;
  if (sourceId === "ibkr") {
    for (const stock of stockCatalog) {
      const quote = preferBrokerQuote(stock, {
        price: stock.price,
        previousClose: stock.previousClose,
        changePercent: stock.change,
        timestamp: stock.quoteTimestamp,
        marketDate: stock.marketDate,
        source: stock.quoteSource,
      }, snapshot);
      if (quote.sourcePriority === "ibkr-position") applyQuoteToStock(stock, quote);
    }
  }
  if (sourceId === "ibkr") saveIbkrSnapshotCache(window.sessionStorage, snapshot);
  lastBrokerConnectionError = "";
  if (!brokerAutoSelected) {
    activePortfolioId = BROKER_PORTFOLIO_ID;
    brokerAutoSelected = true;
  }
  render();
  Promise.all((snapshot.positions || []).map(enrichBrokerPositionSector)).then(() => {
    renderPortfolioNav();
    renderBrokerAccountOverview();
  });
}

function scheduleBrokerAutoRefresh() {
  window.clearTimeout(brokerAutoRefreshTimer);
  const config = loadIbkrAutoSyncConfig(window.localStorage);
  if (!config || resolveWorkspaceRoute(window.location.hash) !== "overview") return;
  brokerAutoRefreshTimer = window.setTimeout(() => refreshSavedIbkrSnapshot(), 180_000);
}

async function refreshSavedIbkrSnapshot(announce = false) {
  const config = loadIbkrAutoSyncConfig(window.localStorage);
  if (!config) {
    if (announce) showToast("请先在数据源中心同步一次 IBKR 只读账户。 ");
    return null;
  }
  if (brokerSnapshotRequest) return brokerSnapshotRequest;
  if (elements.refreshBrokerPositions) {
    elements.refreshBrokerPositions.disabled = true;
    elements.refreshBrokerPositions.textContent = "同步中…";
  }
  brokerSnapshotRequest = requestBrokerSnapshot("ibkr", config)
    .then((snapshot) => {
      installBrokerSnapshot("ibkr", snapshot);
      dataSourceStatuses.ibkr = {
        sourceId: "ibkr",
        state: "ready",
        readyForActivation: false,
        message: `券商真实持仓已同步：${snapshot.meta.positionCount} 个标的。`,
      };
      renderBrokerAccountOverview();
      if (announce) showToast(`IBKR 已刷新：${snapshot.meta.positionCount} 个真实持仓。`);
      return snapshot;
    })
    .catch((error) => {
      lastBrokerConnectionError = error.message || "IBKR 刷新失败";
      renderPortfolioNav();
      renderBrokerAccountOverview();
      if (announce) showToast(error.message || "IBKR 刷新失败，继续显示上次成功快照。");
      return null;
    })
    .finally(() => {
      brokerSnapshotRequest = null;
      if (elements.refreshBrokerPositions) {
        elements.refreshBrokerPositions.disabled = false;
        elements.refreshBrokerPositions.textContent = "刷新券商数据";
      }
      scheduleBrokerAutoRefresh();
    });
  return brokerSnapshotRequest;
}

function setPrimaryNavigation(workspace) {
  for (const [link, id] of [[elements.navOverview, "overview"], [elements.navDataSources, "data-sources"]]) {
    link.classList.toggle("active", workspace === id);
    if (workspace === id) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

function renderWorkspaceRoute() {
  const workspace = resolveWorkspaceRoute(window.location.hash);
  const isOverview = workspace === "overview";
  elements.overviewWorkspace.hidden = !isOverview;
  elements.dataSourcesWorkspace.hidden = isOverview;
  setPrimaryNavigation(workspace);
  if (isOverview) {
    window.clearTimeout(dataSourceHealthTimer);
    elements.portfolioTitle.textContent = isBrokerPortfolioMode() ? "IBKR 真实账户" : activeCustomPortfolio()?.name || "我的持仓";
    scheduleBrokerAutoRefresh();
    return;
  }
  window.clearTimeout(brokerAutoRefreshTimer);
  elements.portfolioTitle.textContent = "连接券商";
  renderDataSourcesWorkspace();
  refreshDataSourceHealth();
}

function render() {
  renderPortfolioNav();
  renderActivePortfolio();
  renderWorkspaceRoute();
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  window.clearTimeout(showToast.timeout);
  showToast.timeout = window.setTimeout(() => { elements.toast.hidden = true; }, 2400);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderSearchMessage(title, detail, state = "status") {
  elements.searchResults.innerHTML = `<div class="search-feedback" role="${state}"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(detail)}</small></div>`;
  elements.searchResults.hidden = false;
}

function renderSearchOptions(allResults) {
  // 目前只做美股：其他市场没有进出场卡，不放进结果里误导。
  const results = allResults.filter(({ currency }) => currency === "USD");
  latestSearchResults = results;
  const portfolio = activeCustomPortfolio();
  elements.searchResults.innerHTML = results.length
    ? results.map((stock, index) => {
      const actions = getSearchResultActions(portfolio, stock);
      return `<div class="search-option" role="listitem">
        <button class="search-analysis-trigger" type="button" data-view-analysis="${index}" aria-label="查看${escapeHtml(stock.name)}分析">
          <span class="stock-avatar">${escapeHtml(stock.symbol.slice(0, 2))}</span>
          <span><strong>${escapeHtml(stock.name)}</strong><small>${escapeHtml(stock.symbol)} · ${escapeHtml(stock.market)}</small></span>
          <span class="view-analysis-label">看进出场卡 <span aria-hidden="true">→</span></span>
        </button>
        <button class="search-add-button" type="button" data-add-result="${index}" ${actions.canAdd ? "" : "disabled"}>${actions.addLabel}</button>
      </div>`;
    }).join("")
    : `<div class="search-feedback" role="status"><strong>没有找到匹配的美股</strong><small>请检查代码，例如 AMD。目前只支持美股。</small></div>`;
  elements.searchResults.hidden = false;
}

function positionGuardFor(stock, cost) {
  const plan = tradePlans.get(stock?.providerSymbol || stock?.yahoo);
  const context = plan?.entries?.length ? getStockContext(stock) : null;
  const budget = context ? planBudget(plan, { sizing: context.sizing, quantity: context.position?.quantity }) : null;
  const planBlocked = budget?.known && !budget.affordable ? planConclusion(plan, { budget }).detail : "";
  return positionRecordGuard({ cost, plan, planBlocked });
}

function updateAnalysisAddButton() {
  if (!activeAnalysisResult) return;
  const portfolio = activeCustomPortfolio();
  const actions = getSearchResultActions(portfolio, activeAnalysisResult);
  const guard = positionGuardFor(activeAnalysisResult);
  elements.analysisAddButton.disabled = !actions.canAdd;
  elements.analysisAddButton.textContent = actions.canAdd ? guard.buttonLabel : "已在持仓里";
}

function renderAnalysisLoading() {
  elements.analysisContent.innerHTML = `<div class="analysis-loading" role="status" aria-busy="true">
    <span class="loading-pulse" aria-hidden="true"></span>
    <strong>正在计算进出场价位</strong>
    <small>第一次打开一只股票要等几秒…</small>
  </div>`;
}

function getStockContext(result) {
  const portfolio = activeCustomPortfolio();
  const snapshots = isBrokerPortfolioMode() ? Object.values(brokerAccountSnapshots).filter(Boolean) : [];
  const brokerSnapshot = snapshots[0];
  const holdings = isBrokerPortfolioMode() ? brokerSnapshot?.positions : portfolio?.positions;
  const position = holdings?.find(({ symbol }) => symbol === result?.symbol) || null;
  if (brokerSnapshot?.account) {
    const { account } = brokerSnapshot;
    const currency = String(account.currency || "USD").toUpperCase();
    const reported = currency === "USD" ? 1 : Number(account.exchangeRates?.USD);
    const capital = Number(account.totalAsset || 0);
    return {
      position,
      sizing: {
        currency,
        capital,
        cash: Number(account.cash || 0),
        currentExposurePct: capital > 0 ? Number(account.marketValue || 0) / capital * 100 : 0,
        targetExposurePct: exposureLimit(brokerExposurePositions(snapshots))?.targetPct ?? null,
        stockToBaseRate: reported > 0 ? reported : currency === "CNY" ? usdCny : null,
      },
    };
  }
  const snapshot = portfolioSnapshot(portfolio);
  return {
    position,
    sizing: {
      currency: "CNY",
      capital: snapshot.totalValue,
      cash: Number(portfolio?.cash || 0),
      currentExposurePct: snapshot.totalValue > 0 ? snapshot.investedValue / snapshot.totalValue * 100 : 0,
      targetExposurePct: exposureLimit(customExposurePositions(portfolio))?.targetPct ?? null,
      stockToBaseRate: usdCny,
    },
  };
}

function renderStockAnalysis(payload) {
  const effectivePayload = preferBrokerQuote(activeAnalysisResult, payload, brokerAccountSnapshots.ibkr);
  activeAnalysisPayload = effectivePayload;
  updateAnalysisAddButton();
  const symbol = activeAnalysisResult?.providerSymbol;
  elements.analysisContent.innerHTML = renderCompanyAnalysisShell({
    marketMarkup: renderStockAnalysisMarkup(effectivePayload, {
      chartRange: analysisChartRange,
      context: getStockContext(activeAnalysisResult),
      tradePlan: tradePlans.get(symbol),
      lockedPlan: lockedPlans.get(symbol) || null,
    }),
    research: activeCompanyResearch,
    activeTab: activeCompanyAnalysisTab,
    loading: !activeCompanyResearch,
  });

  const updatedAt = new Date(effectivePayload.timestamp).toLocaleString("zh-CN", { hour12: false });
  const dataType = effectivePayload.marketDataType === "account-valuation" ? " · 账户窗口估值" : "";
  elements.analysisSource.textContent = `数据源：${effectivePayload.source}${dataType} · 更新于 ${updatedAt}`;
}

function scheduleCompanyResearchRefresh(result, requestId, research) {
  window.clearTimeout(companyResearchRefreshTimer);
  companyResearchRefreshTimer = window.setTimeout(() => {
    if (!elements.analysisDialog.open || requestId !== analysisRequestId || activeAnalysisResult?.providerSymbol !== result.providerSymbol) return;
    loadCompanyResearch(result, requestId, { force: true }).catch(() => null);
  }, companyResearchRefreshDelay(research));
}

async function loadCompanyResearch(result, requestId, { force = false } = {}) {
  const cacheKey = result.providerSymbol;
  const cached = companyResearchCache.get(cacheKey);
  if (cached && !force) {
    activeCompanyResearch = cached;
    if (requestId === analysisRequestId && activeAnalysisPayload) renderStockAnalysis(activeAnalysisPayload);
    const nextRefreshAt = Date.parse(cached.meta?.nextRefreshAt || "");
    if (Number.isFinite(nextRefreshAt) && nextRefreshAt <= Date.now()) {
      loadCompanyResearch(result, requestId, { force: true }).catch(() => null);
      return;
    }
    scheduleCompanyResearchRefresh(result, requestId, cached);
    return;
  }
  const market = result.currency === "CNY" || /\.(SS|SZ|BJ)$/i.test(result.providerSymbol || "")
    ? "china"
    : "united-states";
  try {
    const params = new URLSearchParams({
      market,
      symbol: result.symbol,
      providerSymbol: result.providerSymbol,
      companyName: result.name || "",
    });
    if (force) params.set("refresh", "1");
    const response = await fetch(`/api/company-research?${params.toString()}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || "公司研究读取失败");
    companyResearchCache.set(cacheKey, payload.data);
    if (requestId !== analysisRequestId || activeAnalysisResult?.providerSymbol !== result.providerSymbol) return;
    activeCompanyResearch = payload.data;
    if (activeAnalysisPayload) renderStockAnalysis(activeAnalysisPayload);
    scheduleCompanyResearchRefresh(result, requestId, payload.data);
  } catch {
    if (requestId !== analysisRequestId || activeAnalysisResult?.providerSymbol !== result.providerSymbol) return;
    activeCompanyResearch = companyResearchCache.get(cacheKey) || {
      market,
      symbol: result.symbol,
      companyName: result.name,
      fundamentals: { status: "unavailable", periods: [], reason: "公司事实源暂时不可用；行情分析仍可继续。" },
      news: [],
      providers: [],
      meta: { fetchedAt: new Date().toISOString(), refreshAfterSeconds: 600, dynamic: true },
    };
    if (activeAnalysisPayload) renderStockAnalysis(activeAnalysisPayload);
    scheduleCompanyResearchRefresh(result, requestId, activeCompanyResearch);
  }
}

async function loadTradePlan(result, requestId) {
  const symbol = result.providerSymbol;
  if (result.currency !== "USD") return;
  if (!tradePlans.get(symbol)?.entries?.length) tradePlans.set(symbol, { status: "loading" });
  try {
    const params = new URLSearchParams({ symbol, sector: result.sectorId || "", since: lockedPlans.get(symbol)?.asOf || "" });
    const response = await fetch(`/api/trade-plan?${params}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || "进出场价位读取失败");
    tradePlans.set(symbol, payload.data);
  } catch (error) {
    tradePlans.set(symbol, { status: "error", entries: [], issue: error.message });
  }
  if (requestId === analysisRequestId && activeAnalysisPayload) renderStockAnalysis(activeAnalysisPayload);
}

function changeLockedPlan(lock) {
  const symbol = activeAnalysisResult?.providerSymbol;
  const plan = tradePlans.get(symbol);
  if (!symbol) return;
  if (lock && plan?.entries?.length) lockedPlans.set(symbol, lockPlan(plan));
  else lockedPlans.delete(symbol);
  if (!saveLockedPlans(window.localStorage, lockedPlans)) showToast("浏览器没有保存成功，关闭页面后计划会丢失");
  loadTradePlan(activeAnalysisResult, analysisRequestId);
}

function heldUsSymbols() {
  const positions = isBrokerPortfolioMode()
    ? Object.values(brokerAccountSnapshots).filter(Boolean).flatMap((snapshot) => snapshot.positions || [])
    : activeCustomPortfolio()?.positions || [];
  return [...new Set(positions
    .filter((position) => (position.currency || stockBySymbol(position.symbol)?.currency) === "USD")
    .map((position) => position.symbol))].sort();
}

/** 只在持仓变化或数据超过 30 分钟时重新读取；失败 1 分钟后才重试。 */
async function refreshTemperatures() {
  const key = heldUsSymbols().join(",");
  if (key === temperatureState.key && Date.now() < temperatureState.expires) return;
  Object.assign(temperatureState, { key, expires: Date.now() + 30 * 60 * 1000 });
  if (!temperatureState.data) elements.temperaturePanel.innerHTML = renderTemperatureTable(null);
  let data;
  try {
    const response = await fetch(`/api/temperatures?${new URLSearchParams({ symbols: key })}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || "数据源暂时不可用");
    data = payload.data;
  } catch (error) {
    data = { error: error.message };
  }
  if (temperatureState.key !== key) return;
  if (data.cap?.positionCapPct == null) temperatureState.expires = Date.now() + 60 * 1000;
  window.clearTimeout(temperatureState.timer);
  temperatureState.timer = window.setTimeout(refreshTemperatures, temperatureState.expires - Date.now() + 1000);
  temperatureState.data = data;
  elements.temperaturePanel.innerHTML = renderTemperatureTable(data);
  renderActivePortfolio();
  if (elements.analysisDialog.open && activeAnalysisPayload) renderStockAnalysis(activeAnalysisPayload);
}

async function openStockAnalysis(result, focusSelector = "", options = {}) {
  const requestId = ++analysisRequestId;
  window.clearTimeout(companyResearchRefreshTimer);
  const changedCompany = activeAnalysisResult?.providerSymbol !== result.providerSymbol;
  activeAnalysisResult = result;
  if (changedCompany) activeCompanyAnalysisTab = "market";
  activeCompanyResearch = companyResearchCache.get(result.providerSymbol) || null;
  elements.analysisName.textContent = result.name;
  elements.analysisAvatar.textContent = result.symbol.slice(0, 2);
  elements.analysisMarket.textContent = result.currency === "USD" ? "US" : "CN";
  elements.analysisMeta.textContent = `${result.symbol} · ${result.market}`;
  elements.analysisSource.textContent = `数据源：${result.source || "--"}`;
  updateAnalysisAddButton();
  const cacheKey = `${result.providerSymbol}|${analysisChartRange}`;
  const cachedPayload = analysisPayloadCache.get(cacheKey);
  if (cachedPayload) {
    renderStockAnalysis(cachedPayload);
  } else if (!options.preserveContent || !activeAnalysisPayload) {
    activeAnalysisPayload = null;
    renderAnalysisLoading();
  } else {
    elements.analysisContent.setAttribute("aria-busy", "true");
    elements.analysisSource.textContent = `数据源：${result.source || "免费延迟行情"} · 正在更新图表`;
  }
  elements.searchResults.hidden = true;
  if (!elements.analysisDialog.open) elements.analysisDialog.showModal();

  loadCompanyResearch(result, requestId);
  loadTradePlan(result, requestId);

  try {
    const params = new URLSearchParams({ symbol: result.providerSymbol, range: analysisChartRange });
    const response = await fetch(`/api/analysis?${params.toString()}`);
    const payload = await response.json();
    if (requestId !== analysisRequestId) return;
    if (!response.ok) throw new Error(payload?.error?.message || "分析数据读取失败");
    analysisPayloadCache.set(cacheKey, payload.data);
    renderStockAnalysis(payload.data);
    if (result.currency === "USD" || !/\.(SS|SZ|BJ)$/i.test(result.providerSymbol || "")) {
      requestIbkrMarketQuotes([result.providerSymbol]).then(([quote]) => {
        if (!quote || requestId !== analysisRequestId || activeAnalysisResult?.providerSymbol !== result.providerSymbol) return;
        const ibkrPayload = {
          ...payload.data,
          ...quote,
          previousClose: quote.previousClose ?? payload.data.previousClose,
        };
        renderStockAnalysis(ibkrPayload);
        const matchedStock = stockBySymbol(result.symbol);
        if (matchedStock) applyQuoteToStock(matchedStock, ibkrPayload);
      }).catch(() => null);
    }
    if (focusSelector) elements.analysisContent.querySelector(focusSelector)?.focus();
    const existingStock = stockBySymbol(result.symbol);
    if (!existingStock) {
      const stock = {
        symbol: result.symbol,
        yahoo: result.providerSymbol,
        name: result.name,
        market: result.market,
        currency: payload.data.currency || result.currency,
        price: payload.data.price,
        change: 0,
        sectorId: result.sectorId || null,
        sector: result.sector || null,
        industry: result.industry || null,
      };
      applyQuoteToStock(stock, analysisQuoteForStock(payload.data));
      stockCatalog.push(stock);
    } else {
      applyQuoteToStock(existingStock, analysisQuoteForStock(payload.data, existingStock.change));
      existingStock.sectorId = result.sectorId || existingStock.sectorId || null;
      existingStock.sector = result.sector || existingStock.sector || null;
      existingStock.industry = result.industry || existingStock.industry || null;
    }
    persistPortfolioState();
  } catch (error) {
    if (requestId !== analysisRequestId) return;
    if (options.preserveContent && activeAnalysisPayload) {
      elements.analysisSource.textContent = `免费延迟数据暂未更新 · 保留上一份分析`;
      showToast(error.message || "新持有期限的数据暂时不可用，已保留上一份分析");
    } else {
      elements.analysisContent.innerHTML = `<div class="analysis-error" role="alert"><strong>暂时无法生成分析</strong><p>${escapeHtml(error.message || "行情数据源暂时不可用，请稍后重试")}</p><button class="button secondary" type="button" data-retry-analysis>重新加载</button></div>`;
    }
  } finally {
    if (requestId === analysisRequestId) elements.analysisContent.removeAttribute("aria-busy");
  }
}

async function searchRemote(query) {
  const requestId = ++searchRequestId;
  renderSearchMessage("正在查询真实行情…", "正在搜索美股");
  try {
    const response = await fetch(`/api/instruments/search?q=${encodeURIComponent(query)}`);
    const payload = await response.json();
    if (requestId !== searchRequestId) return;
    if (!response.ok) throw new Error(payload?.error?.message || "搜索请求失败");
    if (!Array.isArray(payload.data)) throw new Error("数据返回格式不正确");
    const usStocks = payload.data.filter((stock) => stock.currency === "USD");
    if (payload.data.length && !usStocks.length) return renderSearchMessage("目前只支持美股", "搜到的都不是美股，请换一个代码");
    renderSearchOptions(usStocks);
  } catch (error) {
    if (requestId !== searchRequestId) return;
    renderSearchMessage("暂时无法搜索", error.message || "行情数据源暂时不可用，请稍后重试", "alert");
  }
}

function scheduleSearch(query) {
  window.clearTimeout(searchTimer);
  const normalized = query.trim();
  if (!normalized) {
    searchRequestId += 1;
    elements.searchResults.hidden = true;
    return;
  }
  if (/[\u3400-\u9fff]|^\d{6}/.test(normalized)) {
    searchRequestId += 1;
    renderSearchMessage("目前只支持美股", "请输入美股代码或英文名，例如 AMD、Coca-Cola");
    return;
  }
  searchTimer = window.setTimeout(() => searchRemote(normalized), 250);
}

elements.portfolioList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-portfolio-id]");
  if (!button) return;
  activePortfolioId = button.dataset.portfolioId;
  persistPortfolioState();
  if (resolveWorkspaceRoute(window.location.hash) !== "overview") window.location.hash = "overview";
  render();
  updateAnalysisAddButton();
});

elements.homeAdvice.addEventListener("click", (event) => {
  if (event.target.closest("[data-edit-cash]")) openAllocationDialog();
});

elements.overviewWorkspace.addEventListener("click", (event) => {
  const symbol = event.target.closest("[data-open-symbol]")?.dataset.openSymbol;
  if (!symbol) return;
  const stock = stockBySymbol(symbol);
  openStockAnalysis({ ...stock, symbol, providerSymbol: stock?.yahoo || symbol, name: stock?.name || symbol, market: stock?.market || "美股", currency: "USD" });
});

elements.search.addEventListener("input", (event) => scheduleSearch(event.target.value));
elements.search.addEventListener("keydown", (event) => {
  if (event.key === "Escape") elements.searchResults.hidden = true;
});
elements.searchResults.addEventListener("click", (event) => {
  const viewButton = event.target.closest("[data-view-analysis]");
  if (viewButton) {
    const result = latestSearchResults[Number(viewButton.dataset.viewAnalysis)];
    if (result) openStockAnalysis(result);
    return;
  }

  const addButton = event.target.closest("[data-add-result]");
  if (!addButton) return;
  const result = latestSearchResults[Number(addButton.dataset.addResult)];
  if (result) addSearchResultToPortfolio(result, addButton);
});

async function addSearchResultToPortfolio(result, button) {
  const portfolio = activeCustomPortfolio();
  if (portfolio.positions.some((position) => position.symbol === result.symbol)) {
    showToast(`${result.name} 已在当前组合中`);
    renderSearchOptions(latestSearchResults);
    updateAnalysisAddButton();
    return;
  }
  button.disabled = true;
  button.textContent = "读取中…";
  try {
    let stock = stockBySymbol(result.symbol);
    if (!stock) {
      const response = await fetch(`/api/quotes?symbol=${encodeURIComponent(result.providerSymbol)}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error?.message || "行情读取失败");
      stock = {
        symbol: result.symbol,
        yahoo: result.providerSymbol,
        name: result.name,
        market: result.market,
        currency: payload.data.currency || result.currency,
        price: payload.data.price,
        change: payload.data.changePercent ?? 0,
        previousClose: payload.data.previousClose,
        marketDate: payload.data.marketDate,
        quoteTimestamp: payload.data.timestamp,
        quoteSource: payload.data.source,
        sectorId: result.sectorId || null,
        sector: result.sector || null,
        industry: result.industry || null,
      };
      stockCatalog.push(stock);
    }
    openAddPositionDialog(stock);
    button.disabled = false;
    if (button === elements.analysisAddButton) updateAnalysisAddButton();
    else renderSearchOptions(latestSearchResults);
  } catch (error) {
    showToast(error.message || "添加失败，请稍后重试");
    button.disabled = false;
    button.textContent = "重试添加";
  }
}

function selectedPurchaseMode() {
  return elements.addPositionForm.querySelector('input[name="purchase-mode"]:checked')?.value || "quantity";
}

function updatePurchaseMode() {
  const amountMode = selectedPurchaseMode() === "amount";
  elements.purchaseQuantity.hidden = amountMode;
  elements.purchaseQuantityField.hidden = amountMode;
  elements.purchaseQuantity.required = !amountMode;
  elements.purchaseAmount.hidden = !amountMode;
  elements.purchaseAmountField.hidden = !amountMode;
  elements.purchaseAmount.required = amountMode;
  updatePurchasePreview();
}

function renderPositionGuard() {
  if (!pendingPositionStock) return null;
  const guard = positionGuardFor(pendingPositionStock, elements.purchaseCost.value);
  elements.addPositionTitle.textContent = guard.title;
  elements.addPositionSubmit.textContent = guard.submitLabel;
  elements.addPositionGuard.hidden = !guard.warnings.length;
  elements.addPositionGuard.innerHTML = guard.warnings.map((warning) => `<p>${escapeHtml(warning)}</p>`).join("");
  elements.positionAckField.hidden = !guard.requiresAcknowledgement;
  elements.positionAck.required = guard.requiresAcknowledgement;
  return guard;
}

function updatePurchasePreview() {
  if (!pendingPositionStock) return;
  renderPositionGuard();
  const cost = Number(elements.purchaseCost.value);
  const mode = selectedPurchaseMode();
  const quantity = mode === "amount"
    ? Number(elements.purchaseAmount.value) / cost
    : Number(elements.purchaseQuantity.value);
  if (!(cost > 0) || !(quantity > 0)) {
    elements.purchasePreview.textContent = mode === "amount" ? "请填写计划投入金额。" : "请填写计划购买股数。";
    return;
  }
  const amount = quantity * cost;
  elements.purchasePreview.textContent = `预计建立 ${quantity.toLocaleString("zh-CN", { maximumFractionDigits: 6 })} 股，持仓成本 ${formatPrice(amount, pendingPositionStock.currency)}。`;
}

function openAddPositionDialog(stock) {
  pendingPositionStock = stock;
  elements.addPositionForm.reset();
  elements.addPositionStock.textContent = `${stock.name} · ${stock.symbol} · ${stock.market}`;
  elements.purchaseCurrencyLabel.textContent = stock.currency === "USD" ? "美元" : "人民币";
  elements.purchaseCost.value = String(stock.price);
  elements.purchaseQuantity.value = "";
  elements.purchaseAmount.value = "";
  elements.positionAck.checked = false;
  updatePurchaseMode();
  if (!elements.addPositionDialog.open) elements.addPositionDialog.showModal();
  elements.purchaseQuantity.focus();
}

elements.holdingsBody.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-symbol]");
  if (!button) return;
  const portfolio = activeCustomPortfolio();
  const stock = stockBySymbol(button.dataset.removeSymbol);
  portfolio.positions = portfolio.positions.filter((position) => position.symbol !== stock.symbol);
  persistPortfolioState();
  showToast(`已从当前组合移除 ${stock.name}`);
  render();
});

elements.addPositionForm.addEventListener("change", (event) => {
  if (event.target.matches('input[name="purchase-mode"]')) updatePurchaseMode();
});
elements.addPositionForm.addEventListener("input", (event) => {
  if (event.target.matches("#purchase-cost, #purchase-quantity, #purchase-amount")) updatePurchasePreview();
});
elements.addPositionForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const portfolio = activeCustomPortfolio();
  if (!pendingPositionStock || !portfolio) return;
  const guard = renderPositionGuard();
  if (guard?.requiresAcknowledgement && !elements.positionAck.checked) {
    showToast("请先确认这笔交易已在券商成交");
    elements.positionAck.focus();
    return;
  }
  try {
    const position = createPositionFromPurchase(pendingPositionStock, {
      mode: selectedPurchaseMode(),
      cost: elements.purchaseCost.value,
      quantity: elements.purchaseQuantity.value,
      amount: elements.purchaseAmount.value,
    });
    if (portfolio.positions.some(({ symbol }) => symbol === position.symbol)) {
      throw new Error(`${pendingPositionStock.name} 已在 ${portfolio.name} 中`);
    }
    portfolio.positions.push(position);
    persistPortfolioState();
    elements.addPositionDialog.close();
    showToast(`已将 ${pendingPositionStock.name} 按实际建仓信息加入 ${portfolio.name}`);
    pendingPositionStock = null;
    render();
    renderSearchOptions(latestSearchResults);
    updateAnalysisAddButton();
  } catch (error) {
    showToast(error.message || "建仓信息不完整");
  }
});
function closeAddPositionDialog() {
  elements.addPositionDialog.close();
  pendingPositionStock = null;
  updateAnalysisAddButton();
}
document.querySelector("#cancel-add-position").addEventListener("click", closeAddPositionDialog);
document.querySelector("#cancel-add-position-secondary").addEventListener("click", closeAddPositionDialog);
elements.addPositionDialog.addEventListener("click", (event) => {
  if (event.target === elements.addPositionDialog) closeAddPositionDialog();
});

elements.holdingsEmpty.querySelector("button").addEventListener("click", () => elements.search.focus());
document.querySelector("#open-create-dialog").addEventListener("click", () => elements.dialog.showModal());
document.querySelector("#cancel-create").addEventListener("click", () => elements.dialog.close());
elements.createForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const formData = new FormData(elements.createForm);
  const name = formData.get("portfolio-name").trim();
  if (!name) return;
  const newPortfolio = {
    id: `portfolio-${Date.now()}`,
    name,
    description: formData.get("portfolio-description").trim(),
    color: ["#39d98a", "#57b8ff", "#f2b84b", "#ff8f70"][portfolios.length % 4],
    cash: 0,
    positions: [],
  };
  portfolios.push(newPortfolio);
  activePortfolioId = newPortfolio.id;
  persistPortfolioState();
  elements.createForm.reset();
  elements.dialog.close();
  showToast(`已创建组合：${name}`);
  render();
});

document.querySelector("#open-allocation-dialog").addEventListener("click", openAllocationDialog);
document.querySelector("#cancel-allocation").addEventListener("click", () => elements.allocationDialog.close());
elements.allocationForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const portfolio = activeCustomPortfolio();
  try {
    const positions = [...elements.allocationPositions.querySelectorAll("[data-allocation-symbol]")].map((row) => ({
      symbol: row.dataset.allocationSymbol,
      quantity: row.querySelector("[data-allocation-quantity]").value,
      cost: row.querySelector("[data-allocation-cost]").value,
    }));
    Object.assign(portfolio, updatePortfolioAllocation(portfolio, {
      cash: elements.allocationCash.value,
      positions,
    }));
    persistPortfolioState();
    elements.allocationDialog.close();
    render();
    showToast(`已保存 ${portfolio.name} 的仓位设置`);
  } catch (error) {
    showToast(error.message || "仓位设置保存失败");
  }
});
elements.allocationDialog.addEventListener("click", (event) => {
  if (event.target === elements.allocationDialog) elements.allocationDialog.close();
});

document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    elements.search.focus();
  }
});

function microChartCandles(chart) {
  try {
    const candles = JSON.parse(chart.dataset.microCandles || "[]");
    return Array.isArray(candles) ? candles : [];
  } catch {
    return [];
  }
}

function compactChartVolume(value) {
  return new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 }).format(Number(value) || 0);
}

function showMicroChartPoint(chart, ratio) {
  const candles = microChartCandles(chart);
  const point = getMicroChartPoint(candles, ratio);
  if (!point) return;
  const shell = chart.closest(".micro-chart-shell");
  const tooltip = shell?.querySelector(".micro-chart-tooltip");
  const cursor = chart.querySelector(".micro-chart-cursor");
  if (!shell || !tooltip || !cursor) return;
  const formatValue = chart.dataset.valueUnit === "currency"
    ? (value) => formatPrice(Number(value) || 0, chart.dataset.currency || "USD")
    : formatIndexPoints;
  const percent = candles.length > 1 ? point.index / (candles.length - 1) * 100 : 50;
  const x = 44 + percent / 100 * (690 - 44);
  cursor.setAttribute("x1", x.toFixed(2));
  cursor.setAttribute("x2", x.toFixed(2));
  tooltip.querySelector("strong").textContent = formatMicroMarketTime(point.time);
  tooltip.querySelector("span").textContent = `开 ${formatValue(point.open)} · 高 ${formatValue(point.high)} · 低 ${formatValue(point.low)} · 收 ${formatValue(point.close)}`;
  tooltip.querySelector("em").textContent = `买方估算 ${compactChartVolume(point.buyVolume)} · 卖方估算 ${compactChartVolume(point.sellVolume)}`;
  tooltip.querySelector("small").textContent = `Delta ${Number(point.delta) >= 0 ? "+" : ""}${compactChartVolume(point.delta)} · 总量 ${compactChartVolume(point.volume)}`;
  const indicatorValues = tooltip.querySelector("[data-indicator-values]");
  if (indicatorValues) {
    const rsi = point.rsi14 == null ? "--" : Number(point.rsi14).toFixed(1);
    const macd = point.macd == null ? "--" : Number(point.macd).toFixed(3);
    const signal = point.macdSignal == null ? "--" : Number(point.macdSignal).toFixed(3);
    indicatorValues.textContent = `RSI ${rsi} · MACD ${macd} · 信号 ${signal}`;
  }
  const vwapValue = tooltip.querySelector("[data-vwap-value]");
  if (vwapValue) vwapValue.textContent = point.vwap == null ? "VWAP --" : `VWAP ${formatValue(point.vwap)} · 柱体 ${Number(point.macdHistogram || 0).toFixed(3)}`;
  tooltip.hidden = false;
  tooltip.classList.toggle("is-flipped", percent > 64);
  shell.style.setProperty("--tooltip-x", `${Math.max(2, Math.min(98, percent))}%`);
  shell.classList.add("is-active");
  chart.dataset.activeIndex = String(point.index);
}

function hideMicroChartPoint(chart) {
  const shell = chart.closest(".micro-chart-shell");
  shell?.classList.remove("is-active");
  const tooltip = shell?.querySelector(".micro-chart-tooltip");
  if (tooltip) tooltip.hidden = true;
}

document.addEventListener("click", (event) => {
  const companyTab = event.target.closest?.("[data-company-analysis-tab]");
  if (companyTab && activeAnalysisPayload) {
    activeCompanyAnalysisTab = companyTab.dataset.companyAnalysisTab || "market";
    renderStockAnalysis(activeAnalysisPayload);
    elements.analysisContent.querySelector(`[data-company-analysis-tab="${activeCompanyAnalysisTab}"]`)?.focus();
    return;
  }
  if (!event.target.closest(".search-wrap")) elements.searchResults.hidden = true;
});
document.addEventListener("keydown", (event) => {
  const tab = event.target.closest?.("[data-company-analysis-tab]");
  if (!tab || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const tabs = [...tab.closest('[role="tablist"]')?.querySelectorAll('[role="tab"]') || []];
  if (!tabs.length) return;
  event.preventDefault();
  const index = tabs.indexOf(tab);
  const nextIndex = event.key === "Home" ? 0
    : event.key === "End" ? tabs.length - 1
      : event.key === "ArrowRight" ? (index + 1) % tabs.length
        : (index - 1 + tabs.length) % tabs.length;
  tabs[nextIndex].click();
});
document.addEventListener("change", (event) => {
  if (!event.target.matches("[data-stock-chart-range]")) return;
  analysisChartRange = event.target.value || "3m";
  if (activeAnalysisResult) openStockAnalysis(activeAnalysisResult, "[data-stock-chart-range]", { preserveContent: true });
});
document.addEventListener("submit", (event) => {
  const newsCredentialForm = event.target.closest?.("[data-news-credential-form]");
  if (newsCredentialForm) {
    event.preventDefault();
    const providerId = newsCredentialForm.dataset.newsCredentialForm;
    const apiKey = String(new FormData(newsCredentialForm).get("apiKey") || "");
    saveNewsCredential(providerId, apiKey);
    return;
  }
  const brokerForm = event.target.closest?.("[data-broker-form]");
  if (brokerForm) {
    event.preventDefault();
    const sourceId = brokerForm.dataset.brokerForm;
    const config = Object.fromEntries(new FormData(brokerForm).entries());
    syncBrokerAccount(sourceId, config);
    return;
  }
});
document.addEventListener("pointermove", (event) => {
  const chart = event.target.closest?.("[data-micro-chart]");
  if (!chart) return;
  const bounds = chart.getBoundingClientRect();
  const viewBoxX = (event.clientX - bounds.left) / bounds.width * 920;
  showMicroChartPoint(chart, (viewBoxX - 44) / (690 - 44));
});
document.addEventListener("pointerout", (event) => {
  const chart = event.target.closest?.("[data-micro-chart]");
  if (!chart || chart.contains(event.relatedTarget)) return;
  hideMicroChartPoint(chart);
});
document.addEventListener("focusin", (event) => {
  if (event.target.matches?.("[data-micro-chart]")) showMicroChartPoint(event.target, 1);
});
document.addEventListener("focusout", (event) => {
  if (event.target.matches?.("[data-micro-chart]")) hideMicroChartPoint(event.target);
});
document.addEventListener("keydown", (event) => {
  const chart = event.target.matches?.("[data-micro-chart]") ? event.target : null;
  if (!chart || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const candles = microChartCandles(chart);
  if (!candles.length) return;
  const current = Number(chart.dataset.activeIndex || candles.length - 1);
  const index = event.key === "Home" ? 0 : event.key === "End" ? candles.length - 1 : Math.max(0, Math.min(candles.length - 1, current + (event.key === "ArrowLeft" ? -1 : 1)));
  showMicroChartPoint(chart, candles.length > 1 ? index / (candles.length - 1) : 0);
});
window.addEventListener("hashchange", renderWorkspaceRoute);
window.addEventListener("focus", () => {
  if (resolveWorkspaceRoute(window.location.hash) === "data-sources") refreshDataSourceHealth();
});
window.addEventListener("online", () => {
  if (resolveWorkspaceRoute(window.location.hash) === "data-sources") refreshDataSourceHealth();
});

document.querySelector("#close-analysis").addEventListener("click", () => {
  window.clearTimeout(companyResearchRefreshTimer);
  elements.analysisDialog.close();
});
elements.analysisAddButton.addEventListener("click", () => {
  if (activeAnalysisResult) addSearchResultToPortfolio(activeAnalysisResult, elements.analysisAddButton);
});
elements.analysisContent.addEventListener("click", (event) => {
  if (event.target.closest("[data-retry-analysis]") && activeAnalysisResult) openStockAnalysis(activeAnalysisResult);
  if (event.target.closest("[data-lock-plan]")) changeLockedPlan(true);
  if (event.target.closest("[data-clear-plan]")) changeLockedPlan(false);
});
elements.analysisDialog.addEventListener("click", (event) => {
  if (event.target === elements.analysisDialog) {
    window.clearTimeout(companyResearchRefreshTimer);
    elements.analysisDialog.close();
  }
});
elements.analysisDialog.addEventListener("close", () => window.clearTimeout(companyResearchRefreshTimer));

elements.themeToggle.addEventListener("click", () => {
  const isDark = document.documentElement.dataset.theme === "dark";
  document.documentElement.dataset.theme = isDark ? "light" : "dark";
  elements.themeToggle.setAttribute("aria-pressed", String(!isDark));
  elements.themeToggle.setAttribute("aria-label", isDark ? "切换到深色模式" : "切换到浅色模式");
  elements.themeToggle.querySelector("span").textContent = isDark ? "☾" : "☀";
});

elements.refreshBrokerPositions?.addEventListener("click", () => refreshSavedIbkrSnapshot(true));

render();
renderFxRateStatus();
refreshFxRate();
queueMicrotask(refreshDataSourceHealth);
refreshSavedIbkrSnapshot();
refreshPortfolioQuotes().catch(() => null);
