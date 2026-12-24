-- What the daily comparison of storage with DonLoft's records found last (src/inventory.ts). Counts
-- only; nothing is deleted because of them.
CREATE TABLE storage_report (
  account_id text PRIMARY KEY,
  at timestamptz NOT NULL,
  counts jsonb NOT NULL
);
CREATE INDEX rendition_by_locator ON rendition (locator);
