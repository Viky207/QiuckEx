/**
 * Offline cache + sync helpers for the in-app notification inbox.
 * Only genuinely fetched notifications are persisted, namespaced per wallet
 * public key. Switching accounts purges every other namespace.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  fetchInAppNotifications,
  markInAppNotificationRead,
  type InAppNotificationDto,
} from './in-app-notifications';

const PREFIX = 'quickex:inbox:';

export interface InboxView {
  items: InAppNotificationDto[];
  source: 'network' | 'cache' | 'empty';
  hasMore: boolean;
  page: number;
}

export async function readInboxCache(publicKey: string): Promise<InAppNotificationDto[]> {
  try {
    const raw = await AsyncStorage.getItem(PREFIX + publicKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function writeInboxCache(publicKey: string, items: InAppNotificationDto[]): Promise<void> {
  try {
    await AsyncStorage.setItem(PREFIX + publicKey, JSON.stringify(items.slice(0, 200)));
  } catch {
    /* cache is best-effort */
  }
}

/** Removes cached inboxes for every account except `keepPublicKey` (or all). */
export async function purgeInboxCaches(keepPublicKey?: string | null): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const stale = keys.filter((k) => k.startsWith(PREFIX) && k !== PREFIX + (keepPublicKey ?? '\u0000'));
    if (stale.length) await AsyncStorage.multiRemove(stale);
  } catch {
    /* ignore */
  }
}

/** Loads a page from the backend; on failure falls back to the cache, never to fabricated data. */
export async function loadInbox(publicKey: string, page = 1): Promise<InboxView> {
  try {
    const res = await fetchInAppNotifications(publicKey, { page });
    const items = page === 1 ? res.data : [...(await readInboxCache(publicKey)), ...res.data];
    await writeInboxCache(publicKey, items);
    return { items: res.data, source: 'network', hasMore: res.pagination.has_more, page };
  } catch {
    const cached = await readInboxCache(publicKey);
    return { items: cached, source: cached.length ? 'cache' : 'empty', hasMore: false, page: 1 };
  }
}

/** Optimistic read-sync: updates cache immediately, then the backend. Returns false if the backend call failed. */
export async function markReadAndSync(publicKey: string, id: string): Promise<boolean> {
  const cached = await readInboxCache(publicKey);
  await writeInboxCache(publicKey, cached.map((n) => (n.id === id ? { ...n, read: true } : n)));
  try {
    await markInAppNotificationRead(id);
    return true;
  } catch {
    return false;
  }
}
