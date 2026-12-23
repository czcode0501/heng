import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { companyResearchRefreshDelay, renderCompanyAnalysisShell } from "../signals/stock-analysis/company-research-view.js";

const research = {
  market: "united-states",
  symbol: "EXM",
  companyName: "Example Inc.",
  fundamentals: {
    status: "live",
    periods: [
      { periodEnd: "2030-06-30", filedAt: "2030-07-25", form: "10-Q", revenue: 1400, netIncome: 180, operatingCashFlow: 260, capex: 60, freeCashFlow: 200, assets: 3600, liabilities: 1400, equity: 2200, epsDiluted: 1.8, currency: "USD" },
      { periodEnd: "2030-03-31", filedAt: "2030-04-25", form: "10-Q", revenue: 1100, netIncome: 160, operatingCashFlow: 240, capex: 40, freeCashFlow: 200, assets: 3400, liabilities: 1350, equity: 2050, epsDiluted: 1.6, currency: "USD" },
      { periodEnd: "2029-06-30", filedAt: "2029-07-25", form: "10-Q", revenue: 1200, netIncome: 150, operatingCashFlow: 220, capex: 50, freeCashFlow: 170, assets: 3200, liabilities: 1300, equity: 1900, epsDiluted: 1.5, currency: "USD" },
    ],
    source: { label: "SEC EDGAR", url: "https://www.sec.gov/edgar/search/", quality: "primary" },
  },
  news: [
    { title: "Example raises full-year outlook", publisher: "Example Wire", publishedAt: "2030-07-27T14:00:00Z", url: "https://example.com/news", summary: "Demand improved while management raised guidance.", category: "earnings" },
  ],
  filings: [],
  providers: [
    { id: "sec", label: "SEC EDGAR", channel: "财报与增长", status: "live", detail: "官方披露，随申报更新。", url: "https://www.sec.gov/" },
    { id: "finnhub", label: "Finnhub", channel: "公司新闻", status: "not-configured", detail: "设置 FINNHUB_API_KEY 后启用。", url: "https://www.finnhub.io/" },
  ],
  meta: {
    fetchedAt: "2030-07-27T14:05:00+00:00",
    nextRefreshAt: "2030-07-27T14:15:00+00:00",
    refreshAfterSeconds: 600,
    dynamic: true,
  },
};

test("news tab distinguishes official filings from optional media news", () => {
  const markup = renderCompanyAnalysisShell({
    marketMarkup: "MARKET",
    research: {
      ...research,
      news: [
        { title: "8-K · Current report", publisher: "SEC EDGAR · 官方公司披露", publishedAt: "2030-07-28T12:00:00Z", url: "https://www.sec.gov/Archives/example.htm", summary: "重大事项披露", category: "company", sourceType: "official-filing" },
        ...research.news,
      ],
    },
    activeTab: "news",
  });

  assert.match(markup, /官方披露/);
  assert.match(markup, /媒体新闻/);
  assert.match(markup, /8-K · Current report/);
});

test("news tab presents current media coverage and official disclosures as separate groups", () => {
  const official = { title: "8-K · Current report", publisher: "SEC EDGAR", publishedAt: "2030-07-28T12:00:00Z", url: "https://www.sec.gov/Archives/example.htm", summary: "重大事项披露", category: "company", sourceType: "official-filing" };
  const media = { title: "Apple supplier outlook improves", publisher: "Example Business", publishedAt: "2030-07-29T12:00:00Z", url: "https://example.com/apple", summary: "Analysts raised estimates.", category: "company", sourceType: "media-news", providerId: "gnews" };
  const markup = renderCompanyAnalysisShell({
    marketMarkup: "MARKET",
    research: { ...research, news: [media, official], mediaNews: [media], officialEvents: [official] },
    activeTab: "news",
  });

  assert.match(markup, /最新媒体新闻/);
  assert.match(markup, /官方披露与公告/);
  assert.match(markup, /Apple supplier outlook improves/);
  assert.match(markup, /8-K · Current report/);
  assert.match(markup, /Example Business/);
});

test("company research refresh delay follows response metadata instead of a calendar date", () => {
  assert.equal(companyResearchRefreshDelay(research), 600_000);
  assert.equal(companyResearchRefreshDelay({ meta: { refreshAfterSeconds: 2 } }), 30_000);
  assert.equal(companyResearchRefreshDelay({}), 600_000);
});

test("company analysis shell exposes three accessible tabs and dynamic source timestamps", () => {
  const markup = renderCompanyAnalysisShell({
    marketMarkup: "<section>MARKET FACTS</section>",
    research,
    activeTab: "fundamentals",
  });

  assert.match(markup, /role="tablist"/);
  assert.equal((markup.match(/role="tab"/g) || []).length, 3);
  assert.match(markup, /进出场/);
  assert.match(markup, />财报</);
  assert.match(markup, />新闻</);
  assert.doesNotMatch(markup, /经理/);
  assert.match(markup, /aria-selected="true"[^>]*>财报</);
  assert.match(markup, /2030-06-30/);
  assert.match(markup, /营收同比/);
  assert.match(markup, /净利润同比/);
  assert.match(markup, /SEC EDGAR/);
  assert.match(markup, /公司研究数据源状态/);
  assert.match(markup, /Finnhub/);
  assert.match(markup, /待配置/);
  assert.match(markup, /Example raises full-year outlook/);
});

test("the entry-exit tab hides provider diagnostics, other tabs keep them folded", () => {
  const markup = renderCompanyAnalysisShell({
    marketMarkup: '<section id="decision-first">DECISION FIRST</section>',
    research,
    activeTab: "market",
  });

  assert.doesNotMatch(markup, /company-provider-details/);
  const news = renderCompanyAnalysisShell({ marketMarkup: "", research, activeTab: "news" });
  assert.match(news, /<details class="company-provider-details">/);
  assert.match(news, /<summary>数据来源与连接状态/);
  assert.match(news, /公司研究数据源状态/);
});

test("company research treats provider URLs as untrusted and labels stale fallback", () => {
  const markup = renderCompanyAnalysisShell({
    marketMarkup: "MARKET",
    research: {
      ...research,
      news: [{ title: "Unsafe item", url: "javascript:alert(1)", publisher: "Unknown" }],
      meta: { ...research.meta, stale: true, refreshError: "TimeoutError" },
    },
    activeTab: "news",
  });

  assert.doesNotMatch(markup, /javascript:/i);
  assert.match(markup, /刷新失败，显示的是上次的/);
  assert.match(markup, /Unsafe item/);
});

test("new company research production files do not contain a fixed YYYY-MM-DD date", () => {
  for (const file of [
    "../company_research.py",
    "../signals/stock-analysis/company-research-view.js",
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /20\d{2}-\d{2}-\d{2}/, file);
  }
});
