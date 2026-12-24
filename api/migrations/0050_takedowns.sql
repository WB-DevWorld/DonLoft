-- What DonLoft's staff blocked. A blocked file stays in its workspace, where its owner can still
-- open it, and nobody else can. A blocked workspace is read-only for its members (its state is
-- 'suspended') and closed to everyone else. Lifting a block keeps the row.
CREATE TABLE takedown (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  target_kind text NOT NULL CHECK (target_kind IN ('file', 'collection', 'request', 'workspace')),
  target_id uuid NOT NULL,
  -- SHA-256 of the file's versions when it was blocked, so a copy of it in the same workspace
  -- cannot be shared either.
  digests bytea[] NOT NULL DEFAULT '{}',
  reason text NOT NULL CHECK (reason IN ('malware', 'scam', 'child_safety', 'violence', 'privacy', 'copyright', 'other')),
  -- What the owner is told.
  message text NOT NULL CHECK (length(message) BETWEEN 1 AND 1000),
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  lifted_by uuid REFERENCES principal (id),
  lifted_at timestamptz,
  CHECK (target_kind <> 'workspace' OR target_id = scope_id)
);
CREATE UNIQUE INDEX takedown_one_active ON takedown (scope_id, target_kind, target_id) WHERE lifted_at IS NULL;

-- A suspended workspace keeps its place, so its owner cannot simply open a second one.
DROP INDEX storage_scope_one_personal;
CREATE UNIQUE INDEX storage_scope_one_personal ON storage_scope (owner_ref)
  WHERE kind = 'personal' AND state IN ('active', 'suspended');
DROP INDEX storage_scope_one_team;
CREATE UNIQUE INDEX storage_scope_one_team ON storage_scope (owner_ref)
  WHERE kind = 'organization' AND state IN ('active', 'suspended');
