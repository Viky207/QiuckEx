/**
 * Crash-report redaction. Removes Stellar secret keys, JWTs, bearer tokens,
 * API keys and full public keys from any string/structure before it is
 * written to disk or uploaded. Runs on-device.
 */
import { scrubPii } from './piiScrubber';

const SECRET_KEY = /\bS[A-Z2-7]{55}\b/g;
const PUBLIC_KEY = /\bG[A-Z2-7]{55}\b/g;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*\b/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KEY_VALUE = /\b(api[_-]?key|apikey|token|secret|password|authorization|seed|mnemonic)(["']?\s*[:=]\s*["']?)([^\s"',;&]{4,})/gi;
const SENSITIVE_KEY_NAME = /(secret|token|password|api[_-]?key|authorization|seed|mnemonic|private)/i;

export function redactCrashText(text: string): string {
  if (!text) return text;
  let out = text.replace(SECRET_KEY, '[REDACTED_SECRET_KEY]');
  out = out.replace(JWT, '[REDACTED_JWT]');
  out = out.replace(BEARER, 'Bearer [REDACTED_TOKEN]');
  out = out.replace(KEY_VALUE, (_m, k: string, sep: string) => `${k}${sep}[REDACTED]`);
  out = out.replace(PUBLIC_KEY, (m) => `${m.slice(0, 4)}…${m.slice(-4)}`);
  return scrubPii(out);
}

export function redactCrashValue<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return redactCrashText(value) as unknown as T;
  if (depth > 6) return '[TRUNCATED]' as unknown as T;
  if (Array.isArray(value)) {
    return value.map((v) => redactCrashValue(v, depth + 1)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_NAME.test(k) ? '[REDACTED]' : redactCrashValue(v, depth + 1);
    }
    return out as T;
  }
  return value;
}
