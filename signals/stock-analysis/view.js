import { renderTradePlan } from "../trade-plan/view.js";
import { getTrendPresentation } from "../../search-flow.js";
import { renderTechnicalChart } from "../micro-data/view.js";

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function formatPrice(value, currency) {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: currency || "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(finite(value));
}

const STOCK_CHART_RANGES = [
  ["1d", "1日"],
  ["1w", "1周"],
  ["1m", "1月"],
  ["3m", "3月"],
  ["1y", "1年"],
];

function renderStockChartRangeControl(selectedRange) {
  const selected = STOCK_CHART_RANGES.some(([id]) => id === selectedRange) ? selectedRange : "3m";
  return `<label class="stock-chart-range-control"><span>图表周期</span><select data-stock-chart-range aria-label="选择技术图表时间范围">${STOCK_CHART_RANGES.map(([id, label]) => `<option value="${id}"${id === selected ? " selected" : ""}>${label}</option>`).join("")}</select></label>`;
}

export function renderStockAnalysisMarkup(payload, options = {}) {
  const metrics = payload.analysis || {};
  const chart = payload.chart || {};
  const trend = getTrendPresentation(metrics.trend);
  const periodChange = finite(payload.changePercent);
  const ma20Distance = metrics.ma20 ? (payload.price / metrics.ma20 - 1) * 100 : 0;
  const rsi = metrics.rsi14 == null ? null : finite(metrics.rsi14);
  const rsiState = rsi == null ? "数据预热中" : rsi >= 70 ? "偏热" : rsi <= 30 ? "偏冷" : rsi >= 50 ? "中性偏强" : "中性偏弱";
  const rangePosition = Math.min(100, Math.max(0, finite(metrics.rangePosition, 50)));
  const histogram = metrics.macdHistogram == null ? null : finite(metrics.macdHistogram);
  const vwapDistance = metrics.vwapDistancePercent == null ? null : finite(metrics.vwapDistancePercent);
  const technicalModel = {
    candles: chart.candles || [],
    profile: chart.profile || { bins: [], vacuumZones: [] },
    indicatorConfig: chart.indicatorConfig || {},
    dataWindow: chart.dataWindow || {},
  };
  const card = payload.currency === "USD"
    ? renderTradePlan(options.tradePlan, { position: options.context?.position, sizing: options.context?.sizing, lock: options.lockedPlan })
    : `<section class="trade-plan" aria-label="进出场卡"><h3>进出场卡目前只支持美股</h3><p role="status">这只股票只能看行情，衡策不给买卖价位。</p></section>`;
  return `${card}
  <details class="stock-raw-data-mode">
    <summary><span><strong>K 线和技术指标</strong><small>只作参考，不影响上面的结论</small></span><em>展开</em></summary>
    <div class="stock-raw-data-content">
  <span class="sr-only">RSI 14 · 日线</span>
  <section class="analysis-overview" aria-label="行情概览">
    <div class="analysis-price-block">
      <span>最新价格</span>
      <strong>${formatPrice(payload.price, payload.currency)}</strong>
      <em class="analysis-change ${periodChange >= 0 ? "positive" : "negative"}">${periodChange >= 0 ? "+" : ""}${periodChange.toFixed(2)}%</em>
    </div>
    <div class="trend-summary ${trend.tone}">
      <span>趋势判断</span>
      <strong>${trend.label}</strong>
      <p>${trend.summary}</p>
    </div>
  </section>
  <section class="analysis-metrics" aria-label="价格趋势与动量快照">
    <article><span>20周期均线</span><strong>${formatPrice(metrics.ma20, payload.currency)}</strong><small class="${ma20Distance >= 0 ? "positive" : "negative"}">现价${ma20Distance >= 0 ? "高于" : "低于"} ${Math.abs(ma20Distance).toFixed(2)}%</small></article>
    <article><span>60周期均线</span><strong>${metrics.ma60 == null ? "数据不足" : formatPrice(metrics.ma60, payload.currency)}</strong><small>中期趋势参考</small></article>
    <article><span>价格强弱（RSI）</span><strong>${rsi == null ? "还不能判断" : rsi.toFixed(1)}</strong><small>${rsi == null ? "等待至少14根K线" : rsiState}</small></article>
    <article><span>趋势动量（MACD）</span><strong class="${histogram != null && histogram >= 0 ? "positive" : "negative"}">${histogram == null ? "还不能判断" : `${histogram >= 0 ? "+" : ""}${histogram.toFixed(3)}`}</strong><small>${histogram == null ? "等待更多K线" : histogram >= 0 ? "上涨动力占优" : "下跌动力占优"}</small></article>
    <article><span>距离成交均价（VWAP）</span><strong>${vwapDistance == null ? "还不能计算" : `${vwapDistance >= 0 ? "+" : ""}${vwapDistance.toFixed(2)}%`}</strong><small>偏离过大时不要仅凭该指标追价</small></article>
    <article><span>买卖方向估算</span><strong>${finite(metrics.buyShare).toFixed(1)}% 买方</strong><small>由日常行情（OHLCV）估算，并非逐笔成交</small></article>
  </section>
  ${renderTechnicalChart(technicalModel, {
    className: "analysis-technical-chart",
    eyebrow: "单股价格与量价证据",
    title: "价格、成交方向与动量",
    valueUnit: "currency",
    currency: payload.currency,
    headerActions: renderStockChartRangeControl(options.chartRange || payload.range || "3m"),
    ariaLabel: "单只股票价格、成交均价、买卖方向估算、价格强弱与趋势动量走势图。移动鼠标或使用左右方向键查看具体时间和指标值。",
  })}
  <section class="range-card" aria-labelledby="price-range-title">
    <div class="range-heading"><div><span>所选数据样本收盘区间</span><strong id="price-range-title">当前位于区间 ${rangePosition.toFixed(0)}%</strong></div><small>${finite(metrics.sampleDays)} 根K线</small></div>
    <div class="range-track" aria-hidden="true"><i style="--range-position:${rangePosition}%"></i></div>
    <div class="range-values"><span>低 ${formatPrice(metrics.periodLow, payload.currency)}</span><span>高 ${formatPrice(metrics.periodHigh, payload.currency)}</span></div>
  </section>
  <p class="analysis-method-note">成交均价（VWAP）使用该股票自身价格与成交量；买卖方向仍由K线收盘位置和实体方向估算，不等同于交易所逐笔主动买卖数据。</p>
    </div>
  </details>`;
}
