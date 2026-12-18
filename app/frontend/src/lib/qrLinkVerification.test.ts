import { describe, expect, it } from "vitest";
import { computeQRChecksum, verifyPaymentLinkQR } from "./qrLinkVerification";

describe("qrLinkVerification", () => {
  it("is deterministic and sensitive to a single-char change", () => {
    const a = computeQRChecksum("https://quickex.to/pay?x=1");
    expect(computeQRChecksum("https://quickex.to/pay?x=1")).toEqual(a);
    expect(computeQRChecksum("https://quickex.to/pay?x=2").checksum).not.toBe(a.checksum);
    expect(a.cells).toHaveLength(16);
    expect(a.cells.every((c) => c >= 0 && c <= 7)).toBe(true);
  });
  it("accepts a normal https link", () => {
    expect(verifyPaymentLinkQR("https://quickex.to/alice").valid).toBe(true);
  });
  it("rejects empty, malformed, non-http, credentials and padded values", () => {
    expect(verifyPaymentLinkQR(undefined).valid).toBe(false);
    expect(verifyPaymentLinkQR("not a url").valid).toBe(false);
    expect(verifyPaymentLinkQR("javascript:alert(1)").valid).toBe(false);
    expect(verifyPaymentLinkQR("https://u:p@quickex.to/x").valid).toBe(false);
    expect(verifyPaymentLinkQR(" https://quickex.to/x").valid).toBe(false);
    expect(verifyPaymentLinkQR("https://quickex.to/x\n").valid).toBe(false);
  });
  it("enforces allowed origins", () => {
    expect(verifyPaymentLinkQR("https://evil.example/x", ["https://quickex.to"]).valid).toBe(false);
    expect(verifyPaymentLinkQR("https://quickex.to/x", ["https://quickex.to"]).valid).toBe(true);
  });
});
