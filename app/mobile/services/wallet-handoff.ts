import AsyncStorage from "@react-native-async-storage/async-storage";
import { API_URL } from "../src/config/build";

export const PENDING_HANDOFF_STORAGE_KEY = "quickex.wallet.pendingHandoff.v1";

/**
 * Window during which launching a second overlapping wallet handoff is blocked
 * unless the user explicitly confirms.
 */
export const OVERLAP_GUARD_WINDOW_MS = 2 * 60 * 1000; // 2 minutes

/**
 * Duration after which an unresolved handoff is considered stale/timed out.
 */
export const STALE_HANDOFF_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes

export type HandoffWalletProvider =
  | "freighter"
  | "lobstr"
  | "walletconnect"
  | "stellar_uri";

export type HandoffStatus =
  | "pending"
  | "confirmed"
  | "failed"
  | "canceled"
  | "stale";

export interface PendingHandoff {
  handoffId: string;
  txHash?: string;
  linkId?: string;
  destination?: string;
  amount: string;
  asset: string;
  memo?: string;
  startedAt: number;
  network: string;
  walletProvider?: HandoffWalletProvider;
}

export interface BeginHandoffInput {
  handoffId?: string;
  txHash?: string;
  linkId?: string;
  destination?: string;
  amount: string;
  asset: string;
  memo?: string;
  network: string;
  walletProvider?: HandoffWalletProvider;
}

export interface OverlapCheckResult {
  blocked: boolean;
  existingHandoff: PendingHandoff | null;
  remainingMs: number;
}

export type BeginHandoffResult =
  | { allowed: true; handoff: PendingHandoff }
  | { allowed: false; existingHandoff: PendingHandoff; remainingMs: number };

export interface HandoffCallbackParams {
  handoffId?: string;
  txHash?: string;
  status?: string;
  error?: string;
  canceled?: boolean;
}

export interface HandoffReconciliationResult {
  handoff: PendingHandoff;
  status: HandoffStatus;
  txHash?: string;
  reason?: string;
  reconciledAt: number;
  source: "callback" | "horizon" | "backend" | "timeout";
}

export interface ReconcileHandoffOptions {
  callbackParams?: HandoffCallbackParams | null;
  apiBaseUrl?: string;
  horizonUrl?: string;
  staleTimeoutMs?: number;
  now?: number;
  fetchImpl?: typeof fetch;
}

const HORIZON_MAINNET_URL = "https://horizon.stellar.org";
const HORIZON_TESTNET_URL = "https://horizon-testnet.stellar.org";

function generateHandoffId(now: number): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  return `hoff_${now}_${randomPart}`;
}

function isValidPendingHandoff(value: unknown): value is PendingHandoff {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<PendingHandoff>;
  return (
    typeof candidate.handoffId === "string" &&
    candidate.handoffId.length > 0 &&
    typeof candidate.amount === "string" &&
    typeof candidate.asset === "string" &&
    typeof candidate.network === "string" &&
    typeof candidate.startedAt === "number" &&
    Number.isFinite(candidate.startedAt)
  );
}

export function resolveHorizonUrl(network: string, override?: string): string {
  if (override) return override.replace(/\/+$/, "");
  const normalized = network.toLowerCase();
  if (normalized.includes("test")) {
    return HORIZON_TESTNET_URL;
  }
  return HORIZON_MAINNET_URL;
}

// ── Persistence ──────────────────────────────────────────────────────────────

export async function getPendingHandoff(): Promise<PendingHandoff | null> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_HANDOFF_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidPendingHandoff(parsed)) {
      await AsyncStorage.removeItem(PENDING_HANDOFF_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    await AsyncStorage.removeItem(PENDING_HANDOFF_STORAGE_KEY);
    return null;
  }
}

export async function savePendingHandoff(
  handoff: PendingHandoff,
): Promise<void> {
  await AsyncStorage.setItem(
    PENDING_HANDOFF_STORAGE_KEY,
    JSON.stringify(handoff),
  );
}

export async function clearPendingHandoff(): Promise<void> {
  await AsyncStorage.removeItem(PENDING_HANDOFF_STORAGE_KEY);
}

// ── Overlap Guard & Handoff Initiation ───────────────────────────────────────

export async function checkOverlappingHandoff(
  now: number = Date.now(),
  guardWindowMs: number = OVERLAP_GUARD_WINDOW_MS,
): Promise<OverlapCheckResult> {
  const existing = await getPendingHandoff();
  if (!existing) {
    return { blocked: false, existingHandoff: null, remainingMs: 0 };
  }

  const elapsed = Math.max(0, now - existing.startedAt);
  if (elapsed < guardWindowMs) {
    return {
      blocked: true,
      existingHandoff: existing,
      remainingMs: guardWindowMs - elapsed,
    };
  }

  return { blocked: false, existingHandoff: existing, remainingMs: 0 };
}

/**
 * Persists a lightweight `pendingHandoff` record in AsyncStorage prior to
 * invoking `Linking.openURL` or a WalletConnect signing request.
 *
 * Blocks launching a second overlapping handoff while an unresolved handoff
 * is <2 minutes old unless `force: true` (explicit user confirmation) is set.
 */
