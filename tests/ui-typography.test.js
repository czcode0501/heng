import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("dashboard typography exposes a readable 13/14/16px scale", () => {
  assert.match(styles, /--font-size-xs:\s*0\.8125rem/);
  assert.match(styles, /--font-size-sm:\s*0\.875rem/);
  assert.match(styles, /--font-size-base:\s*1rem/);
});
