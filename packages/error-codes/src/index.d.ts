export type ErrorSurface =
  | "api"
  | "auth"
  | "wallet-auth"
  | "username-rotation"
  | "payments";

export type StableErrorCode =
  | "INVALID_REQUEST"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "RESOURCE_NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR"
  | "SERVICE_UNAVAILABLE"
  | "WALLET_PROOF_REQUIRED"
  | "INVALID_WALLET_PROOF"
  | "WALLET_MISMATCH"
  | "ROTATION_NOT_AUTHORIZED"
  | "ROTATION_KEY_IN_USE"
  | "ROTATION_ALREADY_PENDING"
  | "ROTATION_ALREADY_ACTIVE"
  | "ROTATION_REVOKED"
  | "DUPLICATE_TRANSACTION";

export interface ErrorCodeMetadata {
  readonly code: StableErrorCode;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly surface: ErrorSurface;
  readonly docAnchor: string;
}

export declare const ERROR_CODE_REGISTRY: Readonly<Record<StableErrorCode, ErrorCodeMetadata>>;

export declare const ERROR_CODES: Readonly<{ [K in StableErrorCode]: K }>;

export declare function isKnownErrorCode(code: unknown): code is StableErrorCode;

export declare function getErrorCodeMeta(code: string): ErrorCodeMetadata | undefined;

export declare function getTroubleshootingUrl(code: string, baseUrl?: string): string;