export async function beginWalletHandoff(
  input: BeginHandoffInput,
  options?: { force?: boolean; now?: number; guardWindowMs?: number },
): Promise<BeginHandoffResult> {
  const now = options?.now ?? Date.now();
  const guardWindowMs = options?.guardWindowMs ?? OVERLAP_GUARD_WINDOW_MS;

  if (!options?.force) {
    const overlap = await checkOverlappingHandoff(now, guardWindowMs);
    if (overlap.blocked && overlap.existingHandoff) {
      return {
        allowed: false,
        existingHandoff: overlap.existingHandoff,
        remainingMs: overlap.remainingMs,
      };
    }
  }

  const handoff: PendingHandoff = {
    handoffId: input.handoffId ?? generateHandoffId(now),
    txHash: input.txHash,
    linkId: input.linkId,
    destination: input.destination,
    amount: input.amount,
    asset: input.asset,
    memo: input.memo,
    startedAt: now,
    network: input.network,
    walletProvider: input.walletProvider,
  };

  await savePendingHandoff(handoff);
  return { allowed: true, handoff };
}

// ── Callback Deep-Link Parsing ───────────────────────────────────────────────

const CALLBACK_PATH_SEGMENTS = new Set([
  "wallet-callback",
  "handoff-return",
  "wallet-return",
]);

/**
 * Parses an external wallet return callback deep link such as:
 * - `quickex://wallet-callback?handoffId=...&txHash=...&status=submitted`
 * - `quickex://wallet-callback?handoffId=...&error=user_rejected`
 * - `https://quickex.to/wallet-callback?handoffId=...&canceled=true`
 */
export function parseWalletCallbackUrl(
  rawUrl: string,
): HandoffCallbackParams | null {
  try {
    const url = new URL(rawUrl);
    const segments = [
      ...(url.protocol === "quickex:" && url.hostname ? [url.hostname] : []),
      ...url.pathname.replace(/^\/+/, "").split("/").filter(Boolean),
    ];

    const isCallbackRoute = segments.some((seg) =>
      CALLBACK_PATH_SEGMENTS.has(seg.toLowerCase()),
    );
    if (!isCallbackRoute) {
      return null;
    }

    const handoffId =
      url.searchParams.get("handoffId") ??
      url.searchParams.get("handoff_id") ??
      undefined;
    const txHash =
      url.searchParams.get("txHash") ??
      url.searchParams.get("tx_hash") ??
      url.searchParams.get("hash") ??
      undefined;
    const status = url.searchParams.get("status") ?? undefined;
    const error = url.searchParams.get("error") ?? undefined;
    const canceledParam =
      url.searchParams.get("canceled") ?? url.searchParams.get("cancelled");
    const canceled =
      canceledParam === "true" ||
      canceledParam === "1" ||
      status?.toLowerCase() === "canceled" ||
      status?.toLowerCase() === "cancelled" ||
      error?.toLowerCase() === "user_rejected" ||
      error?.toLowerCase() === "canceled" ||
      error?.toLowerCase() === "cancelled";

    return {
      handoffId,
      txHash,
      status,
      error,
      canceled,
    };
  } catch {
    return null;
  }
}

// ── On-Chain / Backend Reconciliation ────────────────────────────────────────

interface HorizonTxResponse {
  id?: string;
  hash?: string;
  successful?: boolean;
}

interface BackendPaymentStatusResponse {
  status?: string;
  txHash?: string;
  reason?: string;
}

async function queryHorizonTransaction(
  horizonUrl: string,
  txHash: string,
  fetchImpl: typeof fetch,
): Promise<{ status: "confirmed" | "failed" | "not_found"; txHash?: string }> {
  const url = `${horizonUrl}/transactions/${encodeURIComponent(txHash)}`;
  const resp = await fetchImpl(url, { headers: { Accept: "application/json" } });
  if (resp.status === 404) {
    return { status: "not_found" };
  }
  if (!resp.ok) {
    throw new Error(`Horizon query failed (${resp.status})`);
  }
  const body = (await resp.json()) as HorizonTxResponse;
  if (body.successful === true) {
    return { status: "confirmed", txHash: body.hash ?? txHash };
  }
  if (body.successful === false) {
    return { status: "failed", txHash: body.hash ?? txHash };
  }
  return { status: "not_found" };
}

