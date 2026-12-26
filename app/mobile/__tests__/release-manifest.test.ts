import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  compareSemver,
  fetchReleaseManifest,
  isAllowedStoreUrl,
  parseManifest,
} from '../services/release-manifest';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store: Record<string, string> = {};
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (k: string) => store[k] ?? null),
      setItem: jest.fn(async (k: string, v: string) => { store[k] = v; }),
    },
  };
});

const good = {
  latestVersion: '2.0.0',
  minRequiredVersion: '1.5.0',
  releaseNotes: ['x'],
  storeUrl: 'https://apps.apple.com/app/quickex/id1',
};
const resp = (body: unknown, status = 200) =>
  ({ ok: status < 300, status, json: async () => body, headers: { get: () => 'W/"1"' } }) as any;

describe('release manifest', () => {
  it('compares semver and rejects malformed versions', () => {
    expect(compareSemver('1.2.0', '1.10.0')).toBe(-1);
    expect(compareSemver('2.0.0', '2.0.0')).toBe(0);
    expect(compareSemver('1.0', '1.0.0')).toBeNull();
    expect(compareSemver('abc', '1.0.0')).toBeNull();
  });

  it('allowlists store URLs only', () => {
    expect(isAllowedStoreUrl('https://play.google.com/store/apps/details?id=a')).toBe(true);
    expect(isAllowedStoreUrl('http://apps.apple.com/x')).toBe(false);
    expect(isAllowedStoreUrl('https://apps.apple.com.evil.com/x')).toBe(false);
    expect(isAllowedStoreUrl('https://evil.com/?https://apps.apple.com/')).toBe(false);
    expect(isAllowedStoreUrl('market://details?id=a')).toBe(false);
  });

  it('rejects manifests with bad version or store URL', () => {
    expect(parseManifest(good)).not.toBeNull();
    expect(parseManifest({ ...good, latestVersion: 'x' })).toBeNull();
    expect(parseManifest({ ...good, storeUrl: 'https://evil.com' })).toBeNull();
  });

  it('fails open with no cache on network error', async () => {
    const f = jest.fn().mockRejectedValue(new Error('offline'));
    expect(await fetchReleaseManifest('1.0.0', { fetchImpl: f as any, now: 1 })).toBeNull();
  });

  it('keeps cached force-upgrade floor when later fetch fails', async () => {
    const m = await fetchReleaseManifest('1.0.0', { fetchImpl: jest.fn().mockResolvedValue(resp(good)) as any, now: 1000 });
    expect(m?.minRequiredVersion).toBe('1.5.0');
    const f = jest.fn().mockRejectedValue(new Error('offline'));
    const again = await fetchReleaseManifest('1.0.0', { fetchImpl: f as any, now: 2000 });
    expect(again?.minRequiredVersion).toBe('1.5.0');
    expect(f).toHaveBeenCalled(); // forced state revalidates despite fresh TTL
  });
});
