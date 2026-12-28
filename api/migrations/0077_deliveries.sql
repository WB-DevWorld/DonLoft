-- Several files, or a folder, in one link that opens without an account (docs/35-deliveries.md).
-- A delivery fixes the exact version of each file when it is sent: a newer version, a new name or a
-- file added to the folder later never changes what the other side sees.
CREATE TABLE delivery (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  -- The address, which the sender can copy again, as in file_link.
  token text NOT NULL UNIQUE CHECK (length(token) BETWEEN 16 AND 64),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 255),
  -- Shown to whoever opens it.
  message text CHECK (length(message) BETWEEN 1 AND 1000),
  -- As on file_link (migration 0052, src/linkpass.ts).
  password_hash text,
  pass_key text NOT NULL DEFAULT (gen_random_uuid()::text || gen_random_uuid()::text),
  max_downloads integer CHECK (max_downloads BETWEEN 1 AND 100000),
  -- One for each visitor and day, however many of the files they take.
  downloads integer NOT NULL DEFAULT 0 CHECK (downloads >= 0),
  last_download_at timestamptz,
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (scope_id, id)
);
CREATE INDEX delivery_recent ON delivery (scope_id, created_at DESC, id DESC);

CREATE TABLE delivery_item (
  scope_id uuid NOT NULL,
  delivery_id uuid NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  file_id uuid NOT NULL,
  version_id uuid NOT NULL,
  -- What the file was called when it was sent.
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 300),
  -- Where it was below the folder that was sent, such as 'Photos/Day 1'. Empty for a file on its own.
  folder text NOT NULL DEFAULT '',
  -- Taken out: moved to Trash, marked as sensitive, or closed to who sent it. It never comes back.
  removed_at timestamptz,
  PRIMARY KEY (scope_id, delivery_id, position),
  UNIQUE (scope_id, delivery_id, file_id),
  FOREIGN KEY (scope_id, delivery_id) REFERENCES delivery (scope_id, id),
  FOREIGN KEY (scope_id, file_id, version_id) REFERENCES file_version (scope_id, file_id, id)
);
CREATE INDEX delivery_item_file ON delivery_item (scope_id, file_id) WHERE removed_at IS NULL;

-- A delivery can be reported and blocked, itself or one file in it.
ALTER TABLE abuse_report DROP CONSTRAINT abuse_report_target_kind_check, DROP CONSTRAINT abuse_report_via_check;
ALTER TABLE abuse_report
  ADD CONSTRAINT abuse_report_target_kind_check CHECK (target_kind IN ('file', 'collection', 'request', 'delivery')),
  ADD CONSTRAINT abuse_report_via_check CHECK (via IN ('public', 'review', 'gallery', 'request', 'shared', 'delivery'));
ALTER TABLE takedown DROP CONSTRAINT takedown_target_kind_check;
ALTER TABLE takedown
  ADD CONSTRAINT takedown_target_kind_check CHECK (target_kind IN ('file', 'collection', 'request', 'delivery', 'workspace'));
