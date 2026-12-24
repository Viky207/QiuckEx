import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import * as Linking from "expo-linking";
import {
  beginWalletHandoff,
  clearPendingHandoff,
  getPendingHandoff,
  parseWalletCallbackUrl,
  reconcilePendingHandoff,
  type BeginHandoffInput,
  type BeginHandoffResult,
  type HandoffCallbackParams,
  type HandoffReconciliationResult,
  type PendingHandoff,
} from "../services/wallet-handoff";

export interface UseWalletHandoffOptions {
  apiBaseUrl?: string;
  horizonUrl?: string;
  staleTimeoutMs?: number;
}

export interface UseWalletHandoffReturn {
  pendingHandoff: PendingHandoff | null;
  reconciliation: HandoffReconciliationResult | null;
  isReconciling: boolean;
  startHandoff: (
    input: BeginHandoffInput,
    options?: { force?: boolean },
  ) => Promise<BeginHandoffResult>;
  reconcileNow: (
    callbackParams?: HandoffCallbackParams | null,
  ) => Promise<HandoffReconciliationResult | null>;
  clearHandoff: () => Promise<void>;
}

/**
 * Manages external wallet handoff lifecycle:
 * - Restores any persisted `pendingHandoff` on mount (e.g. after OS process kill).
 * - Automatically reconciles on `AppState` foreground return.
 * - Automatically reconciles on wallet callback deep-link arrival.
 */
export function useWalletHandoff(
  options: UseWalletHandoffOptions = {},
): UseWalletHandoffReturn {
  const { apiBaseUrl, horizonUrl, staleTimeoutMs } = options;
  const [pendingHandoff, setPendingHandoff] = useState<PendingHandoff | null>(
    null,
  );
  const [reconciliation, setReconciliation] =
    useState<HandoffReconciliationResult | null>(null);
  const [isReconciling, setIsReconciling] = useState(false);

  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const reconcileNow = useCallback(
    async (
      callbackParams?: HandoffCallbackParams | null,
    ): Promise<HandoffReconciliationResult | null> => {
      setIsReconciling(true);
      try {
        const result = await reconcilePendingHandoff({
          callbackParams,
          apiBaseUrl,
          horizonUrl,
          staleTimeoutMs,
        });
        if (!mountedRef.current) return result;
        setReconciliation(result);
        if (!result || result.status !== "pending") {
          setPendingHandoff(null);
        } else {
          setPendingHandoff(result.handoff);
        }
        return result;
      } finally {
        if (mountedRef.current) {
          setIsReconciling(false);
        }
      }
    },
    [apiBaseUrl, horizonUrl, staleTimeoutMs],
  );

  // Restore any in-progress handoff on mount (e.g., after OS evicted the app process)
  useEffect(() => {
    let active = true;
    void (async () => {
      const stored = await getPendingHandoff();
      if (!active || !mountedRef.current) return;
      if (stored) {
        setPendingHandoff(stored);
        await reconcileNow();
      }
    })();
    return () => {
      active = false;
    };
  }, [reconcileNow]);

  // Reconcile automatically when returning to foreground from external wallet
  useEffect(() => {
    const subscription = AppState.addEventListener(
      "change",
      (nextState: AppStateStatus) => {
        const wasBackground =
          appStateRef.current === "background" ||
          appStateRef.current === "inactive";
        appStateRef.current = nextState;

        if (wasBackground && nextState === "active") {
          void reconcileNow();
        }
      },
    );

    return () => subscription.remove();
  }, [reconcileNow]);

  // Reconcile automatically on callback deep-link arrival
  useEffect(() => {
    const handleUrl = ({ url }: { url: string }) => {
      const callbackParams = parseWalletCallbackUrl(url);
      if (callbackParams) {
        void reconcileNow(callbackParams);
      }
    };

    const subscription = Linking.addEventListener("url", handleUrl);
    void Linking.getInitialURL().then((initialUrl) => {
      if (initialUrl) {
        handleUrl({ url: initialUrl });
      }
    });

    return () => subscription.remove();
  }, [reconcileNow]);

  const startHandoff = useCallback(
    async (
      input: BeginHandoffInput,
      startOptions?: { force?: boolean },
    ): Promise<BeginHandoffResult> => {
      const result = await beginWalletHandoff(input, startOptions);
      if (result.allowed && mountedRef.current) {
        setPendingHandoff(result.handoff);
        setReconciliation(null);
      }
      return result;
    },
    [],
  );

  const clearHandoff = useCallback(async () => {
    await clearPendingHandoff();
    if (mountedRef.current) {
      setPendingHandoff(null);
      setReconciliation(null);
    }
  }, []);

  return {
    pendingHandoff,
    reconciliation,
    isReconciling,
    startHandoff,
    reconcileNow,
    clearHandoff,
  };
}
