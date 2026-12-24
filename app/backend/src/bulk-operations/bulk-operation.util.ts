import { createHash } from 'crypto';

/** Hard cap on rows accepted in a single bulk batch. */
export const MAX_BULK_ROWS = 5000;

/** Fields that end up in spreadsheets and must be neutralised against CSV formula injection. */
const FORMULA_SENSITIVE_FIELDS = new Set(['memo', 'label']);
const FORMULA_PREFIX = /^[=+\-@]/;

/**
 * Prefixes a leading formula trigger (`=`, `+`, `-`, `@`) with a single quote so
 * spreadsheet applications treat the cell as text.
 */
export function sanitizeCsvCell(value: string): string {
  return FORMULA_PREFIX.test(value) ? `'${value}` : value;
}

/** Applies CSV sanitisation to memo/label string fields of a row (recursively). */
export function sanitizeRow<T>(value: T): T {
  if (Array.isArray(value)) return value.map((entry) => sanitizeRow(entry)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = FORMULA_SENSITIVE_FIELDS.has(key) && typeof entry === 'string'
        ? sanitizeCsvCell(entry)
        : sanitizeRow(entry);
    }
    return out as T;
  }
  return value;
}

/** Deterministic JSON serialisation with sorted object keys. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.keys(value as Record<string, unknown>).sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * SHA256(batchId || rowIndex || normalizedRowPayload). Stable across retries, so a
 * row that already produced a link maps to the same key and is never re-processed.
 */
export function rowIdempotencyKey(batchId: string, rowIndex: number, row: unknown): string {
  return createHash('sha256')
    .update(`${batchId}||${rowIndex}||${canonicalJson(row)}`)
    .digest('hex');
}

/** Stable, machine-readable error code for a failed row. */
export function errorCodeOf(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{2,63}$/.test(code)) return code;
  return 'BULK_ROW_FAILED';
}
