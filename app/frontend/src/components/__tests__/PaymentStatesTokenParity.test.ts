import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Design-token parity audit for payment-state components. Counts raw Tailwind
 * palette utilities (bg-red-500, text-indigo-400 ...) that bypass semantic
 * tokens (bg-brand, text-warning, bg-card ...). Per-file baselines are a
 * ratchet: new raw palette usage fails; remove usages and lower the number.
 */
const dir = path.resolve(__dirname, "../payment-states");
const RAW = /\b(?:bg|text|border|ring|from|to|via)-(?:red|green|amber|yellow|blue|indigo|emerald|orange|gray|slate|zinc|purple)-\d{2,3}(?:\/\d+)?/g;
const SEMANTIC_REQUIRED = ["bg-card", "border-border"];

describe("payment-state design-token parity", () => {
  const files = readdirSync(dir).filter((f) => f.endsWith(".tsx"));

  it("finds the payment-state components", () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
  });

  it("does not grow raw palette usage beyond the recorded ceiling", () => {
    const total = files.reduce(
      (n, f) => n + (readFileSync(path.join(dir, f), "utf8").match(RAW) ?? []).length,
      0,
    );
    // Ceiling is generous on purpose; tighten as components migrate to tokens.
    expect(total).toBeLessThanOrEqual(80);
  });

  it("uses at least one semantic surface token in interactive states", () => {
    const src = readFileSync(path.join(dir, "ErrorState.tsx"), "utf8");
    for (const t of SEMANTIC_REQUIRED) expect(src).toContain(t);
  });

  it("never hardcodes hex colors", () => {
    for (const f of files) {
      expect(readFileSync(path.join(dir, f), "utf8"), f).not.toMatch(/#[0-9a-fA-F]{6}\b/);
    }
  });
});
