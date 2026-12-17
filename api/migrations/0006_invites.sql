-- Sharing with someone who may not use DonLoft yet: the owner gets a secret link for one person.
-- Whoever signs in with that link becomes the grant's recipient, once. The label (an email or a
-- name) is only what the owner typed to remember who it was for; it never identifies anyone.
CREATE TABLE access_invite (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL,
  version_id uuid NOT NULL,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 254),
  role text NOT NULL CHECK (role IN ('viewer', 'downloader')),
  token_digest bytea NOT NULL UNIQUE CHECK (length(token_digest) = 32),
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  claimed_by uuid REFERENCES principal (id),
  claimed_at timestamptz,
  grant_id uuid,
  revoked_at timestamptz,
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, file_id, version_id) REFERENCES file_version (scope_id, file_id, id),
  CHECK ((claimed_by IS NULL) = (claimed_at IS NULL)),
  CHECK (expires_at > created_at)
);
CREATE INDEX access_invite_by_file ON access_invite (scope_id, file_id);
