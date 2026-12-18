const store: Record<string, string> = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (k: string) => store[k] ?? null,
  setItem: async (k: string, v: string) => { store[k] = v; },
  getAllKeys: async () => Object.keys(store),
  multiRemove: async (ks: string[]) => { ks.forEach((k) => delete store[k]); },
}));
const fetchMock = jest.fn();
const readMock = jest.fn();
jest.mock('../services/in-app-notifications', () => ({
  fetchInAppNotifications: (...a: unknown[]) => fetchMock(...a),
  markInAppNotificationRead: (...a: unknown[]) => readMock(...a),
}));
import { loadInbox, markReadAndSync, purgeInboxCaches, readInboxCache } from '../services/notification-inbox-store';

const n = (id: string, read = false) => ({ id, publicKey: 'GA', eventType: 'x', eventId: id, title: 't', body: 'b', read, createdAt: '2024-01-01' });

beforeEach(() => { Object.keys(store).forEach((k) => delete store[k]); jest.clearAllMocks(); });

describe('notification inbox store', () => {
  it('caches network results and serves them offline', async () => {
    fetchMock.mockResolvedValueOnce({ data: [n('1')], pagination: { has_more: false } });
    expect((await loadInbox('GA')).source).toBe('network');
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const offline = await loadInbox('GA');
    expect(offline.source).toBe('cache');
    expect(offline.items).toHaveLength(1);
  });
  it('returns an honest empty state offline with no cache', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await loadInbox('GA')).toMatchObject({ source: 'empty', items: [] });
  });
  it('marks read optimistically and reports backend failure', async () => {
    fetchMock.mockResolvedValueOnce({ data: [n('1')], pagination: { has_more: false } });
    await loadInbox('GA');
    readMock.mockRejectedValueOnce(new Error('500'));
    expect(await markReadAndSync('GA', '1')).toBe(false);
    expect((await readInboxCache('GA'))[0].read).toBe(true);
  });
  it('purges other accounts on switch', async () => {
    store['quickex:inbox:GA'] = '[]';
    store['quickex:inbox:GB'] = '[]';
    await purgeInboxCaches('GB');
    expect(Object.keys(store)).toEqual(['quickex:inbox:GB']);
  });
});
