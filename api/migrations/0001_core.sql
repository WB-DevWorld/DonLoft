-- DonLoft core schema: identities, scopes, quota, file tree, versions, content and uploads.
-- Follows docs/07-data.md. Every scoped row carries scope_id, and scoped references use
-- composite foreign keys so an ID from another scope can never be linked by mistake.

CREATE TABLE principal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('person', 'workload')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  person_ref text UNIQUE,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'person' OR person_ref IS NOT NULL)
);

CREATE TABLE identity_link (
  principal_id uuid NOT NULL REFERENCES principal (id),
  issuer text NOT NULL,
  subject text NOT NULL,
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer, subject),
  UNIQUE (principal_id, issuer)
);

CREATE TABLE storage_scope (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('personal', 'organization', 'application')),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 256),
  owner_ref text NOT NULL,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'suspended', 'closed')),
  policy_generation bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX storage_scope_one_personal ON storage_scope (owner_ref)
  WHERE kind = 'personal' AND state = 'active';

CREATE TABLE scope_binding (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  principal_id uuid NOT NULL REFERENCES principal (id),
  role text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  PRIMARY KEY (scope_id, principal_id)
);
CREATE INDEX scope_binding_by_principal ON scope_binding (principal_id) WHERE status = 'active';

CREATE TABLE quota (
  scope_id uuid PRIMARY KEY REFERENCES storage_scope (id),
  limit_bytes bigint NOT NULL CHECK (limit_bytes >= 0),
  committed_bytes bigint NOT NULL DEFAULT 0 CHECK (committed_bytes >= 0),
  reserved_bytes bigint NOT NULL DEFAULT 0 CHECK (reserved_bytes >= 0),
  entitlement_revision bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE entry (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('file', 'folder')),
  parent_id uuid,
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 255),
  normalized_name text NOT NULL,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'trashed', 'purged')),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision >= 1),
  current_version_id uuid,
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  modified_at timestamptz NOT NULL DEFAULT now(),
  trashed_at timestamptz,
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, parent_id) REFERENCES entry (scope_id, id),
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK (kind = 'file' OR current_version_id IS NULL),
  CHECK ((state = 'trashed') = (trashed_at IS NOT NULL))
);
-- Active names are unique among siblings, case-insensitively; trashed siblings do not count.
CREATE UNIQUE INDEX entry_unique_root_name ON entry (scope_id, normalized_name)
  WHERE parent_id IS NULL AND state = 'active';
CREATE UNIQUE INDEX entry_unique_child_name ON entry (scope_id, parent_id, normalized_name)
  WHERE parent_id IS NOT NULL AND state = 'active';
CREATE INDEX entry_by_parent ON entry (scope_id, parent_id, state, normalized_name, id);

CREATE TABLE content (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  byte_length bigint NOT NULL CHECK (byte_length >= 0),
  sha256 bytea NOT NULL CHECK (length(sha256) = 32),
  media_type text NOT NULL DEFAULT 'application/octet-stream',
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, id)
);

CREATE TABLE file_version (
  scope_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL,
  sequence bigint NOT NULL CHECK (sequence >= 1),
  content_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  restored_from uuid,
  PRIMARY KEY (scope_id, id),
  UNIQUE (scope_id, file_id, sequence),
  UNIQUE (scope_id, file_id, id),
  FOREIGN KEY (scope_id, file_id) REFERENCES entry (scope_id, id),
  FOREIGN KEY (scope_id, content_id) REFERENCES content (scope_id, id),
  FOREIGN KEY (scope_id, file_id, restored_from) REFERENCES file_version (scope_id, file_id, id)
);
-- The current version must belong to the same file in the same scope.
ALTER TABLE entry ADD CONSTRAINT entry_current_version_same_file
  FOREIGN KEY (scope_id, id, current_version_id) REFERENCES file_version (scope_id, file_id, id)
  DEFERRABLE INITIALLY DEFERRED;

