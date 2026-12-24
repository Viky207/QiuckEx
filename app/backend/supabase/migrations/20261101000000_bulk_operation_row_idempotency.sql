-- Per-row idempotency keys, stable error codes and resumable partial-failure state
-- for bulk operations (issue #752).

ALTER TABLE bulk_operation_items
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS error_code TEXT;

ALTER TABLE bulk_operation_items
  ADD CONSTRAINT bulk_operation_items_idempotency_key_check
  CHECK (idempotency_key IS NULL OR idempotency_key ~ '^[a-f0-9]{64}$');

CREATE UNIQUE INDEX IF NOT EXISTS bulk_operation_items_idempotency_key_idx
  ON bulk_operation_items(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS bulk_operation_items_failed_idx
  ON bulk_operation_items(operation_id, item_index) WHERE status = 'failed';
