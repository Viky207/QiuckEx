import { guardPaymentLink } from '../utils/payment-link-guard';

const ISSUER = 'G' + 'A'.repeat(55);
const ok = 'https://quickex.to/alice?amount=10&asset=XLM';

describe('guardPaymentLink adversarial vectors', () => {
  it('accepts a valid link and always requires review', () => {
    const r = guardPaymentLink(ok);
    expect(r.valid).toBe(true);
    if (r.valid) expect(r.requiresReview).toBe(true);
  });
  it('rejects javascript: scheme', () => {
    expect(guardPaymentLink('javascript:alert(1)')).toMatchObject({ valid: false, code: 'BAD_SCHEME' });
  });
  it('rejects non-allowlisted host', () => {
    expect(guardPaymentLink('https://quickex.evil.com/alice?amount=1')).toMatchObject({ code: 'BAD_HOST' });
  });
  it('rejects more than 7 decimals and non-numeric amounts', () => {
    expect(guardPaymentLink('https://quickex.to/alice?amount=1.12345678')).toMatchObject({ code: 'BAD_AMOUNT' });
    expect(guardPaymentLink('https://quickex.to/alice?amount=1e9')).toMatchObject({ code: 'BAD_AMOUNT' });
  });
  it('rejects oversized amounts via core parser', () => {
    expect(guardPaymentLink('https://quickex.to/alice?amount=99999999').valid).toBe(false);
  });
  it('rejects memo over 28 bytes (multibyte)', () => {
    const memo = encodeURIComponent('é'.repeat(15));
    expect(guardPaymentLink(`https://quickex.to/alice?amount=1&memo=${memo}`)).toMatchObject({ code: 'MEMO_TOO_LONG_BYTES' });
  });
  it('rejects Unicode lookalike usernames', () => {
    expect(guardPaymentLink('quickex://%D0%B0lice?amount=1')).toMatchObject({ code: 'MIXED_SCRIPT' });
  });
  it('rejects non-native asset without issuer or with bad issuer', () => {
    expect(guardPaymentLink('https://quickex.to/alice?amount=1&asset=USDC')).toMatchObject({ code: 'MISSING_ISSUER' });
    expect(guardPaymentLink('https://quickex.to/alice?amount=1&asset=USDC&issuer=nope')).toMatchObject({ code: 'BAD_ISSUER' });
  });
  it('accepts USDC with a well-formed issuer', () => {
    expect(guardPaymentLink(`https://quickex.to/alice?amount=1&asset=USDC&issuer=${ISSUER}`).valid).toBe(true);
  });
  it('rejects wrong network', () => {
    expect(guardPaymentLink(`${ok}&network=testnet`, 'mainnet')).toMatchObject({ code: 'WRONG_NETWORK' });
  });
  it('strips unexpected query parameters', () => {
    const r = guardPaymentLink(`${ok}&evil=1`);
    expect(r.valid && r.sanitizedUrl.includes('evil')).toBe(false);
  });
});
