-- Served sizes ("renditions") of a file's content, made once by the media worker (docs/07
-- rendition and processing_job). A rendition belongs to one content row in one scope; duplicates
-- are merged only inside a scope. `profile` names the recipe (photo, later clip, voice...) and
-- `processor` the tool and settings that made it, so a recipe change can rebuild safely.
-- Its locator is a random name, never the content fingerprint, so a stored or served name says
-- nothing about what the file is.
CREATE TABLE rendition (
  scope_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  content_id uuid NOT NULL,
  profile text NOT NULL CHECK (profile ~ '^[a-z0-9-]{1,32}$'),
  processor text NOT NULL,
  variant text NOT NULL CHECK (variant ~ '^[a-z0-9]{1,16}$'),
  media_type text NOT NULL,
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  byte_length bigint NOT NULL CHECK (byte_length >= 0),
  sha256 bytea NOT NULL CHECK (length(sha256) = 32),
  account_id text NOT NULL REFERENCES provider_account (id),
  locator text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, id),
  UNIQUE (scope_id, content_id, profile, variant),
  FOREIGN KEY (scope_id, content_id) REFERENCES content (scope_id, id)
);

-- One job per content: made at commit, leased by the worker, retried a few times.
CREATE TABLE processing_job (
  scope_id uuid NOT NULL,
  content_id uuid NOT NULL,
  recipe text NOT NULL DEFAULT 'auto',
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'running', 'done', 'skipped', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  reason text,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, content_id),
  FOREIGN KEY (scope_id, content_id) REFERENCES content (scope_id, id)
);
CREATE INDEX processing_job_due ON processing_job (created_at) WHERE state IN ('pending', 'running');
