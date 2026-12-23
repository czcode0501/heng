const TREND_LABELS = {
  up: "向上（价格在 200 日线上方，50 日线在涨）",
  down: "向下（价格在 200 日线下方，50 日线在跌）",
  mixed: "方向不明（200 日线和 50 日线的信号不一致）",
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

const money = (value) => `$${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (value) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(1)}%`;

/** 回放显示概率只有大致准确，所以只说“几成”，不显示到个位数。 */
export function chanceWords(percent) {
  if (percent < 20) return "不到两成";
  if (percent < 30) return "两三成";
  if (percent < 40) return "三四成";
  return "四成以上";
}

/** 只把位置和趋势这两个事实放在一起说明，不给出买卖指令。 */
export function rulerSummary(ruler) {
  const low = ruler.position < 30;
  const high = ruler.position >= 70;
  if (low && ruler.trend === "down") return "已经跌得比较多，但趋势还在向下，不能当作已经见底；想买更适合分批。";
  if (low) return "位置偏低，趋势没有明确向下；仍可能碰到下面的潜在底部，想买更适合分批。";
  if (high && ruler.trend === "up") return "涨得比较多，但趋势还在向上。历史上位置高不等于马上会跌，已持有的可以先盯住下面的潜在底部。";
  if (high) return "位置偏高，趋势已经不再明确向上；已持有的留意利润回吐，想买不必着急。";
  if (ruler.trend === "down") return "位置在中间，但趋势向下；想买更适合分批。";
  return "位置在中间，不算明显的顶部或底部。";
}

function levelCell(label, level, odds, tone) {
  return `<div class="${tone}"><dt>${label}</dt><dd>${money(level.price)}<em>${signed(level.changePct)}</em></dd><small>${odds}</small></div>`;
}

function holdingLine(ruler, holding) {
  const cost = Number(holding?.cost);
  if (!Number.isFinite(cost) || cost <= 0) return "";
  const result = (price) => signed((price / cost - 1) * 100);
  return `<p class="ruler-holding"><strong>你的成本 ${money(cost)}，按收盘价现在 ${result(ruler.close)}。</strong>如果跌到一般底部，变成 ${result(ruler.bottom.usual.price)}；跌到较差底部，变成 ${result(ruler.bottom.severe.price)}。</p>`;
}

function recordLine(ruler) {
  const { record, backtest } = ruler;
  const replay = `历史回放（${escapeHtml(backtest.from)} 年起）：${backtest.top80Pct}% 没超过较强顶部，${backtest.bottom80Pct}% 没跌破较差底部，目标都是 80%。`;
  if (!record) return `${replay}这次的判断没有存档成功。`;
  const live = record.scored
    ? `实际打分 ${record.scored} 次：${record.topHeldPct}% 没超过较强顶部，${record.bottomHeldPct}% 没跌破较差底部。`
    : `已存档 ${record.saved} 次判断，满 ${ruler.horizonDays} 个交易日后自动打分。`;
  return `${replay}${live}`;
}

export function renderPriceRuler(ruler, { title = "", holding = null } = {}) {
  if (!ruler) return "";
  const heading = `${title ? `${escapeHtml(title)} · ` : ""}顶底尺子`;
  if (ruler.status === "loading") {
    return `<section class="price-ruler" aria-label="顶底尺子" aria-busy="true"><header><h4>${heading}</h4><span>正在读取历史日线…</span></header></section>`;
  }
  if (ruler.position == null) {
    return `<section class="price-ruler" aria-label="顶底尺子"><header><h4>${heading}</h4><span>暂不可用</span></header><p role="status">${escapeHtml(ruler.issue || "历史日线暂时不可用")}</p></section>`;
  }
  const isFund = ["SPY", "QQQ"].includes(ruler.symbol);
  const drop = isFund ? "" : `<li>未来 3 个月内，从现价先跌 ${ruler.warningDropPct}% 以上的可能：<strong>${chanceWords(ruler.dropChancePct)}</strong></li>`;
  return `<section class="price-ruler" aria-label="${heading}">
    <header><h4>${heading}</h4><span>截至 ${escapeHtml(ruler.asOf)} 收盘 ${money(ruler.close)}${ruler.status === "stale" ? " · 使用上次成功数据" : ""}</span></header>
    <div class="ruler-track" role="img" aria-label="当前位置 ${ruler.position}，0 偏底，100 偏顶，${escapeHtml(ruler.zone.label)}">
      <i style="left:${Math.min(100, Math.max(0, ruler.position))}%"></i>
    </div>
    <div class="ruler-scale"><span>偏底</span><strong>${ruler.position} / 100 · ${escapeHtml(ruler.zone.label)}</strong><span>偏顶</span></div>
    <p>${rulerSummary(ruler)}</p>
    <dl class="ruler-levels">
      ${levelCell("较差底部", ruler.bottom.severe, "约五分之一会碰到", "down")}
      ${levelCell("一般底部", ruler.bottom.usual, "约一半会碰到", "down")}
      ${levelCell("一般顶部", ruler.top.usual, "约一半会碰到", "up")}
      ${levelCell("较强顶部", ruler.top.strong, "约五分之一会碰到", "up")}
    </dl>
    ${holdingLine(ruler, holding)}
    <ul>
      <li>离近一年最高 ${signed(ruler.fromHighPct)}，离近一年最低 ${signed(ruler.fromLowPct)}</li>
      <li>趋势：${TREND_LABELS[ruler.trend] || "--"}</li>
      ${drop}
    </ul>
    <details><summary>这把尺子准不准</summary><p>上下价位是未来 3 个月内可能碰到的范围，按这只标的自己的波动折算，不是预测点位。位置只说明现在相对自己过去 5 年是高还是低；回放中位置高低几乎不影响之后的涨跌空间。${recordLine(ruler)}</p></details>
  </section>`;
}
