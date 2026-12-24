-- The last check of each store: a small object written, read back and deleted (src/store-health.ts).
CREATE TABLE storage_health (
  account_id text PRIMARY KEY,
  checked_at timestamptz NOT NULL,
  -- Failed checks in a row, and since when.
  failures integer NOT NULL DEFAULT 0,
  failing_since timestamptz,
  last_ok_at timestamptz,
  milliseconds integer,
  last_error text
);
