import test from "node:test";
import assert from "node:assert/strict";

import { renderCompanyAnalysisShell } from "../signals/stock-analysis/company-research-view.js";

test("quarterly facts summarize change before a collapsed full table", () => {
  const research = {
    fundamentals: { periods: [
      { periodEnd: "2030-06-30", filedAt: "2030-07-25", revenue: 10, currency: "USD" },
      { periodEnd: "2030-03-31", filedAt: "2030-04-25", revenue: 9, currency: "USD" },
    ] },
    meta: { fetchedAt: "2030-07-27T00:00:00Z" }, providers: [], news: [],
  };
  const html = renderCompanyAnalysisShell({ marketMarkup: "MARKET", research, activeTab: "fundamentals" });
  assert.match(html, /最近有变化/);
  assert.ok(html.indexOf("最近有变化") < html.indexOf("完整季度财报与指标表"));
  assert.doesNotMatch(html.match(/<details class="company-fundamentals-details"[^>]*>/)?.[0] || "", /open/);
});
