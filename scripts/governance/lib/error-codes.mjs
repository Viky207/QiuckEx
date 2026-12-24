/**
 * Governance check for @quickex/error-codes <-> docs/TROUBLESHOOTING.md parity (#806).
 *
 * Ensures:
 *   1. Every code in ERROR_CODE_REGISTRY has a matching `### \`<CODE>\`` section in docs/TROUBLESHOOTING.md.
 *   2. Every `### \`<CODE>\`` section in docs/TROUBLESHOOTING.md is registered in ERROR_CODE_REGISTRY.
 *   3. Every entry's `docAnchor` matches `#${code.toLowerCase()}`.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ERROR_CODE_REGISTRY } from "../../../packages/error-codes/src/index.js";

const TROUBLESHOOTING_PATH = "docs/TROUBLESHOOTING.md";

export function extractDocumentedErrorCodes(markdown) {
  const codes = new Set();
  const regex = /^###\s+`([A-Z][A-Z0-9_]+)`\s*$/gm;
  let match;
  while ((match = regex.exec(markdown)) !== null) {
    codes.add(match[1]);
  }
  return codes;
}

export function checkErrorCodesParity(root) {
  const errors = [];
  const warnings = [];
  const docFile = resolve(root, TROUBLESHOOTING_PATH);

  if (!existsSync(docFile)) {
    errors.push(`${TROUBLESHOOTING_PATH}: troubleshooting guide is missing`);
    return { errors, warnings };
  }

  const docContent = readFileSync(docFile, "utf8");
  const documentedCodes = extractDocumentedErrorCodes(docContent);
  const registeredCodes = new Set(Object.keys(ERROR_CODE_REGISTRY));

  for (const [code, meta] of Object.entries(ERROR_CODE_REGISTRY)) {
    if (!documentedCodes.has(code)) {
      errors.push(
        `packages/error-codes: code "${code}" is missing a "### \`${code}\`" section in ${TROUBLESHOOTING_PATH}`,
      );
    }
    const expectedAnchor = `#${code.toLowerCase()}`;
    if (meta.docAnchor !== expectedAnchor) {
      errors.push(
        `packages/error-codes: code "${code}" has docAnchor "${meta.docAnchor}" (expected "${expectedAnchor}")`,
      );
    }
  }

  for (const docCode of documentedCodes) {
    if (!registeredCodes.has(docCode)) {
      errors.push(
        `${TROUBLESHOOTING_PATH}: documented code "${docCode}" is not registered in packages/error-codes`,
      );
    }
  }

  return { errors, warnings };
}
