import { Asset, Operation, TransactionBuilder, Networks } from 'stellar-sdk';
import * as mod from '../services/path-payment';
import {
  buildPathPaymentOperation,
  buildUnsignedPathPaymentXdr,
  computeSendMax,
  resolveAssetFromVerified,
  toStellarAsset,
} from '../services/path-payment';

const ISSUER_A = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const ISSUER_B = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const DEST = 'GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37';
const base = {
  sourceAsset: { code: 'USDC', issuer: ISSUER_A },
  sourceAmount: '10',
  destinationAsset: { code: 'XLM' },
  destinationAmount: '50',
  destinationAccount: DEST,
  slippageBps: 100,
};

describe('path-payment', () => {
  it('exposes no secret-key signing API', () => {
    expect(Object.keys(mod)).not.toContain('buildPathPaymentTransaction');
    expect(mod.buildUnsignedPathPaymentXdr.length).toBe(2);
  });

  it('rejects non-native assets without an issuer', () => {
    expect(() => toStellarAsset({ code: 'USDC' })).toThrow(/issuer/);
    expect(() => toStellarAsset({ code: 'XLM', issuer: ISSUER_A })).toThrow();
  });

  it('keeps same-code assets with different issuers distinct', () => {
    const a = toStellarAsset({ code: 'USDC', issuer: ISSUER_A });
    const b = toStellarAsset({ code: 'USDC', issuer: ISSUER_B });
    expect(a.equals(b)).toBe(false);
  });

  it('resolves issuers only from verified metadata and rejects ambiguity', () => {
    const verified = [{ code: 'USDC', issuer: ISSUER_A }, { code: 'USDC', issuer: ISSUER_B }];
    expect(() => resolveAssetFromVerified('USDC', verified)).toThrow(/ambiguous/);
    expect(resolveAssetFromVerified('USDC', verified, ISSUER_B).issuer).toBe(ISSUER_B);
    expect(() => resolveAssetFromVerified('EURC', verified)).toThrow(/verified/);
  });

  it('enforces slippage bounds on sendMax', () => {
    expect(computeSendMax('10', 100)).toBe('10.1000000');
    expect(() => computeSendMax('10', -1)).toThrow();
    expect(() => computeSendMax('10', 1001)).toThrow();
    expect(() => computeSendMax('0', 10)).toThrow();
  });

  it('includes previewed hops in the XDR operation and bounds time', () => {
    const hop = { code: 'EURC', issuer: ISSUER_B };
    const xdr = buildUnsignedPathPaymentXdr({ accountId: DEST, sequenceNumber: '1' }, { ...base, path: [hop] });
    const tx: any = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
    expect(tx.signatures).toHaveLength(0);
    expect(tx.operations[0].path[0].code).toBe('EURC');
    expect(tx.operations[0].path[0].issuer).toBe(ISSUER_B);
    expect(tx.operations[0].sendMax).toBe('10.1000000');
    expect(Number(tx.timeBounds.maxTime)).toBeGreaterThan(0);
  });

  it('operation builder uses the explicit issuers', () => {
    const op: any = buildPathPaymentOperation(base);
    expect(op.type).toBe('pathPaymentStrictReceive');
    expect(op.sendAsset.issuer).toBe(ISSUER_A);
  });
});
