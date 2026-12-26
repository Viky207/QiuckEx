import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getApiBaseUrl } from '../src/config/mobile-api-base-url';

export interface ReleaseManifest {
  latestVersion: string;
  minRequiredVersion: string;
  releaseNotes: string[];
  storeUrl: string;
  releaseDate?: string;
}

export const MANIFEST_CACHE_KEY = 'quickex.release_manifest.v1';
export const OPTIONAL_UPDATE_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;

const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const STORE_ALLOWLIST = ['https://apps.apple.com/', 'https://play.google.com/'];

export function isValidSemver(v: unknown): v is string {
  return typeof v === 'string' && SEMVER_RE.test(v.trim());
}

/** Returns 1/-1/0, or null when either side is not a strict x.y.z version. */
export function compareSemver(a: string, b: string): number | null {
  if (!isValidSemver(a) || !isValidSemver(b)) return null;
  const pa = a.trim().split('.').map(Number);
  const pb = b.trim().split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

export function isAllowedStoreUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  } catch {
    return false;
  }
  return STORE_ALLOWLIST.some((p) => url.startsWith(p));
}

/** Validates an untrusted manifest payload; returns null when unusable. */
export function parseManifest(raw: any): ReleaseManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  if (!isValidSemver(raw.latestVersion) || !isValidSemver(raw.minRequiredVersion)) return null;
  if (!isAllowedStoreUrl(raw.storeUrl)) return null;
  const notes = Array.isArray(raw.releaseNotes)
    ? raw.releaseNotes.filter((n: unknown) => typeof n === 'string').slice(0, 20)
    : [];
  return {
    latestVersion: raw.latestVersion.trim(),
    minRequiredVersion: raw.minRequiredVersion.trim(),
    releaseNotes: notes,
    storeUrl: raw.storeUrl,
    releaseDate: typeof raw.releaseDate === 'string' ? raw.releaseDate : undefined,
  };
}

interface CachedManifest {
  manifest: ReleaseManifest;
  etag?: string;
  fetchedAt: number;
}

async function readCache(): Promise<CachedManifest | null> {
  try {
    const s = await AsyncStorage.getItem(MANIFEST_CACHE_KEY);
    if (!s) return null;
    const c = JSON.parse(s) as CachedManifest;
    const m = parseManifest(c.manifest);
    return m ? { manifest: m, etag: c.etag, fetchedAt: Number(c.fetchedAt) || 0 } : null;
  } catch {
    return null;
  }
}

/**
 * Fetches the release manifest. Fail-open: on network error/timeout/invalid
 * payload the last cached manifest is returned (preserving a cached
 * force-upgrade flag); with no cache, null is returned and the app is not blocked.
 * A fresh cache (<24h) is reused unless it carries a force-upgrade floor above
 * the current version, in which case it is always revalidated.
 */
export async function fetchReleaseManifest(
  currentVersion: string,
  opts: { now?: number; fetchImpl?: typeof fetch } = {},
): Promise<ReleaseManifest | null> {
  const now = opts.now ?? Date.now();
  const doFetch = opts.fetchImpl ?? fetch;
  const cached = await readCache();
  const forced = cached ? compareSemver(currentVersion, cached.manifest.minRequiredVersion) === -1 : false;

  if (cached && !forced && now - cached.fetchedAt < OPTIONAL_UPDATE_TTL_MS) {
    return cached.manifest;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null;
  try {
    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (cached?.etag) headers['If-None-Match'] = cached.etag;
    const res = await doFetch(`${getApiBaseUrl()}/manifests?platform=${platform}`, {
      headers,
      signal: controller?.signal,
    });
    if (res.status === 304 && cached) {
      await AsyncStorage.setItem(MANIFEST_CACHE_KEY, JSON.stringify({ ...cached, fetchedAt: now }));
      return cached.manifest;
    }
    if (!res.ok) return cached?.manifest ?? null;
    const manifest = parseManifest(await res.json());
    if (!manifest) return cached?.manifest ?? null;
    const etag = res.headers?.get?.('etag') ?? undefined;
    await AsyncStorage.setItem(
      MANIFEST_CACHE_KEY,
      JSON.stringify({ manifest, etag, fetchedAt: now } satisfies CachedManifest),
    );
    return manifest;
  } catch {
    return cached?.manifest ?? null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
