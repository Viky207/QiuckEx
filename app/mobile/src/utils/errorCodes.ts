import {
  ERROR_CODES,
  ERROR_CODE_REGISTRY,
  getErrorCodeMeta,
  getTroubleshootingUrl,
  isKnownErrorCode,
  type ErrorCodeMetadata,
  type StableErrorCode,
} from "@quickex/error-codes";

export {
  ERROR_CODES,
  ERROR_CODE_REGISTRY,
  getErrorCodeMeta,
  getTroubleshootingUrl,
  isKnownErrorCode,
  type ErrorCodeMetadata,
  type StableErrorCode,
};

export function isRetryableErrorCode(code: string | undefined): boolean {
  if (!code) return false;
  return getErrorCodeMeta(code)?.retryable ?? false;
}
