import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveWorkspaceRoute } from "../workspace-route.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const html = read("index.html");

test("old bookmarks return to the home page", () => {
  assert.equal(resolveWorkspaceRoute("#data-sources"), "data-sources");
  for (const hash of ["", "#overview", "#signals/macro", "#micro-data", "#analysis"]) assert.equal(resolveWorkspaceRoute(hash), "overview");
});

test("navigation has two pages and home reads advice, holdings, then temperature", () => {
  assert.equal(html.match(/class="nav-link/g).length, 2);
  const order = ["home-advice", "custom-portfolio-dashboard", "temperature-panel"].map((id) => html.indexOf(`id="${id}"`));
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2]);
  assert.doesNotMatch(html, /eyebrow|贵州茅台|A股|投资经理/);
});

test("every element the app looks up exists in the page", () => {
  for (const [, id] of read("app.js").matchAll(/querySelector\("#([\w-]+)"\)/g)) assert.ok(html.includes(`id="${id}"`), id);
});
