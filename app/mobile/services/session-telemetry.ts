import { Platform } from 'react-native';
import { clearWalletSession, getWalletSession } from './wallet-session';
import { getApiBaseUrl } from '../src/config/mobile-api-base-url';

export interface SessionRecord {
  id: string;
  device: string;
  location: string;
  /** ISO timestamp, or null when unknown */
  lastActive: string | null;
  isCurrent: boolean;
}

export interface LoginRecord {
  id: string;
  timestamp: string;
  device: string;
  location: string;
  status: 'success' | 'failed';
}

export type RemoteStatus = 'ok' | 'unavailable';

export interface SessionTelemetry {
  /** Always derived from real local wallet-session state; null when not connected. */
  current: SessionRecord | null;
  /** Other sessions reported by the backend; empty when remote is unavailable. */
  others: SessionRecord[];
  history: LoginRecord[];
  remote: RemoteStatus;
  remoteReason?: string;
}

const TIMEOUT_MS = 6000;

async function authedFetch(path: string, init: RequestInit = {}, impl: typeof fetch = fetch) {
  const session = await getWalletSession();
  if (!session?.publicKey) throw new Error('no-session');
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS) : null;
  try {
    return await impl(`${getApiBaseUrl()}${path}`, {
      ...init,
      signal: controller?.signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${session.publicKey}`,
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const str = (v: unknown, d: string) => (typeof v === 'string' && v ? v : d);

export function parseRemoteSessions(raw: unknown): SessionRecord[] {
  const list = Array.isArray((raw as any)?.sessions) ? (raw as any).sessions : Array.isArray(raw) ? raw : [];
  return list
    .filter((s: any) => s && typeof s.id === 'string')
    .map((s: any) => ({
      id: s.id,
      device: str(s.device, 'Unknown device'),
      location: str(s.location, 'Unknown location'),
      lastActive: typeof s.lastActive === 'string' ? s.lastActive : null,
      isCurrent: false,
    }));
}

export function parseRemoteHistory(raw: unknown): LoginRecord[] {
  const list = Array.isArray((raw as any)?.history) ? (raw as any).history : Array.isArray(raw) ? raw : [];
  return list
    .filter((h: any) => h && typeof h.id === 'string' && typeof h.timestamp === 'string')
    .map((h: any) => ({
      id: h.id,
      timestamp: h.timestamp,
      device: str(h.device, 'Unknown device'),
      location: str(h.location, 'Unknown location'),
      status: h.status === 'failed' ? 'failed' : 'success',
    }));
}

export async function loadSessionTelemetry(impl: typeof fetch = fetch): Promise<SessionTelemetry> {
  const session = await getWalletSession();
  const current: SessionRecord | null = session
    ? {
        id: 'current-device',
        device: `This device (${Platform.OS})`,
        location: 'Local',
        lastActive: session.lastConfirmedAt ?? null,
        isCurrent: true,
      }
    : null;

  if (!session) {
    return { current, others: [], history: [], remote: 'unavailable', remoteReason: 'No wallet connected.' };
  }
  try {
    const [s, h] = await Promise.all([
      authedFetch('/session/devices', {}, impl),
      authedFetch('/session/history', {}, impl),
    ]);
    if (!s.ok || !h.ok) {
      return { current, others: [], history: [], remote: 'unavailable', remoteReason: `Server returned ${!s.ok ? s.status : h.status}.` };
    }
    return {
      current,
      others: parseRemoteSessions(await s.json()),
      history: parseRemoteHistory(await h.json()),
      remote: 'ok',
    };
  } catch {
    return { current, others: [], history: [], remote: 'unavailable', remoteReason: 'You appear to be offline or the server is unreachable.' };
  }
}

/** Revokes a remote session via the API. Throws on failure so the UI never reports a false success. */
export async function revokeRemoteSession(id: string, impl: typeof fetch = fetch): Promise<void> {
  const res = await authedFetch(`/session/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }, impl);
  if (!res.ok) throw new Error(`Revoke failed (${res.status})`);
}

export async function revokeOtherSessions(impl: typeof fetch = fetch): Promise<void> {
  const res = await authedFetch('/session/revoke-others', { method: 'POST' }, impl);
  if (!res.ok) throw new Error(`Sign-out failed (${res.status})`);
}

/** Signs this device out: wipes the local wallet session. */
export async function signOutThisDevice(): Promise<void> {
  await clearWalletSession();
}
