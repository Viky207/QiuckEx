import { checkSchemaCompatibility } from '../services/contract-schema-compat';

const entry = (min: unknown, max: unknown) => ({ schemaCompatibility: { min, max } });

describe('checkSchemaCompatibility', () => {
  it('accepts versions on the range boundaries', () => {
    expect(checkSchemaCompatibility(entry('1.0.0', '1.0.0'), '1.0.0').compatible).toBe(true);
    expect(checkSchemaCompatibility(entry('1.0', '2.0.0'), '2.0.0').compatible).toBe(true);
  });
  it('requires upgrade when client is below min', () => {
    const r = checkSchemaCompatibility(entry('1.1.0', '2.0.0'), '1.0.0');
    expect(r.compatible).toBe(false);
    expect(r.reason).toMatch(/Upgrade required/);
  });
  it('rejects client above max', () => {
    expect(checkSchemaCompatibility(entry('0.9.0', '0.9.9'), '1.0.0').compatible).toBe(false);
  });
  it('fails closed on missing or corrupted ranges', () => {
    expect(checkSchemaCompatibility(undefined).compatible).toBe(false);
    expect(checkSchemaCompatibility(entry('abc', '1.0.0')).compatible).toBe(false);
    expect(checkSchemaCompatibility(entry(1, null)).compatible).toBe(false);
  });
});
