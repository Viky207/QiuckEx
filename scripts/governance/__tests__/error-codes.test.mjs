import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { REPO_ROOT } from "../lib/shared.mjs";
import { checkErrorCodesParity, extractDocumentedErrorCodes } from "../lib/error-codes.mjs";

describe("error-codes governance check", () => {
  it("extracts documented error code headings from markdown", () => {
    const codes = extractDocumentedErrorCodes("### `INVALID_REQUEST`\n\n### `WALLET_MISMATCH`\n");
    assert.deepEqual([...codes], ["INVALID_REQUEST", "WALLET_MISMATCH"]);
  });

  it("passes parity check between @quickex/error-codes and docs/TROUBLESHOOTING.md", () => {
    const result = checkErrorCodesParity(REPO_ROOT);
    assert.deepEqual(result.errors, []);
  });
});
