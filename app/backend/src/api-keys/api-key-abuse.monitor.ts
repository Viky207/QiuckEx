export type KeyAbuseReason = 'repeated_scope_denial' | 'burst' | 'ip_diversity';

export interface KeyAbuseObservation {
  keyId: string;
  reason: KeyAbuseReason;
  ipAddress: string;
  userAgent: string;
}

export const KEY_ABUSE_THRESHOLDS = {
  scopeDenials: 5,
  scopeWindowMs: 10 * 60_000,
  burstRequests: 300,
  burstWindowMs: 60_000,
  distinctIps: 5,
  ipWindowMs: 10 * 60_000,
  emitCooldownMs: 5 * 60_000,
} as const;

interface RequestSample {
  at: number;
  ip: string;
}

/**
 * Sliding-window detector for per-key anomalies. State is in-process: each instance
 * sees only its own traffic, so thresholds are per instance.
 */
export class ApiKeyAbuseMonitor {
  private readonly scopeDenials = new Map<string, number[]>();
  private readonly requests = new Map<string, RequestSample[]>();
  private readonly lastEmitted = new Map<string, number>();

  constructor(
    private readonly emit: (observation: KeyAbuseObservation) => void,
    private readonly now: () => number = () => Date.now(),
  ) {}

  recordScopeDenial(keyId: string, ipAddress: string, userAgent: string): void {
    const now = this.now();
    const windowStart = now - KEY_ABUSE_THRESHOLDS.scopeWindowMs;
    const denials = (this.scopeDenials.get(keyId) ?? []).filter((at) => at >= windowStart);
    denials.push(now);
    this.scopeDenials.set(keyId, denials);

    if (denials.length >= KEY_ABUSE_THRESHOLDS.scopeDenials) {
      this.emitOnce(keyId, 'repeated_scope_denial', ipAddress, userAgent);
    }
  }

  recordRequest(keyId: string, ipAddress: string, userAgent: string): void {
    const now = this.now();
    const longestWindow = Math.max(KEY_ABUSE_THRESHOLDS.burstWindowMs, KEY_ABUSE_THRESHOLDS.ipWindowMs);
    const samples = (this.requests.get(keyId) ?? []).filter((s) => s.at >= now - longestWindow);
    samples.push({ at: now, ip: ipAddress });
    this.requests.set(keyId, samples);

    const burstStart = now - KEY_ABUSE_THRESHOLDS.burstWindowMs;
    const burstCount = samples.filter((s) => s.at >= burstStart).length;
    if (burstCount >= KEY_ABUSE_THRESHOLDS.burstRequests) {
      this.emitOnce(keyId, 'burst', ipAddress, userAgent);
    }

    const ipStart = now - KEY_ABUSE_THRESHOLDS.ipWindowMs;
    const distinctIps = new Set(samples.filter((s) => s.at >= ipStart).map((s) => s.ip));
    if (distinctIps.size >= KEY_ABUSE_THRESHOLDS.distinctIps) {
      this.emitOnce(keyId, 'ip_diversity', ipAddress, userAgent);
    }
  }

  private emitOnce(keyId: string, reason: KeyAbuseReason, ipAddress: string, userAgent: string): void {
    const now = this.now();
    const cooldownKey = `${keyId}:${reason}`;
    const last = this.lastEmitted.get(cooldownKey);
    if (last !== undefined && now - last < KEY_ABUSE_THRESHOLDS.emitCooldownMs) return;
    this.lastEmitted.set(cooldownKey, now);
    this.emit({ keyId, reason, ipAddress, userAgent });
  }
}
