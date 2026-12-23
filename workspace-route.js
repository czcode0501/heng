/** 只有两个页面；旧书签（宏观、资金流、组合对比等）一律回到首页。 */
export function resolveWorkspaceRoute(hash = "") {
  return hash.replace(/^#/, "").replace(/\/$/, "") === "data-sources" ? "data-sources" : "overview";
}
