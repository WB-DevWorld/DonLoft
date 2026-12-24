-- Files handed to connected apps (docs/31-apps.md). A person lets one app download one version of
-- one file until a date. The row stays after it ends, so the Apps page can show what was handed over.
CREATE TABLE file_handoff (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL,
  version_id uuid NOT NULL,
  -- The app, by its own storage scope.
  app_scope_id uuid NOT NULL REFERENCES connected_app (scope_id),
  -- What the person told the app it is for.
  note text CHECK (length(note) BETWEEN 1 AND 160),
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  -- When the app first asked for the contents.
  fetched_at timestamptz,
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, file_id) REFERENCES entry (scope_id, id),
  FOREIGN KEY (scope_id, file_id, version_id) REFERENCES file_version (scope_id, file_id, id)
);
CREATE INDEX file_handoff_by_file ON file_handoff (scope_id, file_id) WHERE ended_at IS NULL;
CREATE INDEX file_handoff_recent ON file_handoff (scope_id, created_at DESC, id DESC);
CREATE INDEX file_handoff_by_app ON file_handoff (app_scope_id, created_at, id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX file_handoff_one_active ON file_handoff (scope_id, version_id, app_scope_id) WHERE ended_at IS NULL;
