-- Moving a workspace to the owner's own S3-compatible storage (src/moving-out.ts, docs/32-moving-out.md).

CREATE TABLE export_job (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL REFERENCES principal (id),
  -- paused: it needs the owner, who gives new keys. done: finished, perhaps with files that failed.
  state text NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'paused', 'done', 'cancelled')),
  reason text,
  -- What was chosen, and where it goes: endpoint, region, bucket and folder. Never the keys.
  selection jsonb NOT NULL,
  target jsonb NOT NULL,
  -- The owner's keys, sealed with a key that is not in this database (src/sealed.ts). They are there
  -- only while the job runs. key_id says which key sealed them.
  keys bytea,
  key_id text,
  keys_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Tries in a row that the target did not answer.
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  finished_at timestamptz,
  -- The final counts, kept when the item rows go.
  report jsonb,
  PRIMARY KEY (scope_id, id),
  CHECK ((keys IS NULL) = (key_id IS NULL) AND (keys IS NULL) = (keys_at IS NULL)),
  CHECK (keys IS NULL OR state = 'running')
);
CREATE UNIQUE INDEX export_job_one_active ON export_job (scope_id) WHERE state IN ('running', 'paused');
CREATE INDEX export_job_due ON export_job (next_attempt_at) WHERE state = 'running';

-- What the job holds, fixed when it starts: one row for each file version and folder.
CREATE TABLE export_item (
  scope_id uuid NOT NULL,
  job_id uuid NOT NULL,
  -- The version's ID, or the folder's.
  ref uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('version', 'folder')),
  entry_id uuid NOT NULL,
  parent_id uuid,
  name text NOT NULL,
  path text NOT NULL,
  trashed boolean NOT NULL,
  is_current boolean NOT NULL,
  bytes bigint NOT NULL,
  state text NOT NULL CHECK (state IN ('pending', 'copied', 'failed', 'skipped', 'listed')),
  reason text,
  PRIMARY KEY (scope_id, job_id, ref),
  FOREIGN KEY (scope_id, job_id) REFERENCES export_job (scope_id, id) ON DELETE CASCADE
);
CREATE INDEX export_item_pending ON export_item (scope_id, job_id, ref) WHERE state = 'pending';
