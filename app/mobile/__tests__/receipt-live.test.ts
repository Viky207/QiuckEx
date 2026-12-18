const store: Record<string, string> = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (k: string) => store[k] ?? null,
  setItem: async (k: string, v: string) => { store[k] = v; },
}));
import { fetchReceipt, buildReceiptShareLink } from '../services/receipt-live';

const rec = (status: string) => ({ id: 'r1', amount: '5', asset: 'XLM', status });
const g = global as any;

beforeEach(() => { Object.keys(store).forEach((k) => delete store[k]); });

describe('receipt-live', () => {
  it('fetches a live receipt and caches confirmed ones', async () => {
    g.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => rec('success') });
    expect((await fetchReceipt('r1')).kind).toBe('live');
    expect(store['quickex:receipt:r1']).toBeDefined();
  });
  it('does not cache pending receipts', async () => {
    g.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => rec('pending') });
    await fetchReceipt('r1');
    expect(store['quickex:receipt:r1']).toBeUndefined();
  });
  it('serves a cached confirmed receipt offline', async () => {
    store['quickex:receipt:r1'] = JSON.stringify(rec('success'));
    g.fetch = jest.fn().mockRejectedValue(new Error('offline'));
    expect((await fetchReceipt('r1')).kind).toBe('cached');
  });
  it('returns not_found on 404 without cache fallback', async () => {
    g.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404 });
    expect(await fetchReceipt('missing')).toEqual({ kind: 'not_found' });
  });
  it('errors on malformed payloads with no cache', async () => {
    g.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ nope: 1 }) });
    expect((await fetchReceipt('x')).kind).toBe('error');
  });
  it('builds an encoded share link', () => {
    expect(buildReceiptShareLink('a b')).toContain('/receipt/a%20b');
  });
});