-- Retained content per file, for charging each distinct content once per file (docs/07 §3).
CREATE TABLE file_content_ref (
  scope_id uuid NOT NULL,
  file_id uuid NOT NULL,
  content_id uuid NOT NULL,
  ref_count bigint NOT NULL CHECK (ref_count >= 0),
  PRIMARY KEY (scope_id, file_id, content_id),
  FOREIGN KEY (scope_id, file_id) REFERENCES entry (scope_id, id),
  FOREIGN KEY (scope_id, content_id) REFERENCES content (scope_id, id)
);

-- Operator-only. Holds a reference to a secret, never the credential itself.
CREATE TABLE provider_account (
  id text PRIMARY KEY,
  adapter text NOT NULL,
  region text,
  secret_ref text,
  health text NOT NULL DEFAULT 'unknown',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE placement (
  scope_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  content_id uuid NOT NULL,
  account_id text NOT NULL REFERENCES provider_account (id),
  locator text NOT NULL,
  generation text NOT NULL DEFAULT '1',
  purpose text NOT NULL DEFAULT 'primary' CHECK (purpose IN ('primary', 'replica', 'staging')),
  status text NOT NULL CHECK (status IN ('pending', 'verified', 'retired')),
  preferred boolean NOT NULL DEFAULT false,
  verified_at timestamptz,
  PRIMARY KEY (scope_id, id),
  UNIQUE (account_id, locator, generation),
  FOREIGN KEY (scope_id, content_id) REFERENCES content (scope_id, id)
);
CREATE UNIQUE INDEX placement_one_preferred ON placement (scope_id, content_id)
  WHERE preferred AND status = 'verified';

CREATE TABLE upload (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES principal (id),
  file_id uuid NOT NULL,
  is_new_file boolean NOT NULL,
  expected_revision bigint,
  display_name text,
  parent_id uuid,
  declared_bytes bigint NOT NULL CHECK (declared_bytes >= 0),
  declared_sha256 bytea CHECK (declared_sha256 IS NULL OR length(declared_sha256) = 32),
  part_size bigint NOT NULL CHECK (part_size >= 1),
  part_count bigint NOT NULL CHECK (part_count >= 0),
  reserved_bytes bigint NOT NULL CHECK (reserved_bytes >= 0),
  stage text NOT NULL CHECK (stage IN ('created', 'uploading', 'verifying', 'scanning', 'ready',
    'rejected', 'expired', 'aborted', 'failed', 'conflict')),
  version_id uuid,
  reason_code text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, parent_id) REFERENCES entry (scope_id, id)
);
CREATE INDEX upload_unresolved_by_expiry ON upload (expires_at)
  WHERE stage IN ('created', 'uploading', 'verifying', 'scanning');

CREATE TABLE upload_part (
  scope_id uuid NOT NULL,
  upload_id uuid NOT NULL,
  index integer NOT NULL CHECK (index >= 1),
  byte_length bigint NOT NULL CHECK (byte_length >= 0),
  sha256 bytea NOT NULL CHECK (length(sha256) = 32),
  receipt text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, upload_id, index),
  FOREIGN KEY (scope_id, upload_id) REFERENCES upload (scope_id, id)
);

CREATE TABLE usage_entry (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  action text NOT NULL,
  operation_id uuid NOT NULL,
  logical_delta bigint NOT NULL DEFAULT 0,
  reserved_delta bigint NOT NULL DEFAULT 0,
  app_id text,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, id),
  UNIQUE (operation_id, action)
);

CREATE TABLE command_receipt (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  principal_id uuid NOT NULL REFERENCES principal (id),
  operation text NOT NULL,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 128),
  request_digest bytea NOT NULL,
  status_code integer,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope_id, principal_id, operation, idempotency_key)
);

CREATE TABLE audit_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_id uuid REFERENCES storage_scope (id),
  actor_id uuid REFERENCES principal (id),
  action text NOT NULL,
  target_id uuid,
  decision text NOT NULL CHECK (decision IN ('allowed', 'denied')),
  request_id uuid,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_event_by_scope ON audit_event (scope_id, at);

CREATE TABLE outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  resource_id uuid,
  resource_revision bigint,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);
CREATE INDEX outbox_undelivered ON outbox (created_at) WHERE delivered_at IS NULL;
