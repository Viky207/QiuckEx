/**
 * Strict pre-validation layer for external payment links. Complements
 * `parsePaymentLink` (username/expiry/replay) with Stellar-specific checks:
 * scheme/host allowlist, <=7 decimal amounts, MEMO_TEXT <=28 bytes,
 * canonical asset code + issuer, network match, mixed-script usernames,
 * and unknown-parameter stripping.
 *
 * A guarded result ALWAYS carries `requiresReview: true`: callers must show a
 * Payment Review step (destination, full issuer, verified badge) before any
 * wallet signing handoff. Deep links never auto-sign.
 */
import { parsePaymentLink, type PaymentLinkData } from './parse-payment-link';

export type GuardErrorCode =
  | 'BAD_SCHEME'
  | 'BAD_HOST'
  | 'BAD_AMOUNT'
  | 'MEMO_TOO_LONG_BYTES'
  | 'BAD_ASSET'
  | 'MISSING_ISSUER'
  | 'BAD_ISSUER'
  | 'WRONG_NETWORK'
  | 'MIXED_SCRIPT'
  | 'PARSE_FAILED';

export const ALLOWED_HOSTS = ['quickex.to', 'www.quickex.to', 'quickex.app', 'www.quickex.app'];
export const ALLOWED_PARAMS = ['amount', 'asset', 'issuer', 'memo', 'network', 'privacy', 'expires', 'nonce'];
const NATIVE_ASSETS = ['XLM'];

export type GuardResult =
  | {
      valid: true;
      requiresReview: true;
      verified: boolean;
      data: PaymentLinkData & { issuer?: string };
      /** Sanitised, canonical URL with only allowlisted params. */
      sanitizedUrl: string;
    }
  | { valid: false; code: GuardErrorCode; error: string };

const fail = (code: GuardErrorCode, error: string): GuardResult => ({ valid: false, code, error });

/** Rejects usernames mixing Latin with other scripts or containing non-ASCII. */
export function hasMixedScript(value: string): boolean {
  if (/[^\u0000-\u007F]/.test(value)) return true;
  return false;
}

export function decimalPlaces(raw: string): number {
  const [, frac = ''] = raw.split('.');
  return frac.length;
}

export function utf8ByteLength(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

export function isValidIssuer(issuer: string): boolean {
  return /^G[A-Z2-7]{55}$/.test(issuer);
}

export function guardPaymentLink(raw: string, expectedNetwork: 'testnet' | 'mainnet' = 'mainnet'): GuardResult {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return fail('PARSE_FAILED', 'Not a valid link');
  }

  const scheme = url.protocol;
  if (scheme === 'https:') {
    if (!ALLOWED_HOSTS.includes(url.hostname)) return fail('BAD_HOST', `Host not allowed: ${url.hostname}`);
  } else if (scheme !== 'quickex:' && scheme !== 'web+stellar:') {
    return fail('BAD_SCHEME', `Scheme not allowed: ${scheme}`);
  }

  const rawAmount = url.searchParams.get('amount') ?? '';
  if (!/^\d+(\.\d+)?$/.test(rawAmount) || decimalPlaces(rawAmount) > 7) {
    return fail('BAD_AMOUNT', 'Amount must be numeric with at most 7 decimal places');
  }

  const memo = url.searchParams.get('memo');
  if (memo && utf8ByteLength(memo) > 28) return fail('MEMO_TOO_LONG_BYTES', 'Memo exceeds 28 bytes');

  const network = (url.searchParams.get('network') ?? expectedNetwork).toLowerCase();
  if (network !== expectedNetwork) return fail('WRONG_NETWORK', `Link is for ${network}, app is on ${expectedNetwork}`);

  const asset = url.searchParams.get('asset') ?? 'XLM';
  const issuer = url.searchParams.get('issuer') ?? undefined;
  if (!/^[A-Za-z0-9]{1,12}$/.test(asset)) return fail('BAD_ASSET', 'Invalid asset code');
  if (!NATIVE_ASSETS.includes(asset.toUpperCase())) {
    if (!issuer) return fail('MISSING_ISSUER', 'Non-native asset requires an issuer');
    if (!isValidIssuer(issuer)) return fail('BAD_ISSUER', 'Issuer is not a valid Stellar account');
  }

  const first = scheme === 'quickex:' ? url.hostname || url.pathname.replace(/^\/+/, '').split('/')[0] : url.pathname.split('/').filter(Boolean).pop() ?? '';
  let username = first;
  try {
    username = decodeURIComponent(first);
  } catch {
    /* keep raw */
  }
  if (hasMixedScript(username)) return fail('MIXED_SCRIPT', 'Username contains non-ASCII or confusable characters');

  // Strip unexpected params before handing to the core parser.
  const clean = new URL(url.toString());
  for (const key of Array.from(clean.searchParams.keys())) {
    if (!ALLOWED_PARAMS.includes(key)) clean.searchParams.delete(key);
  }

  if (scheme === 'web+stellar:') {
    return fail('BAD_SCHEME', 'web+stellar links must be resolved to a QuickEx username first');
  }
  const parsed = parsePaymentLink(clean.toString());
  if (!parsed.valid) return fail('PARSE_FAILED', parsed.error);

  return {
    valid: true,
    requiresReview: true,
    verified: false,
    data: { ...parsed.data, ...(issuer ? { issuer } : {}) },
    sanitizedUrl: clean.toString(),
  };
}
