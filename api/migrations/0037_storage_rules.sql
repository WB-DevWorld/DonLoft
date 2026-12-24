-- Several storage providers at once (docs/ops/storage.md). An ordered list of rules says where a
-- file belongs; the first that fits wins and a file that fits none belongs in the main store.
CREATE TABLE storage_rule (
  id uuid PRIMARY KEY,
  position integer NOT NULL UNIQUE DEFERRABLE INITIALLY DEFERRED,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  -- Provider account IDs from the server's settings. A rule whose store is not set up is passed over.
  account_id text NOT NULL,
  second_account_id text,
  what text NOT NULL CHECK (what IN ('files', 'previews')),
  -- Conditions; null means any.
  scope_id uuid REFERENCES storage_scope (id),
  scope_kind text,
  plan_id uuid REFERENCES plan (id),
  media text CHECK (media IN ('image', 'video', 'audio', 'other')),
  min_bytes bigint CHECK (min_bytes > 0),
  state text CHECK (state IN ('current', 'old', 'trash')),
  public boolean NOT NULL DEFAULT false,
  min_age_days integer CHECK (min_age_days > 0),
  CHECK (second_account_id IS DISTINCT FROM account_id),
  -- Previews can be made again, and have no versions or kinds of their own.
  CHECK (what = 'files' OR (second_account_id IS NULL AND media IS NULL AND min_bytes IS NULL
    AND state IS NULL AND NOT public AND min_age_days IS NULL))
);

-- One row. Rules apply to new files at once; files already stored follow only while `moving` is on.
CREATE TABLE storage_setting (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  moving boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1,
  -- Nothing was left to do at the last look; the next look is due then.
  next_look_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO storage_setting DEFAULT VALUES;
