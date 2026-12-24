export interface QRLinkVerification {
  valid: boolean;
  reason?: string;
  /** 8 hex chars, deterministic for a given (normalized) value. */
  checksum: string;
  /** 16 palette indexes (0-7) for a 4x4 visual checksum grid. */
  cells: number[];
}

/** FNV-1a 32-bit. Deterministic, not cryptographic: for visual comparison only. */
export function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function computeQRChecksum(value: string): { checksum: string; cells: number[] } {
  const h1 = fnv1a(value);
  const h2 = fnv1a(`${h1}:${value}`);
  const bits = [h1, h2, fnv1a(`${h2}${value}`), fnv1a(`${value}${h1}`)];
  const cells: number[] = [];
  for (const b of bits) for (let s = 0; s < 4; s++) cells.push((b >>> (s * 3)) & 7);
  return { checksum: h1.toString(16).padStart(8, "0"), cells };
}

export function verifyPaymentLinkQR(value: string | undefined, allowedOrigins?: string[]): QRLinkVerification {
  const empty = { checksum: "00000000", cells: new Array<number>(16).fill(0) };
  const fail = (reason: string, v = ""): QRLinkVerification => ({
    valid: false,
    reason,
    ...(v ? computeQRChecksum(v) : empty),
  });
  if (!value) return fail("No payment link to encode");
  if (value !== value.trim() || /[\u0000-\u001f\u007f]/.test(value)) {
    return fail("Link contains whitespace or control characters", value);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fail("Link is not a valid URL", value);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return fail("Link must use http(s)", value);
  }
  if (url.username || url.password) return fail("Link must not embed credentials", value);
  if (allowedOrigins && allowedOrigins.length && !allowedOrigins.includes(url.origin)) {
    return fail("Link origin is not allowed", value);
  }
  return { valid: true, ...computeQRChecksum(value) };
}