async function queryBackendPaymentStatus(
  apiBaseUrl: string,
  handoff: PendingHandoff,
  fetchImpl: typeof fetch,
): Promise<{
  status: "confirmed" | "failed" | "canceled" | "pending";
  txHash?: string;
  reason?: string;
}> {
  const params = new URLSearchParams({
    handoffId: handoff.handoffId,
    amount: handoff.amount,
    asset: handoff.asset,
    network: handoff.network,
  });
  if (handoff.txHash) params.set("txHash", handoff.txHash);
  if (handoff.linkId) params.set("linkId", handoff.linkId);
  if (handoff.destination) params.set("destination", handoff.destination);

  const url = `${apiBaseUrl.replace(/\/+$/, "")}/payments/status?${params.toString()}`;
  const resp = await fetchImpl(url, { headers: { Accept: "application/json" } });
  if (resp.status === 404) {
    return { status: "pending" };
  }
  if (!resp.ok) {
    throw new Error(`Backend payment status query failed (${resp.status})`);
  }

  const body = (await resp.json()) as BackendPaymentStatusResponse;
  const normalized = (body.status ?? "").toLowerCase();

  if (
    normalized === "confirmed" ||
    normalized === "completed" ||
    normalized === "settled" ||
    normalized === "success"
  ) {
    return { status: "confirmed", txHash: body.txHash ?? handoff.txHash };
  }
  if (normalized === "failed" || normalized === "error") {
    return {
      status: "failed",
      txHash: body.txHash ?? handoff.txHash,
      reason: body.reason,
    };
  }
  if (normalized === "canceled" || normalized === "cancelled") {
    return { status: "canceled", reason: body.reason };
  }
  return { status: "pending", txHash: body.txHash ?? handoff.txHash };
}

/**
 * Reconciles the persisted `pendingHandoff` against callback parameters,
 * Stellar Horizon, and the QuickEx backend payment-status endpoint.
 *
 * Clears the persisted record once a terminal state (`confirmed`, `failed`,
 * `canceled`, or `stale`) is reached. Keeps it persisted while `pending` so
 * OS process eviction can still restore the in-progress review state.
 */
export async function reconcilePendingHandoff(
  options: ReconcileHandoffOptions = {},
): Promise<HandoffReconciliationResult | null> {
  const stored = await getPendingHandoff();
  if (!stored) return null;

  const now = options.now ?? Date.now();
  const staleTimeoutMs = options.staleTimeoutMs ?? STALE_HANDOFF_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiBaseUrl = options.apiBaseUrl ?? API_URL;
  const callback = options.callbackParams ?? null;

  // If callback specifies a different handoffId, ignore callback fields
  const callbackMatches =
    callback &&
    (!callback.handoffId || callback.handoffId === stored.handoffId);

  if (callbackMatches && callback.canceled) {
    await clearPendingHandoff();
    return {
      handoff: stored,
      status: "canceled",
      reason: callback.error ?? "User canceled signing in external wallet.",
      reconciledAt: now,
      source: "callback",
    };
  }

  const handoff: PendingHandoff =
    callbackMatches && callback.txHash && callback.txHash !== stored.txHash
      ? { ...stored, txHash: callback.txHash }
      : stored;

  if (handoff.txHash !== stored.txHash) {
    await savePendingHandoff(handoff);
  }

  // 1. If we have a txHash, check Horizon directly for authoritative on-chain status.
  if (handoff.txHash) {
    try {
      const horizonUrl = resolveHorizonUrl(handoff.network, options.horizonUrl);
      const horizonResult = await queryHorizonTransaction(
        horizonUrl,
        handoff.txHash,
        fetchImpl,
      );
      if (horizonResult.status === "confirmed") {
        await clearPendingHandoff();
        return {
          handoff,
          status: "confirmed",
          txHash: horizonResult.txHash,
          reconciledAt: now,
          source: "horizon",
        };
      }
      if (horizonResult.status === "failed") {
        await clearPendingHandoff();
        return {
          handoff,
          status: "failed",
          txHash: horizonResult.txHash,
          reason: "Transaction failed on Stellar network.",
          reconciledAt: now,
          source: "horizon",
        };
      }
    } catch {
      // Fall through to backend reconciliation if Horizon is unreachable
    }
  }

  // 2. Query backend payment-status endpoint.
  try {
    const backendResult = await queryBackendPaymentStatus(
      apiBaseUrl,
      handoff,
      fetchImpl,
    );
    if (backendResult.status === "confirmed") {
      await clearPendingHandoff();
      return {
        handoff,
        status: "confirmed",
        txHash: backendResult.txHash,
        reconciledAt: now,
        source: "backend",
      };
    }
    if (backendResult.status === "failed") {
      await clearPendingHandoff();
      return {
        handoff,
        status: "failed",
        txHash: backendResult.txHash,
        reason: backendResult.reason ?? "Payment failed.",
        reconciledAt: now,
        source: "backend",
      };
    }
    if (backendResult.status === "canceled") {
      await clearPendingHandoff();
      return {
        handoff,
        status: "canceled",
        reason: backendResult.reason ?? "Payment was canceled.",
        reconciledAt: now,
        source: "backend",
      };
    }
  } catch {
    // Network/backend error — fall through to stale timeout check
  }

  // 3. Check if the unresolved handoff has timed out (stale).
  if (now - handoff.startedAt >= staleTimeoutMs) {
    await clearPendingHandoff();
    return {
      handoff,
      status: "stale",
      reason:
        "No on-chain confirmation received before timeout. You may safely retry if your wallet did not submit the payment.",
      reconciledAt: now,
      source: "timeout",
    };
  }

  return {
    handoff,
    status: "pending",
    txHash: handoff.txHash,
    reconciledAt: now,
    source: "backend",
  };
}
