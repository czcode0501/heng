import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("dictionary covers required terminology and preserves risk qualifiers", () => {
  const dictionary = read("docs/beginner-language-dictionary.md");
  for (const term of ["VRVP", "VWAP", "RSI", "MACD", "OHLCV", "POC", "Regime", "Impulse", "风险暴露", "回撤", "流动性", "资金背离", "证据闸门", "Client ID"]) {
    assert.match(dictionary, new RegExp(term));
  }
  for (const qualifier of ["估算", "最多", "可能", "等待", "不构成单独依据"]) {
    assert.match(dictionary, new RegExp(qualifier));
  }
});
