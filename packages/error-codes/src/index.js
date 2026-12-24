/**
 * Canonical stable public API error-code registry for QuickEx (#806).
 *
 * Every entry here MUST have a corresponding remediation section in
 * `docs/TROUBLESHOOTING.md` (enforced by `scripts/governance/check.mjs`).
 */

/** @type {const} */
const RAW_REGISTRY = {
  INVALID_REQUEST: {
    code: "INVALID_REQUEST",
    httpStatus: 400,
    retryable: false,
    surface: "api",
    docAnchor: "#invalid_request",
  },
  UNAUTHENTICATED: {
    code: "UNAUTHENTICATED",
    httpStatus: 401,
    retryable: false,
    surface: "auth",
    docAnchor: "#unauthenticated",
  },
  FORBIDDEN: {
    code: "FORBIDDEN",
    httpStatus: 403,
    retryable: false,
    surface: "auth",
    docAnchor: "#forbidden",
  },
  RESOURCE_NOT_FOUND: {
    code: "RESOURCE_NOT_FOUND",
    httpStatus: 404,
    retryable: false,
    surface: "api",
    docAnchor: "#resource_not_found",
  },
  CONFLICT: {
    code: "CONFLICT",
    httpStatus: 409,
    retryable: false,
    surface: "api",
    docAnchor: "#conflict",
  },
  RATE_LIMITED: {
    code: "RATE_LIMITED",
    httpStatus: 429,
    retryable: true,
    surface: "api",
    docAnchor: "#rate_limited",
  },
  INTERNAL_ERROR: {
    code: "INTERNAL_ERROR",
    httpStatus: 500,
    retryable: true,
    surface: "api",
    docAnchor: "#internal_error",
  },
  SERVICE_UNAVAILABLE: {
    code: "SERVICE_UNAVAILABLE",
    httpStatus: 503,
    retryable: true,
    surface: "api",
    docAnchor: "#service_unavailable",
  },
  WALLET_PROOF_REQUIRED: {
    code: "WALLET_PROOF_REQUIRED",
    httpStatus: 401,
    retryable: false,
    surface: "wallet-auth",
    docAnchor: "#wallet_proof_required",
  },
  INVALID_WALLET_PROOF: {
    code: "INVALID_WALLET_PROOF",
    httpStatus: 401,
    retryable: false,
    surface: "wallet-auth",
    docAnchor: "#invalid_wallet_proof",
  },
  WALLET_MISMATCH: {
    code: "WALLET_MISMATCH",
    httpStatus: 403,
    retryable: false,
    surface: "wallet-auth",
    docAnchor: "#wallet_mismatch",
  },
  ROTATION_NOT_AUTHORIZED: {
    code: "ROTATION_NOT_AUTHORIZED",
    httpStatus: 403,
    retryable: false,
    surface: "username-rotation",
    docAnchor: "#rotation_not_authorized",
  },
  ROTATION_KEY_IN_USE: {
    code: "ROTATION_KEY_IN_USE",
    httpStatus: 409,
    retryable: false,
    surface: "username-rotation",
    docAnchor: "#rotation_key_in_use",
  },
  ROTATION_ALREADY_PENDING: {
    code: "ROTATION_ALREADY_PENDING",
    httpStatus: 409,
    retryable: false,
    surface: "username-rotation",
    docAnchor: "#rotation_already_pending",
  },
  ROTATION_ALREADY_ACTIVE: {
    code: "ROTATION_ALREADY_ACTIVE",
    httpStatus: 409,
    retryable: false,
    surface: "username-rotation",
    docAnchor: "#rotation_already_active",
  },
  ROTATION_REVOKED: {
    code: "ROTATION_REVOKED",
    httpStatus: 409,
    retryable: false,
    surface: "username-rotation",
    docAnchor: "#rotation_revoked",
  },
  DUPLICATE_TRANSACTION: {
    code: "DUPLICATE_TRANSACTION",
    httpStatus: 409,
    retryable: false,
    surface: "payments",
    docAnchor: "#duplicate_transaction",
  },
};

for (const entry of Object.values(RAW_REGISTRY)) {
  Object.freeze(entry);
}

export const ERROR_CODE_REGISTRY = Object.freeze(RAW_REGISTRY);

export const ERROR_CODES = Object.freeze(
  Object.fromEntries(Object.keys(RAW_REGISTRY).map((key) => [key, key]))
);

export function isKnownErrorCode(code) {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(ERROR_CODE_REGISTRY, code);
}

export function getErrorCodeMeta(code) {
  return isKnownErrorCode(code) ? ERROR_CODE_REGISTRY[code] : undefined;
}

export function getTroubleshootingUrl(code, baseUrl = "/docs/TROUBLESHOOTING.md") {
  const meta = getErrorCodeMeta(code);
  return meta ? `${baseUrl}${meta.docAnchor}` : `${baseUrl}#unknown-or-new-codes`;
}
