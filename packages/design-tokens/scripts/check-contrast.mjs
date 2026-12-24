#!/usr/bin/env node
/**
 * Automated WCAG 2.1 AA contrast-ratio validator for @quickex/design-tokens.
 *
 * Asserts:
 *   - >= 4.5:1 for normal text foreground/background pairs
 *   - >= 3.0:1 for large text / UI component (border, icon) pairs
 * across both light and dark modes.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tokensPath = resolve(__dirname, "../tokens.json");

export function hexToRgb(hex) {
  const normalized = hex.replace(/^#/, "").trim();
  if (normalized.length === 3) {
    return [
      parseInt(normalized[0] + normalized[0], 16),
      parseInt(normalized[1] + normalized[1], 16),
      parseInt(normalized[2] + normalized[2], 16),
    ];
  }
  if (normalized.length !== 6) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return [
    parseInt(normalized.slice(0, 2), 16),
    parseInt(normalized.slice(2, 4), 16),
    parseInt(normalized.slice(4, 6), 16),
  ];
}

export function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function collectTokenPairs(tokens) {
  const pairs = [];

  for (const mode of ["light", "dark"]) {
    const theme = tokens.themes[mode];
    pairs.push(
      { name: `themes.${mode}.textPrimary/background`, fg: theme.textPrimary, bg: theme.background, minRatio: 4.5 },
      { name: `themes.${mode}.textSecondary/background`, fg: theme.textSecondary, bg: theme.background, minRatio: 4.5 },
      { name: `themes.${mode}.textPrimary/surface`, fg: theme.textPrimary, bg: theme.surface, minRatio: 4.5 },
      { name: `themes.${mode}.link/background`, fg: theme.link, bg: theme.background, minRatio: 4.5 },
      { name: `themes.${mode}.error/background`, fg: theme.error, bg: theme.background, minRatio: 4.5 },
      { name: `themes.${mode}.success/background`, fg: theme.success, bg: theme.background, minRatio: 4.5 },
    );

    for (const [status, modes] of Object.entries(tokens.semantic.paymentStatus)) {
      const pair = modes[mode];
      pairs.push(
        { name: `paymentStatus.${status}.${mode}.foreground/background`, fg: pair.foreground, bg: pair.background, minRatio: 4.5 },
        { name: `paymentStatus.${status}.${mode}.border/background`, fg: pair.border, bg: pair.background, minRatio: 3.0 },
        { name: `paymentStatus.${status}.${mode}.icon/background`, fg: pair.icon, bg: pair.background, minRatio: 3.0 },
      );
    }

    for (const [network, modes] of Object.entries(tokens.semantic.network)) {
      const pair = modes[mode];
      pairs.push(
        { name: `network.${network}.${mode}.foreground/background`, fg: pair.foreground, bg: pair.background, minRatio: 4.5 },
        { name: `network.${network}.${mode}.border/background`, fg: pair.border, bg: pair.background, minRatio: 3.0 },
      );
    }
  }

  return pairs;
}

export function validateContrast(tokens) {
  const pairs = collectTokenPairs(tokens);
  const failures = [];
  const results = [];

  for (const pair of pairs) {
    const ratio = contrastRatio(pair.fg, pair.bg);
    const pass = ratio >= pair.minRatio;
    const entry = { ...pair, ratio: Number(ratio.toFixed(2)), pass };
    results.push(entry);
    if (!pass) {
      failures.push(entry);
    }
  }

  return { ok: failures.length === 0, total: results.length, failures, results };
}

const isEntryPoint =
  process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "");

if (isEntryPoint) {
  const tokens = JSON.parse(readFileSync(tokensPath, "utf8"));
  const report = validateContrast(tokens);
  if (!report.ok) {
    console.error(`WCAG AA contrast check FAILED (${report.failures.length}/${report.total} pairs):`);
    for (const f of report.failures) {
      console.error(`  ✗ ${f.name}: ${f.fg} on ${f.bg} = ${f.ratio}:1 (required >= ${f.minRatio}:1)`);
    }
    process.exitCode = 1;
  } else {
    console.log(`WCAG AA contrast check PASSED (${report.total}/${report.total} pairs).`);
  }
}
