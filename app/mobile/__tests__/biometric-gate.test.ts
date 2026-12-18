import {
  runBiometricGate,
  withBiometricGate,
  GATE_GRACE_WINDOW_MS,
} from "../services/biometric-gate";

const base = {
  now: () => 1_000_000,
  lastAuthAt: null,
  biometricAvailable: true,
};

describe("biometric gate", () => {
  it("grants on biometric success", async () => {
    const r = await runBiometricGate({ ...base, authenticate: async () => ({ success: true }) });
    expect(r).toEqual({ allowed: true, outcome: "granted" });
  });

  it("blocks cleanly on cancellation and does not run the action", async () => {
    const action = jest.fn();
    const r = await withBiometricGate(
      { ...base, authenticate: async () => ({ success: false, error: "user_cancel" }) },
      action,
    );
    expect(r).toEqual({ ran: false, outcome: "cancelled" });
    expect(action).not.toHaveBeenCalled();
  });

  it("denies when hardware is unavailable and no fallback exists", async () => {
    const r = await runBiometricGate({
      ...base,
      biometricAvailable: false,
      authenticate: async () => ({ success: true }),
    });
    expect(r).toEqual({ allowed: false, outcome: "unavailable" });
  });

  it("falls back to passcode on lockout", async () => {
    const r = await runBiometricGate({
      ...base,
      authenticate: async () => ({ success: false, error: "lockout" }),
      fallback: async () => true,
    });
    expect(r).toEqual({ allowed: true, outcome: "granted_fallback" });
  });

  it("denies on lockout with failed fallback", async () => {
    const r = await runBiometricGate({
      ...base,
      authenticate: async () => ({ success: false, error: "lockout" }),
      fallback: async () => false,
    });
    expect(r.allowed).toBe(false);
  });

  it("treats a throwing authenticator as unavailable", async () => {
    const r = await runBiometricGate({
      ...base,
      authenticate: async () => {
        throw new Error("native crash");
      },
    });
    expect(r).toEqual({ allowed: false, outcome: "unavailable" });
  });

  it("honours the grace window boundary", async () => {
    const auth = jest.fn(async () => ({ success: false, error: "user_cancel" }));
    const inside = await runBiometricGate({ ...base, lastAuthAt: 1_000_000 - (GATE_GRACE_WINDOW_MS - 1), authenticate: auth });
    expect(inside.outcome).toBe("granted_grace");
    const edge = await runBiometricGate({ ...base, lastAuthAt: 1_000_000 - GATE_GRACE_WINDOW_MS, authenticate: auth });
    expect(edge.outcome).toBe("cancelled");
  });
});
