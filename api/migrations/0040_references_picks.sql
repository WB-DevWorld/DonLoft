-- What apps use files for, and asking a person for a file (docs/31-apps.md).

-- The app's own site. People are sent back only there, and links to an app's records stay on it.
ALTER TABLE connected_app ADD COLUMN website text CHECK (length(website) BETWEEN 1 AND 300);

-- A question an app put to a person: "choose a file for this". Answered by one handoff.
CREATE TABLE file_pick (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_scope_id uuid NOT NULL REFERENCES connected_app (scope_id),
  note text CHECK (length(note) BETWEEN 1 AND 160),
  days smallint NOT NULL DEFAULT 7 CHECK (days IN (1, 7, 30, 90)),
  -- Kinds of file it takes, such as image/* or application/pdf. Empty means any.
  accept text[] NOT NULL DEFAULT '{}',
  -- The app's record the file is for, as in file_reference; null when it gave none.
  record jsonb,
  return_url text CHECK (length(return_url) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  handoff_scope_id uuid,
  handoff_id uuid,
  FOREIGN KEY (handoff_scope_id, handoff_id) REFERENCES file_handoff (scope_id, id),
  CHECK ((handoff_scope_id IS NULL) = (handoff_id IS NULL))
);
CREATE INDEX file_pick_old ON file_pick (expires_at);

-- An app's note that one of its records uses a file: one of its own, or one a person handed to it. The
-- app owns the record; DonLoft keeps only its name for it.
CREATE TABLE file_reference (
  app_scope_id uuid NOT NULL REFERENCES connected_app (scope_id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  record_type text NOT NULL CHECK (length(record_type) BETWEEN 1 AND 40),
  record_id text NOT NULL CHECK (length(record_id) BETWEEN 1 AND 200),
  purpose text NOT NULL DEFAULT '' CHECK (length(purpose) <= 80),
  -- What people see: the record's name and its page on the app's site.
  label text CHECK (length(label) BETWEEN 1 AND 160),
  url text CHECK (length(url) BETWEEN 1 AND 2000),
  file_id uuid,
  version_id uuid,
  handoff_scope_id uuid,
  handoff_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (app_scope_id, id),
  FOREIGN KEY (app_scope_id, file_id) REFERENCES entry (scope_id, id),
  FOREIGN KEY (app_scope_id, file_id, version_id) REFERENCES file_version (scope_id, file_id, id),
  FOREIGN KEY (handoff_scope_id, handoff_id) REFERENCES file_handoff (scope_id, id),
  CHECK ((file_id IS NULL) <> (handoff_id IS NULL)),
  CHECK ((handoff_scope_id IS NULL) = (handoff_id IS NULL)),
  CHECK (version_id IS NULL OR file_id IS NOT NULL)
);
CREATE UNIQUE INDEX file_reference_once ON file_reference (app_scope_id, record_type, record_id, purpose,
  coalesce(file_id, handoff_id), coalesce(version_id, '00000000-0000-0000-0000-000000000000'));
CREATE INDEX file_reference_by_file ON file_reference (app_scope_id, file_id) WHERE file_id IS NOT NULL;
CREATE INDEX file_reference_by_handoff ON file_reference (handoff_scope_id, handoff_id) WHERE handoff_id IS NOT NULL;
CREATE INDEX file_reference_recent ON file_reference (app_scope_id, created_at, id);
