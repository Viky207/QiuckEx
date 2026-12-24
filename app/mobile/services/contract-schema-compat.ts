/** Highest contract schema version this mobile client understands. */
export const SUPPORTED_SCHEMA_VERSION = '1.0.0';

function parse(v: unknown): number[] | null {
  if (typeof v !== 'string' || !/^\d+(\.\d+){0,2}$/.test(v)) return null;
  const p = v.split('.').map(Number);
  while (p.length < 3) p.push(0);
  return p;
}

function cmp(a: number[], b: number[]): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/**
 * Fails closed: malformed or missing ranges, or a client version outside
 * [min, max], are reported as incompatible.
 */
export function checkSchemaCompatibility(
  entry: { schemaCompatibility?: { min?: unknown; max?: unknown } } | undefined,
  clientVersion: string = SUPPORTED_SCHEMA_VERSION,
): { compatible: boolean; reason?: string } {
  const min = parse(entry?.schemaCompatibility?.min);
  const max = parse(entry?.schemaCompatibility?.max);
  const client = parse(clientVersion);
  if (!min || !max || !client) {
    return { compatible: false, reason: 'Contract schema compatibility data is missing or malformed' };
  }
  if (cmp(client, min) < 0 || cmp(client, max) > 0) {
    return { compatible: false, reason: 'Upgrade required: this app version does not support the current contract schema' };
  }
  return { compatible: true };
}
