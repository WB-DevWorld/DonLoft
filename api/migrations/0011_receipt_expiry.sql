-- Idempotency receipts are kept 24 hours (src/idempotency.ts); the sweep deletes expired ones by
-- this index instead of scanning the whole table.
CREATE INDEX command_receipt_expires_idx ON command_receipt (expires_at);
