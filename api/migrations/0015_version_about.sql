-- What the workspace says about one version of a file: where it came from, whom to credit, what it
-- shows and the words spoken in it. It belongs to the version, so a new upload never inherits a
-- claim about older contents. A copy or a restored version has the same contents and takes it along.
-- Anyone who may open the version may read it.
CREATE TABLE version_about (
  scope_id uuid NOT NULL,
  version_id uuid NOT NULL,
  -- Made by the owner, made with AI, licensed from someone, or given by the person who made it.
  origin text CHECK (origin IN ('own', 'ai', 'licensed', 'creator')),
  credit text CHECK (length(credit) BETWEEN 1 AND 200),
  licence text CHECK (length(licence) BETWEEN 1 AND 500),
  description text CHECK (length(description) BETWEEN 1 AND 1000),
  transcript text CHECK (length(transcript) BETWEEN 1 AND 16000),
  updated_by uuid NOT NULL REFERENCES principal (id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, version_id),
  FOREIGN KEY (scope_id, version_id) REFERENCES file_version (scope_id, id),
  CHECK (origin IS DISTINCT FROM 'licensed' OR (credit IS NOT NULL AND licence IS NOT NULL)),
  CHECK (origin IS DISTINCT FROM 'creator' OR credit IS NOT NULL)
);
