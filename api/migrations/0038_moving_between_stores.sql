-- A file that moved keeps its old copy until every database backup from before the move is gone.
ALTER TABLE placement ADD COLUMN retire_after timestamptz;
CREATE INDEX placement_retire_after ON placement (retire_after) WHERE retire_after IS NOT NULL;
CREATE INDEX placement_by_content ON placement (scope_id, content_id);

-- The same for previews, which have one row and keep their name in every store.
CREATE TABLE preview_old_copy (
  account_id text NOT NULL REFERENCES provider_account (id),
  locator text NOT NULL,
  retire_after timestamptz NOT NULL,
  PRIMARY KEY (account_id, locator)
);

-- Files and previews that could not be moved or copied, and when to try again.
CREATE TABLE storage_problem (
  scope_id uuid NOT NULL,
  id uuid NOT NULL,
  reason text NOT NULL,
  attempts integer NOT NULL DEFAULT 1,
  next_attempt_at timestamptz NOT NULL,
  PRIMARY KEY (scope_id, id)
);
