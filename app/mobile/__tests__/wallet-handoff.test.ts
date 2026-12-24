import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  OVERLAP_GUARD_WINDOW_MS,
  PENDING_HANDOFF_STORAGE_KEY,
  STALE_HANDOFF_TIMEOUT_MS,
  beginWalletHandoff,
  checkOverlappingHandoff,
  clearPendingHandoff,
  getPendingHandoff,
  parseWalletCallbackUrl,
  reconcilePendingHandoff,
} from "../services/wallet-handoff";

jest.mock("@react-native-async-storage/async-storage", () => {
  let store: Record<string, string> = {};
  return {
    getItem: jest.fn(async (key: string) => store[key] ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      store[key] = value;
    }),
    removeItem: jest.fn(async (key: string) => {
      delete store[key];
    }),
    clear: jest.fn(async () => {
      store = {};
    }),
  };
});

function createJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe("wallet-handoff deep-link return reconciliation", () => {
  const BASE_TIME = 1_700_000_000_000;

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
  });

  // ── Scenario 1: Successful return ──────────────────────────────────────────

  it("reconciles a successful return via callback deep link and Horizon confirmation", async () => {
    const start = await beginWalletHandoff(
      {
        handoffId: "hoff_success_1",
        linkId: "alice:50:USDC",
        destination: "alice",
        amount: "50",
        asset: "USDC",
        network: "Stellar Public Network",
        walletProvider: "freighter",
      },
      { now: BASE_TIME },
    );

    expect(start.allowed).toBe(true);
    if (!start.allowed) return;

    const stored = await getPendingHandoff();
    expect(stored).toMatchObject({
      handoffId: "hoff_success_1",
      linkId: "alice:50:USDC",
      amount: "50",
      asset: "USDC",
      startedAt: BASE_TIME,
      network: "Stellar Public Network",
    });

    const callbackParams = parseWalletCallbackUrl(
      "quickex://wallet-callback?handoffId=hoff_success_1&txHash=abc123txhash&status=submitted",
    );
    expect(callbackParams).toEqual({
      handoffId: "hoff_success_1",
      txHash: "abc123txhash",
      status: "submitted",
      error: undefined,
      canceled: false,
    });

    const mockFetch = jest.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes("horizon.stellar.org/transactions/abc123txhash")) {
        return createJsonResponse({ hash: "abc123txhash", successful: true });
      }
      return createJsonResponse({}, 404);
    }) as unknown as typeof fetch;

    const result = await reconcilePendingHandoff({
      callbackParams,
      now: BASE_TIME + 15_000,
      fetchImpl: mockFetch,
    });

    expect(result).not.toBeNull();
    expect(result?.status).toBe("confirmed");
    expect(result?.txHash).toBe("abc123txhash");
    expect(result?.source).toBe("horizon");

    // Terminal state must clear AsyncStorage so future payments are unblocked
    expect(await getPendingHandoff()).toBeNull();
  });

  it("reconciles a successful return via backend payment-status on AppState foreground return", async () => {
    await beginWalletHandoff(
      {
        handoffId: "hoff_backend_1",
        linkId: "bob:25:XLM",
        destination: "bob",
        amount: "25",
        asset: "XLM",
        network: "testnet",
        walletProvider: "lobstr",
      },
      { now: BASE_TIME },
    );

    const mockFetch = jest.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes("/payments/status")) {
        return createJsonResponse({
          status: "confirmed",
          txHash: "backend_tx_999",
        });
      }
      return createJsonResponse({}, 404);
    }) as unknown as typeof fetch;

    const result = await reconcilePendingHandoff({
      apiBaseUrl: "https://api.quickex.test",
      now: BASE_TIME + 20_000,
      fetchImpl: mockFetch,
    });

    expect(result?.status).toBe("confirmed");
    expect(result?.txHash).toBe("backend_tx_999");
    expect(result?.source).toBe("backend");
    expect(await getPendingHandoff()).toBeNull();
  });

  // ── Scenario 2: Wallet cancel ──────────────────────────────────────────────

  it("reconciles wallet cancel from callback deep link and clears pending state", async () => {
    await beginWalletHandoff(
      {
        handoffId: "hoff_cancel_1",
        linkId: "carol:100:USDC",
        amount: "100",
        asset: "USDC",
        network: "mainnet",
        walletProvider: "walletconnect",
      },
      { now: BASE_TIME },
    );

    const callbackParams = parseWalletCallbackUrl(
      "quickex://wallet-callback?handoffId=hoff_cancel_1&error=user_rejected",
    );
    expect(callbackParams?.canceled).toBe(true);

    const mockFetch = jest.fn() as unknown as typeof fetch;
    const result = await reconcilePendingHandoff({
      callbackParams,
      now: BASE_TIME + 5_000,
      fetchImpl: mockFetch,
    });

    expect(result?.status).toBe("canceled");
    expect(result?.source).toBe("callback");
    expect(mockFetch).not.toHaveBeenCalled();
    expect(await getPendingHandoff()).toBeNull();
  });

  // ── Scenario 3: Process restart during handoff ─────────────────────────────

  it("restores in-progress handoff after OS process kill and keeps it pending until confirmed", async () => {
    // Simulate persisted state left in AsyncStorage before OS process eviction
    const persisted = {
      handoffId: "hoff_evicted_1",
      linkId: "dave:75:XLM",
      destination: "dave",
      amount: "75",
      asset: "XLM",
      startedAt: BASE_TIME,
      network: "mainnet",
      walletProvider: "freighter",
    };
    await AsyncStorage.setItem(
      PENDING_HANDOFF_STORAGE_KEY,
      JSON.stringify(persisted),
    );

    // On relaunch, app reads pendingHandoff and reconciles while tx is still in-flight
    const restored = await getPendingHandoff();
    expect(restored).toEqual(persisted);

    const pendingFetch = jest.fn(async () =>
      createJsonResponse({ status: "pending" }),
    ) as unknown as typeof fetch;

    const firstCheck = await reconcilePendingHandoff({
      apiBaseUrl: "https://api.quickex.test",
      now: BASE_TIME + 30_000,
      fetchImpl: pendingFetch,
    });

    expect(firstCheck?.status).toBe("pending");
    // Still persisted so another eviction won't lose it
    expect(await getPendingHandoff()).toEqual(persisted);

    // Subsequent foreground return confirms on-chain settlement
    const confirmedFetch = jest.fn(async () =>
      createJsonResponse({ status: "settled", txHash: "evicted_tx_ok" }),
    ) as unknown as typeof fetch;

    const secondCheck = await reconcilePendingHandoff({
      apiBaseUrl: "https://api.quickex.test",
      now: BASE_TIME + 45_000,
      fetchImpl: confirmedFetch,
    });

    expect(secondCheck?.status).toBe("confirmed");
    expect(secondCheck?.txHash).toBe("evicted_tx_ok");
    expect(await getPendingHandoff()).toBeNull();
  });

  // ── Scenario 4: Stale handoff timeout ──────────────────────────────────────

  it("marks an unresolved handoff as stale after timeout and clears storage", async () => {
    await beginWalletHandoff(
      {
        handoffId: "hoff_stale_1",
        linkId: "erin:10:USDC",
        amount: "10",
        asset: "USDC",
        network: "mainnet",
      },
      { now: BASE_TIME },
    );

    const notFoundFetch = jest.fn(async () =>
      createJsonResponse({}, 404),
    ) as unknown as typeof fetch;

    const result = await reconcilePendingHandoff({
      apiBaseUrl: "https://api.quickex.test",
      now: BASE_TIME + STALE_HANDOFF_TIMEOUT_MS + 1_000,
      fetchImpl: notFoundFetch,
    });

    expect(result?.status).toBe("stale");
    expect(result?.source).toBe("timeout");
    expect(await getPendingHandoff()).toBeNull();
  });

  // ── Scenario 5: Duplicate / overlapping handoff guard (<2 minutes) ─────────

  it("blocks a second overlapping handoff within 2 minutes unless explicitly forced", async () => {
    const first = await beginWalletHandoff(
      {
        handoffId: "hoff_dup_1",
        linkId: "frank:40:XLM",
        amount: "40",
        asset: "XLM",
        network: "mainnet",
      },
      { now: BASE_TIME },
    );
    expect(first.allowed).toBe(true);

    // 45 seconds later -> blocked
    const overlap = await checkOverlappingHandoff(BASE_TIME + 45_000);
    expect(overlap.blocked).toBe(true);
    expect(overlap.remainingMs).toBe(OVERLAP_GUARD_WINDOW_MS - 45_000);

    const secondBlocked = await beginWalletHandoff(
      {
        handoffId: "hoff_dup_2",
        linkId: "frank:40:XLM",
        amount: "40",
        asset: "XLM",
        network: "mainnet",
      },
      { now: BASE_TIME + 45_000 },
    );
    expect(secondBlocked.allowed).toBe(false);
    if (!secondBlocked.allowed) {
      expect(secondBlocked.existingHandoff.handoffId).toBe("hoff_dup_1");
    }

    // Explicit user confirmation (force: true) allows launching a new handoff
    const secondForced = await beginWalletHandoff(
      {
        handoffId: "hoff_dup_2",
        linkId: "frank:40:XLM",
        amount: "40",
        asset: "XLM",
        network: "mainnet",
      },
      { now: BASE_TIME + 45_000, force: true },
    );
    expect(secondForced.allowed).toBe(true);
    expect((await getPendingHandoff())?.handoffId).toBe("hoff_dup_2");

    // After 2 minutes elapsed -> allowed without force
    const thirdAfterWindow = await beginWalletHandoff(
      {
        handoffId: "hoff_dup_3",
        linkId: "frank:40:XLM",
        amount: "40",
        asset: "XLM",
        network: "mainnet",
      },
      { now: BASE_TIME + 45_000 + OVERLAP_GUARD_WINDOW_MS },
    );
    expect(thirdAfterWindow.allowed).toBe(true);
    await clearPendingHandoff();
  });
});
