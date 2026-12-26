import { loadSessionTelemetry, parseRemoteHistory, parseRemoteSessions, revokeRemoteSession } from '../services/session-telemetry';

const mockSession = jest.fn();
jest.mock('../services/wallet-session', () => ({
  getWalletSession: () => mockSession(),
  clearWalletSession: jest.fn(),
}));

const live = { publicKey: 'GABC', lastConfirmedAt: '2025-01-01T00:00:00.000Z' };
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as any;

describe('session telemetry', () => {
  beforeEach(() => mockSession.mockResolvedValue(live));

  it('shows real current session plus remote sessions', async () => {
    const f = jest.fn()
      .mockResolvedValueOnce(ok({ sessions: [{ id: 's2', device: 'Pixel' }] }))
      .mockResolvedValueOnce(ok({ history: [{ id: 'h1', timestamp: '2025-01-01T00:00:00Z', status: 'failed' }] }));
    const t = await loadSessionTelemetry(f as any);
    expect(t.remote).toBe('ok');
    expect(t.current?.isCurrent).toBe(true);
    expect(t.others[0].device).toBe('Pixel');
    expect(t.history[0].status).toBe('failed');
  });

  it('degrades to explicit unavailable state offline, with no fabricated records', async () => {
    const t = await loadSessionTelemetry(jest.fn().mockRejectedValue(new Error('net')) as any);
    expect(t.remote).toBe('unavailable');
    expect(t.others).toEqual([]);
    expect(t.history).toEqual([]);
    expect(t.current).not.toBeNull();
  });

  it('treats 404 from missing backend route as unavailable', async () => {
    const f = jest.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
    expect((await loadSessionTelemetry(f as any)).remote).toBe('unavailable');
  });

  it('revocation throws on server failure instead of reporting success', async () => {
    const f = jest.fn().mockResolvedValue({ ok: false, status: 500 });
    await expect(revokeRemoteSession('s2', f as any)).rejects.toThrow('500');
  });

  it('drops malformed remote records', () => {
    expect(parseRemoteSessions({ sessions: [{ device: 'x' }, null] })).toEqual([]);
    expect(parseRemoteHistory([{ id: 'a' }])).toEqual([]);
  });
});
