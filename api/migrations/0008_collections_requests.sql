-- Collections: an owner's draft and published edition of a set of pinned file versions. The
-- published edition is readable by anyone with its token (the gallery). Editions are stored as
-- JSON ({ title, description, pins: [{ itemId, versionId, name }] }) and checked on write.
CREATE TABLE collection (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL,
  draft jsonb,
  published jsonb,
  token text UNIQUE CHECK (token IS NULL OR length(token) BETWEEN 16 AND 64),
  published_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES principal (id),
  PRIMARY KEY (scope_id, id),
  CHECK ((published IS NULL) = (token IS NULL))
);

-- File requests: anyone with the token can add files to one folder until it expires or closes.
CREATE TABLE file_request (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  folder_id uuid NOT NULL,
  token text UNIQUE CHECK (token IS NULL OR length(token) BETWEEN 16 AND 64),
  expires_at timestamptz NOT NULL,
  received integer NOT NULL DEFAULT 0 CHECK (received >= 0),
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, folder_id) REFERENCES entry (scope_id, id)
);
