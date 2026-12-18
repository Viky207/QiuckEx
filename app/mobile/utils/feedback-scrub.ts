import { redactFeedbackText } from "./feedback-redaction";

const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*\b/g;
// Raw transaction envelopes: long base64 blobs starting with the XDR "AAAA" header.
const XDR = /\bAAAA[A-Za-z0-9+/]{80,}={0,2}/g;

/** Feedback text scrubber: Stellar keys/PII plus bearer tokens, JWTs and raw XDR. */
export function scrubFeedbackSecrets(text: string): string {
  if (!text) return text;
  const stripped = text
    .replace(BEARER, "Bearer [REDACTED_TOKEN]")
    .replace(JWT, "[REDACTED_JWT]")
    .replace(XDR, "[REDACTED_XDR]");
  return redactFeedbackText(stripped);
}
