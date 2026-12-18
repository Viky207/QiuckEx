/**
 * Biometric / device-PIN re-authentication gate for sensitive actions.
 *
 * Pure and dependency-injected so every state (success, cancel, hardware
 * unavailable, lockout) is unit-testable without native modules. The
 * SecurityProvider supplies the real `LocalAuthentication` calls.
 */

export const GATE_GRACE_WINDOW_MS = 60_000;
export const CLIPBOARD_CLEAR_DELAY_MS = 60_000;

export type GatedAction =
  | "high_value_send"
  | "environment_switch"
  | "session_revocation"
  | "recovery_export";

export type GateOutcome =
  | "granted"
  | "granted_grace"
  | "granted_fallback"
  | "cancelled"
  | "unavailable"
  | "lockout_denied"
  | "failed";

export interface BiometricAttempt {
  success: boolean;
  /** expo-local-authentication error code, e.g. user_cancel, lockout */
  error?: string;
}

export interface GateDeps {
  now: () => number;
  lastAuthAt: number | null;
  biometricAvailable: boolean;
  authenticate: () => Promise<BiometricAttempt>;
  /** Device passcode / app PIN fallback. Resolves true on success. */
  fallback?: () => Promise<boolean>;
  graceWindowMs?: number;
}

export interface GateResult {
  allowed: boolean;
  outcome: GateOutcome;
}

const CANCEL_CODES = new Set(["user_cancel", "app_cancel", "system_cancel"]);
const LOCKOUT_CODES = new Set(["lockout", "not_enrolled", "passcode_not_set"]);

export async function runBiometricGate(deps: GateDeps): Promise<GateResult> {
  const grace = deps.graceWindowMs ?? GATE_GRACE_WINDOW_MS;
  if (deps.lastAuthAt !== null && deps.now() - deps.lastAuthAt < grace) {
    return { allowed: true, outcome: "granted_grace" };
  }

  const tryFallback = async (denied: GateOutcome): Promise<GateResult> => {
    if (!deps.fallback) return { allowed: false, outcome: denied };
    try {
      return (await deps.fallback())
        ? { allowed: true, outcome: "granted_fallback" }
        : { allowed: false, outcome: "failed" };
    } catch {
      return { allowed: false, outcome: "failed" };
    }
  };

  if (!deps.biometricAvailable) return tryFallback("unavailable");

  let attempt: BiometricAttempt;
  try {
    attempt = await deps.authenticate();
  } catch {
    return tryFallback("unavailable");
  }
  if (attempt.success) return { allowed: true, outcome: "granted" };

  const code = attempt.error ?? "";
  if (CANCEL_CODES.has(code)) return { allowed: false, outcome: "cancelled" };
  if (LOCKOUT_CODES.has(code)) return tryFallback("lockout_denied");
  return { allowed: false, outcome: "failed" };
}

/** Runs `action` only if the gate allows it. Cancellation never throws. */
export async function withBiometricGate<T>(
  deps: GateDeps,
  action: () => Promise<T> | T,
): Promise<{ ran: boolean; outcome: GateOutcome; value?: T }> {
  const result = await runBiometricGate(deps);
  if (!result.allowed) return { ran: false, outcome: result.outcome };
  return { ran: true, outcome: result.outcome, value: await action() };
}
