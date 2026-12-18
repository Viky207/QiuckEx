/** Outcome classification for offline-queue replay failures. */
export type QueueFailureKind = "transient" | "terminal" | "auth" | "conflict";

export const MAX_QUEUE_ITEMS = 100;

export function generateIdempotencyKey(): string {
  const hex = () => Math.floor(Math.random() * 16).toString(16);
  const tpl = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx";
  return tpl.replace(/[xy]/g, (c) =>
    c === "x" ? hex() : ((Math.floor(Math.random() * 4) + 8).toString(16)),
  );
}

export function extractStatus(error: any): number | undefined {
  const s = error?.status ?? error?.statusCode ?? error?.response?.status;
  return typeof s === "number" ? s : undefined;
}

export function classifyQueueError(error: any): QueueFailureKind {
  const status = extractStatus(error);
  if (status === undefined) return "transient"; // offline / timeout / unknown
  if (status === 401) return "auth";
  if (status === 409) return "conflict";
  if ([400, 403, 404, 422].includes(status)) return "terminal";
  return "transient"; // 5xx, 408, 429, etc.
}

/** Exponential backoff with +/-25% jitter, capped at 60s. */
export function backoffDelayMs(attempts: number, rand: () => number = Math.random): number {
  const base = Math.min(60000, Math.pow(2, attempts) * 1000);
  return Math.round(base * (0.75 + rand() * 0.5));
}
