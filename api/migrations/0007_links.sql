-- Links that work without signing in (docs/05 "Review link" and "Publication").
-- A review link is secret and time-limited; it shows a fixed version, the latest version, or
-- the file's current publication. A publication is the file's public page and pins one version.
-- One active link of each kind per file. Tokens are capability URLs the owner can copy again.
CREATE TABLE file_link (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('review', 'public')),
  token text NOT NULL UNIQUE CHECK (length(token) BETWEEN 16 AND 64),
  mode text NOT NULL CHECK (mode IN ('pinned', 'latest', 'approved')),
  version_id uuid,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  comments boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, file_id) REFERENCES entry (scope_id, id),
  FOREIGN KEY (scope_id, file_id, version_id) REFERENCES file_version (scope_id, file_id, id),
  CHECK ((mode = 'pinned') = (version_id IS NOT NULL)),
  CHECK (kind = 'review' OR (mode = 'pinned' AND expires_at IS NULL)),
  CHECK (kind = 'public' OR expires_at IS NOT NULL)
);
CREATE UNIQUE INDEX file_link_one_active ON file_link (scope_id, file_id, kind) WHERE revoked_at IS NULL;
