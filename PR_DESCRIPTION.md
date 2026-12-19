Closes #752
Closes #753
Closes #754
Closes #755

## Summary

Implements the four backend hardening issues in `app/backend`, one commit per issue. Nothing has been built, tested or migrated yet; see "Not done" below.

## #752 Bulk operations: idempotency and resumable retry

- Each row gets a deterministic idempotency key, `SHA256(batchId || rowIndex || normalizedRow)`, stored on `bulk_operation_items`.
- Batch status now uses `partial_failed` (replaces `completed_with_errors`).
- New endpoint `POST /links/bulk/:batchId/retry-failed` re-queues only failed rows. Succeeded rows are never reprocessed.
- Resumption: rows left in `processing` return to `pending`, and counters are rebuilt from the items table.
- Failed rows carry a stable error code and row number.
- CSV formula-injection guard: leading `=`, `+`, `-`, `@` are neutralised in `memo` and `label` before storage.
- Batch cap of 5000 rows.
- Migration `20261101000000_bulk_operation_row_idempotency.sql` (with rollback).

## #753 Soroban RPC: resource padding and restore handling

- Configurable padding (`SOROBAN_RESOURCE_PADDING_PCT`, default 15, hard ceiling 25) on instructions, write bytes and resource fee.
- Padding is clamped to network maximums and never drops below the simulated estimate.
- `RESTORE_REQUIRED` responses include a structured `restoreRequired` block (restore footprint and fee).
- New metrics: `quickex_soroban_simulation_duration_seconds`, `quickex_soroban_restore_required_total`.

## #754 API keys: lookup, hashing and abuse signals

- New keys: `qx_live_` / `qx_test_` plus an 8-character public id, used for an indexed prefix lookup.
- New keys store a salted scrypt digest, compared with `crypto.timingSafeEqual`. Existing bcrypt keys still verify.
- Network isolation: `qx_test_` keys are rejected on mainnet and `qx_live_` keys on testnet, both returning 401.
- `api_key` abuse signals fire on repeated 403 scope denials, request bursts, and use from many distinct IPs.
- The `ApiKeysService` constructor takes two new optional dependencies (`ConfigService`, `AbuseSignalService`).

## #755 Supabase: query budgets and telemetry

- Per-workload timeouts that abort cleanly: public read 2s, analytics 10s, reconciliation 20s, other 15s.
- Budget aborts and PostgreSQL `statement_timeout` (57014) return 503 `DB_QUERY_TIMEOUT`.
- New metrics: `quickex_db_query_duration_seconds{module,operation}`, `quickex_db_query_timeouts_total`, `quickex_db_pool_saturation_total`.
- Slow queries (≥500 ms) log module, operation and duration only, never URLs, SQL or parameters.
- Budgets are applied to the analytics, reconciliation and payment-link status controllers.

## Not done / needs follow-up

- Not built, linted or tested, per request. Unit and integration tests named in the issues (`payment-journey.int.spec.ts`, bulk-operation integration, api-key unit tests) are not written.
- #752: no executor is registered for bulk operations yet, so retry has nothing to re-run until one exists. The issue describes a CSV payment-link flow that is not in the repo; this builds on the generic bulk-operations queue.
- #754: `qx_live_` keys stop working on testnet deployments (and `qx_test_` on mainnet). Check existing keys before deploying. Abuse counters are per instance.
- #755: timeouts abort on the client side only. `statement_timeout` is not set at the database role level, so server-side queries may keep running after the client gives up.
- The migration has not been applied to any database.
