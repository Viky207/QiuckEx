import {
  clampSlippageBps,
  fetchSendQuote,
  isQuoteExpired,
  parseQuoteResponse,
} from "../services/send-quote";
import { canContinueToWallet } from "../src/components/send/SendQuotePanel";

const body = (over: any = {}) => ({
  quoteId: "q1",
  expiresAt: new Date(Date.now() + 60000).toISOString(),
  maxSlippageBps: 50,
  paths: [{ sourceAsset: "XLM", sourceAmount: "10", sourceAmountWithSlippage: "10.05", rateDescription: "1 XLM = 0.1 USDC", feeBreakdown: { networkFee: "0.00001" } }],
  ...over,
});

describe("send quote", () => {
  it("does not fabricate fee or reserve when absent", () => {
    const q = parseQuoteResponse(body({ paths: [{ ...body().paths[0], feeBreakdown: {} }] }));
    expect(q.networkFee).toBeNull();
    expect(q.accountReserve).toBeNull();
  });
  it("rejects incomplete responses", () => {
    expect(() => parseQuoteResponse({})).toThrow();
  });
  it("validates slippage boundaries", () => {
    expect(clampSlippageBps("0")).toBeNull();
    expect(clampSlippageBps("501")).toBeNull();
    expect(clampSlippageBps("1.5")).toBeNull();
    expect(clampSlippageBps("500")).toBe(500);
  });
  it("blocks continue when expired, infeasible, or unverified unacknowledged", () => {
    const q = parseQuoteResponse(body());
    const t = Date.now();
    expect(canContinueToWallet(q, t, false, true)).toBe(true);
    expect(canContinueToWallet(q, q.expiresAtMs + 1, false, true)).toBe(false);
    expect(isQuoteExpired(q.expiresAtMs, q.expiresAtMs)).toBe(true);
    expect(canContinueToWallet(q, t, false, false)).toBe(false);
    expect(canContinueToWallet(q, t, true, false)).toBe(true);
    expect(canContinueToWallet({ ...q, preflightFeasible: false }, t, true, true)).toBe(false);
  });
  it("throws on non-2xx", async () => {
    const f = jest.fn().mockResolvedValue({ ok: false, status: 503 });
    await expect(
      fetchSendQuote({ apiUrl: "x", destinationAsset: { code: "XLM" }, destinationAmount: "1", sourceAssets: [], maxSlippageBps: 50 }, f as any),
    ).rejects.toThrow(/503/);
  });
});
