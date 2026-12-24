import {
  TransactionBuilder,
  Operation,
  Networks,
  Asset,
  BASE_FEE,
  Account,
} from "stellar-sdk";
import type { PathPreviewRow } from "./link-metadata";

/** Explicit asset identity. Non-native assets must carry an issuer. */
export interface AssetRef {
  code: string;
  /** Required for every asset except native XLM. */
  issuer?: string;
}

export interface VerifiedAssetMeta {
  code: string;
  issuer: string;
}

export interface PathPaymentOptions {
  sourceAsset: AssetRef;
  /** Previewed source amount; used as the base for the sendMax slippage bound. */
  sourceAmount: string;
  destinationAsset: AssetRef;
  destinationAmount: string;
  destinationAccount: string;
  /** Intermediate hops from the selected path preview route, in order. */
  path?: AssetRef[];
  /** Maximum tolerated slippage in basis points over sourceAmount (0..1000). Required. */
  slippageBps: number;
  memo?: string;
  memoType?: string;
  network?: "public" | "testnet";
}

export interface PathPaymentRoute {
  path: string[];
}

const MAX_SLIPPAGE_BPS = 1000;
const TX_TIMEOUT_SECONDS = 300;
const STELLAR_ACCOUNT_RE = /^G[A-Z2-7]{55}$/;

/**
 * Turns an explicit { code, issuer } pair into a Stellar Asset.
 * Rejects ambiguous non-native codes (no issuer) and issuers on native XLM.
 */
export function toStellarAsset(ref: AssetRef): Asset {
  if (!ref || typeof ref.code !== 'string' || !ref.code) {
    throw new Error('Asset code is required');
  }
  if (ref.code === 'XLM') {
    if (ref.issuer) throw new Error('Native XLM must not specify an issuer');
    return Asset.native();
  }
  if (!ref.issuer || !STELLAR_ACCOUNT_RE.test(ref.issuer)) {
    throw new Error(`Asset ${ref.code} requires a valid issuer; refusing to guess`);
  }
  return new Asset(ref.code, ref.issuer);
}

/**
 * Resolves a code to an issuer strictly from backend verified-asset metadata.
 * Throws when the code is unknown or maps to multiple issuers (caller must pick one).
 */
export function resolveAssetFromVerified(
  code: string,
  verified: VerifiedAssetMeta[],
  issuer?: string,
): AssetRef {
  if (code === 'XLM') return { code };
  const matches = verified.filter(
    (a) => a.code === code && (issuer === undefined || a.issuer === issuer),
  );
  if (matches.length === 0) throw new Error(`Asset ${code} is not in the verified asset list`);
  if (matches.length > 1) throw new Error(`Asset code ${code} is ambiguous; specify an issuer`);
  return { code, issuer: matches[0].issuer };
}

/** Upper bound for what the sender may spend: sourceAmount * (1 + bps/10000), 7dp. */
export function computeSendMax(sourceAmount: string, slippageBps: number): string {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > MAX_SLIPPAGE_BPS) {
    throw new Error(`slippageBps must be an integer between 0 and ${MAX_SLIPPAGE_BPS}`);
  }
  const src = Number(sourceAmount);
  if (!Number.isFinite(src) || src <= 0) throw new Error('sourceAmount must be a positive number');
  // Round up so the bound is never tighter than requested.
  const stroops = Math.ceil(src * 1e7 * (1 + slippageBps / 10000));
  return (stroops / 1e7).toFixed(7);
}

/**
 * Builds a PathPaymentStrictReceive operation from explicit assets, the
 * previewed hops, and a bounded sendMax.
 */
export function buildPathPaymentOperation(
  options: PathPaymentOptions,
): ReturnType<typeof Operation.pathPaymentStrictReceive> {
  return Operation.pathPaymentStrictReceive({
    destination: options.destinationAccount,
    destAmount: options.destinationAmount,
    destAsset: toStellarAsset(options.destinationAsset),
    sendMax: computeSendMax(options.sourceAmount, options.slippageBps),
    sendAsset: toStellarAsset(options.sourceAsset),
    path: (options.path ?? []).map(toStellarAsset),
  });
}

/**
 * Builds an UNSIGNED path payment transaction and returns its base64 XDR.
 * Signing is delegated to an external wallet (WalletConnect/Freighter/Lobstr)
 * or an OS-backed signer; this module never accepts or handles secret keys.
 */
export function buildUnsignedPathPaymentXdr(
  userAccount: { accountId: string; sequenceNumber: string | number },
  options: PathPaymentOptions,
): string {
  const networkPassphrase =
    options.network === "public" ? Networks.PUBLIC : Networks.TESTNET;

  const transaction = new TransactionBuilder(
    new Account(userAccount.accountId, String(userAccount.sequenceNumber)),
    { fee: String(BASE_FEE), networkPassphrase },
  )
    .addOperation(buildPathPaymentOperation(options))
    .setTimeout(TX_TIMEOUT_SECONDS)
    .build();

  return transaction.toEnvelope().toXDR('base64');
}

/**
 * Formats a swap path display string for UI.
 * Example: "USDC → XLM → USD"
 */
export function formatSwapPathDisplay(path: string[]): string {
  if (path.length === 0) {
    return "Direct";
  }
  return path.join(" → ");
}

/**
 * Calculates the effective exchange rate from a path payment.
 */
export function calculateExchangeRate(
  sourceAmount: string,
  destinationAmount: string,
): number {
  const src = parseFloat(sourceAmount);
  const dst = parseFloat(destinationAmount);

  if (!Number.isFinite(src) || !Number.isFinite(dst) || src === 0) {
    return 0;
  }

  return dst / src;
}

/**
 * Calculates estimated slippage (spread) from a path payment.
 * Slippage occurs when intermediary hops convert between assets.
 */
export function calculateSlippage(
  sourceAmount: string,
  destinationAmount: string,
  hopCount: number,
): number {
  if (hopCount === 0) {
    return 0; // No slippage on direct payments
  }

  const src = parseFloat(sourceAmount);
  const dst = parseFloat(destinationAmount);

  if (!Number.isFinite(src) || !Number.isFinite(dst) || src === 0) {
    return 0;
  }

  // Estimate base slippage: 0.1% per hop (typical Stellar spread)
  const estimatedBaseSlippage = hopCount * 0.001;

  return Math.min(estimatedBaseSlippage, 0.05); // Cap at 5%
}
