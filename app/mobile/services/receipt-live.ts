/**
 * Live receipt fetch (GET /v1/receipts/:id) with offline cache for confirmed
 * receipts. Never returns fixture data.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import type { ReceiptData } from '../types/receipt';

const API_BASE_URL =
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ??
  process.env['EXPO_PUBLIC_API_URL'] ??
  'http://localhost:4000';
const CACHE_PREFIX = 'quickex:receipt:';

export type LiveReceiptResult =
  | { kind: 'live'; receipt: ReceiptData }
  | { kind: 'cached'; receipt: ReceiptData }
  | { kind: 'not_found' }
  | { kind: 'error'; message: string };

function isReceipt(v: unknown): v is ReceiptData {
  const r = v as ReceiptData;
  return !!r && typeof r.id === 'string' && typeof r.amount === 'string' && typeof r.status === 'string';
}

export async function getCachedReceipt(id: string): Promise<ReceiptData | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_PREFIX + id);
    const parsed = raw ? JSON.parse(raw) : null;
    return isReceipt(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function fetchReceipt(id: string, timeoutMs = 10000): Promise<LiveReceiptResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE_URL}/v1/receipts/${encodeURIComponent(id)}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (res.status === 404) return { kind: 'not_found' };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const receipt = (body && body.data) ?? body;
    if (!isReceipt(receipt)) throw new Error('Malformed receipt response');
    // Only confirmed (terminal) receipts are cached for offline viewing.
    if (receipt.status === 'success' || receipt.status === 'refund') {
      try {
        await AsyncStorage.setItem(CACHE_PREFIX + id, JSON.stringify(receipt));
      } catch {
        /* best-effort */
      }
    }
    return { kind: 'live', receipt };
  } catch (e) {
    const cached = await getCachedReceipt(id);
    if (cached) return { kind: 'cached', receipt: cached };
    return { kind: 'error', message: e instanceof Error ? e.message : 'Network error' };
  } finally {
    clearTimeout(timer);
  }
}

export function buildReceiptShareLink(id: string): string {
  return `${API_BASE_URL.replace(/\/$/, '')}/receipt/${encodeURIComponent(id)}`;
}
