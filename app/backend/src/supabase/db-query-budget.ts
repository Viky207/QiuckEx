import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Timeout ceilings per workload. Public read paths get the tightest bound so that
 * heavy analytics or reconciliation work cannot stall payment-link lookups.
 */
export const DB_QUERY_TIMEOUT_MS = {
  public_read: 2_000,
  analytics: 10_000,
  reconciliation: 20_000,
  default: 15_000,
} as const;

export type DbQueryProfile = keyof typeof DB_QUERY_TIMEOUT_MS;

export interface DbQueryBudget {
  module: string;
  operation: string;
  profile: DbQueryProfile;
  timeoutMs: number;
}

/** Queries slower than this are logged as structured warnings (no SQL or parameters). */
export const SLOW_QUERY_THRESHOLD_MS = 500;

export const dbQueryBudgetStore = new AsyncLocalStorage<DbQueryBudget>();

export function budgetFor(module: string, operation: string, profile: DbQueryProfile): DbQueryBudget {
  return { module, operation, profile, timeoutMs: DB_QUERY_TIMEOUT_MS[profile] };
}

const UNSCOPED_BUDGET = budgetFor('unscoped', 'unknown', 'default');

export function currentDbQueryBudget(): DbQueryBudget {
  return dbQueryBudgetStore.getStore() ?? UNSCOPED_BUDGET;
}
