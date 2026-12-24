import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { contrastRatio, validateContrast } from "./check-contrast.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tokens = JSON.parse(readFileSync(resolve(__dirname, "../tokens.json"), "utf8"));

describe("@quickex/design-tokens WCAG AA contrast", () => {
  it("computes expected contrast ratio for black on white", () => {
    assert.equal(Number(contrastRatio("#000000", "#FFFFFF").toFixed(2)), 21);
  });

  it("passes all light and dark token pairs", () => {
    const report = validateContrast(tokens);
    assert.equal(report.ok, true, JSON.stringify(report.failures, null, 2));
    assert.ok(report.total >= 40);
  });
});
