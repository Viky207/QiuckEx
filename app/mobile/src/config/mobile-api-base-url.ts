import Constants from 'expo-constants';
import { ENVIRONMENTS } from './environment';

/**
 * Single resolver for the mobile API base URL.
 *
 * Precedence: runtime override (environment switcher sets globalThis.API_BASE_URL)
 * > expo `extra.apiUrl` > EXPO_PUBLIC_API_URL > environment default
 * (dev environment in __DEV__, production otherwise).
 *
 * Production builds only accept https URLs; an insecure value is ignored and the
 * production default is used instead.
 */
export function normalizeApiBaseUrl(raw: unknown, allowInsecure: boolean): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().replace(/\/+$/, '');
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol === 'https:') return value;
  if (url.protocol === 'http:' && allowInsecure) return value;
  return null;
}

export interface ApiBaseUrlSources {
  runtimeOverride?: unknown;
  extraApiUrl?: unknown;
  envApiUrl?: unknown;
  isDev: boolean;
}

export function resolveApiBaseUrl(sources: ApiBaseUrlSources): string {
  const candidates = [sources.runtimeOverride, sources.extraApiUrl, sources.envApiUrl];
  for (const c of candidates) {
    const ok = normalizeApiBaseUrl(c, sources.isDev);
    if (ok) return ok;
  }
  const fallback = sources.isDev ? ENVIRONMENTS.dev.apiUrl : ENVIRONMENTS.production.apiUrl;
  return fallback.replace(/\/+$/, '');
}

export function getApiBaseUrl(): string {
  return resolveApiBaseUrl({
    runtimeOverride: (globalThis as any)?.API_BASE_URL,
    extraApiUrl: (Constants.expoConfig?.extra as any)?.apiUrl,
    envApiUrl: process.env.EXPO_PUBLIC_API_URL,
    isDev: typeof __DEV__ !== 'undefined' ? __DEV__ : false,
  });
}
