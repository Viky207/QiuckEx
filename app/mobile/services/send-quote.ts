/**
 * Live path-payment quote client for the SendWizard (POST /stellar/quote).
 * Never fabricates fees or reserves: absent fields surface as null and the UI
 * renders "Not provided by simulation" (docs/PAYMENT-REVIEW-COST-DISCLOSURE.md).
 */
export interface QuoteAssetRef {
  code: string;
  issuer?: string;
}

export interface QuoteRequest {
  apiUrl: string;
  destinationAsset: QuoteAssetRef;
  destinationAmount: string;
  sourceAssets: QuoteAssetRef[];
  maxSlippageBps: number;
}

export interface QuoteDisclosure {
  quoteId: string;
  expiresAtMs: number;
  maxSlippageBps: number;
  sourceAsset: string;
  sourceAmount: string;
  sourceAmountWithSlippage: string;
  rateDescription: string;
  /** null => "Not provided by simulation" */
  networkFee: string | null;
  accountReserve: string | null;
  preflightFeasible: boolean | null;
  preflightError?: string;
}

export const MIN_SLIPPAGE_BPS = 1;
export const MAX_SLIPPAGE_BPS = 500;
export const DEFAULT_SLIPPAGE_BPS = 50;

export function clampSlippageBps(input: string | number): number | null {
  const n = typeof input === "number" ? input : Number(input);
  if (!Number.isFinite(n) || !Number.isInteger(n)) return null;
  if (n < MIN_SLIPPAGE_BPS || n > MAX_SLIPPAGE_BPS) return null;
  return n;
}

export function isQuoteExpired(expiresAtMs: number, now = Date.now()): boolean {
  return now >= expiresAtMs;
}

export function secondsRemaining(expiresAtMs: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((expiresAtMs - now) / 1000));
}

export function parseQuoteResponse(body: any): QuoteDisclosure {
  const path = body?.paths?.[0];
  const expiresAtMs = Date.parse(body?.expiresAt);
  if (!body?.quoteId || !path || Number.isNaN(expiresAtMs)) {
    throw new Error("Quote response was incomplete");
  }
  const fee = path.feeBreakdown?.networkFee;
  const reserve = body?.simulation?.accountReserve ?? body?.accountReserve;
  return {
    quoteId: String(body.quoteId),
    expiresAtMs,
    maxSlippageBps: Number(body.maxSlippageBps),
    sourceAsset: String(path.sourceAsset),
    sourceAmount: String(path.sourceAmount),
    sourceAmountWithSlippage: String(path.sourceAmountWithSlippage),
    rateDescription: String(path.rateDescription ?? ""),
    networkFee: fee !== undefined && fee !== null && fee !== "" ? String(fee) : null,
    accountReserve:
      reserve !== undefined && reserve !== null && reserve !== "" ? String(reserve) : null,
    preflightFeasible: body.preflight ? Boolean(body.preflight.feasible) : null,
    preflightError: body.preflight?.error,
  };
}

export async function fetchSendQuote(
  req: QuoteRequest,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<QuoteDisclosure> {
  const res = await fetchImpl(`${req.apiUrl}/stellar/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      destinationAsset: req.destinationAsset,
      destinationAmount: req.destinationAmount,
      sourceAssets: req.sourceAssets,
      maxSlippageBps: req.maxSlippageBps,
      preflight: true,
    }),
  });
  if (!res.ok) throw new Error(`Quote failed (HTTP ${res.status})`);
  return parseQuoteResponse(await res.json());
}
