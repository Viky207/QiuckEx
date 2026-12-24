-- Rollback for: 20261101000000_bulk_operation_row_idempotency.sql

DROP INDEX IF EXISTS bulk_operation_items_failed_idx;
DROP INDEX IF EXISTS bulk_operation_items_idempotency_key_idx;
ALTER TABLE bulk_operation_items DROP CONSTRAINT IF EXISTS bulk_operation_items_idempotency_key_check;
ALTER TABLE bulk_operation_items DROP COLUMN IF EXISTS error_code;
ALTER TABLE bulk_operation_items DROP COLUMN IF EXISTS idempotency_key;
