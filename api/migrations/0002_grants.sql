-- Named sharing: one person gets one pinned version of one file (docs/05 "Named recipient",
-- docs/07 access_grant). Review links and publications come later, behind their own routes.

CREATE TABLE access_grant (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL,
  version_id uuid NOT NULL,
  principal_id uuid NOT NULL REFERENCES principal (id),
  role text NOT NULL CHECK (role IN ('viewer', 'downloader')),
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, file_id, version_id) REFERENCES file_version (scope_id, file_id, id),
  CHECK (principal_id <> created_by),
  CHECK (expires_at IS NULL OR expires_at > created_at)
);
CREATE INDEX access_grant_active_by_principal ON access_grant (principal_id, created_at) WHERE revoked_at IS NULL;
CREATE INDEX access_grant_by_file ON access_grant (scope_id, file_id);
-- One live grant per person and version; a new role replaces the old grant.
CREATE UNIQUE INDEX access_grant_one_active ON access_grant (scope_id, file_id, version_id, principal_id)
  WHERE revoked_at IS NULL;

CREATE TABLE withdrawal (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  target_id uuid NOT NULL,
  generation bigint NOT NULL,
  blocked_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL CHECK (state IN ('pending', 'partial', 'complete')),
  PRIMARY KEY (scope_id, id),
  UNIQUE (scope_id, target_id, generation)
);
