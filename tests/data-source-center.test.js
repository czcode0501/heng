import test from "node:test";
import assert from "node:assert/strict";

import {
  brokerConnectionErrorMessage,
  dataSourceNetworkFailure,
  loadIbkrAutoSyncConfig,
  loadIbkrSnapshotCache,
  saveIbkrSnapshotCache,
  saveIbkrAutoSyncConfig,
} from "../data-sources/model.js";
import { describeMarketRouting, renderDataSourceCenter } from "../data-sources/view.js";

test("data source center provides secure Finnhub and GNews credential forms", () => {
  const html = renderDataSourceCenter({
    statuses: {},
    newsCredentials: {
      finnhub: { configured: false, state: "not-configured", message: "尚未配置" },
      gnews: { configured: true, state: "ready", source: "environment", message: "已配置" },
    },
  });

  assert.match(html, /更多媒体报道/);
  assert.match(html, /data-news-credential-form="finnhub"/);
  assert.match(html, /data-news-credential-form="gnews"/);
  assert.match(html, /name="apiKey"[^>]*type="password"/);
  assert.match(html, /FINNHUB_API_KEY/);
  assert.match(html, /GNEWS_API_KEY/);
  assert.match(html, /保存并检查/);
  assert.match(html, /环境变量/);
  assert.doesNotMatch(html, /value="[^\"]*secret/i);
});

test("a stale backend 404 is explained as a restart problem", () => {
  assert.match(brokerConnectionErrorMessage(404, { error: { message: "接口不存在" } }), /版本过旧/);
  assert.match(brokerConnectionErrorMessage(502, { error: { message: "TWS API 未安装" } }), /TWS API 未安装/);
});

test("network failures distinguish the local API lifecycle from an upstream outage", () => {
  const failure = dataSourceNetworkFailure(new TypeError("Failed to fetch"));
  assert.equal(failure.state, "api_offline");
  assert.match(failure.message, /本地数据服务未连接/);
  assert.doesNotMatch(failure.message, /免费数据源失败/);
});

test("IBKR auto sync persists only loopback connection settings", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };

  saveIbkrAutoSyncConfig(storage, {
    host: "127.0.0.1",
    port: 7497,
    clientId: 18,
    accountId: "U1234567",
    password: "must-not-persist",
  });

  const serialized = [...values.values()].join("");
  assert.doesNotMatch(serialized, /U1234567|must-not-persist|password|accountId/);
  assert.deepEqual(loadIbkrAutoSyncConfig(storage), {
    host: "127.0.0.1",
    port: 7497,
    clientId: 18,
  });
});

test("the last successful IBKR snapshot survives a page reload in session storage", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const snapshot = {
    sourceId: "ibkr",
    fetchedAt: "2026-08-16T13:00:00.000Z",
    account: { maskedId: "U1•••74", currency: "USD", totalAsset: 1000 },
    positions: [{ symbol: "AAPL", marketValue: 600 }],
    meta: { positionCount: 1, priceSource: "IBKR TWS Account Window" },
  };

  saveIbkrSnapshotCache(storage, snapshot);
  const restored = loadIbkrSnapshotCache(storage);

  assert.equal(restored.positions[0].symbol, "AAPL");
  assert.equal(restored.meta.snapshotState, "cached");
  assert.equal(restored.meta.positionCount, 1);
});

test("IBKR session snapshot cache rejects malformed or non-IBKR data", () => {
  const storage = { getItem: () => JSON.stringify({ sourceId: "qmt", positions: [] }) };
  assert.equal(loadIbkrSnapshotCache(storage), null);
});

test("the connect page leads with one read-only IBKR form and drops sources that do not work", () => {
  const html = renderDataSourceCenter({ savedConfig: { port: 4001, clientId: 7 } });
  const form = html.match(/<form[^>]*data-broker-form="ibkr"[\s\S]*?<\/form>/)[0];
  assert.match(form, /127\.0\.0\.1/);
  assert.match(form, /value="4001"/);
  assert.match(form, /value="7"/);
  assert.doesNotMatch(form, /password|提交订单/i);
  assert.ok(html.indexOf(form) < html.indexOf("data-news-credential-form"));
  assert.doesNotMatch(html, /后续开放|QMT|iFinD|Databento/);
});

test("the page says where prices come from now", () => {
  assert.match(renderDataSourceCenter({ statuses: { routing: { "united-states": { sourceId: "ibkr", port: 7497 } } } }), /价格来自：IBKR（端口 7497）/);
  assert.match(renderDataSourceCenter(), /价格来自：Yahoo（有延迟）/);
  assert.equal(describeMarketRouting({ sourceId: "free", state: "fallback" }).sourceId, "free");
});
