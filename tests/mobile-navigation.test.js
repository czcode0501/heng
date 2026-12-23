import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("mobile navigation keeps both page names readable", () => {
  const mobileRules = styles.slice(styles.lastIndexOf("@media (max-width: 760px)"));
  assert.match(mobileRules, /\.sidebar \.nav-link\s*\{[^}]*width:\s*auto/s);
  assert.doesNotMatch(styles, /\.nav-link\s*\{\s*font-size:\s*0[;\s}]/);
});
