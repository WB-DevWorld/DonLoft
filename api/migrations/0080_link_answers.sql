-- Client approval: a review link can ask whoever opens it to approve the file or to ask for changes.
ALTER TABLE file_link
  ADD COLUMN answers boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT file_link_answers_review CHECK (kind = 'review' OR NOT answers);

-- One answer is about one version and names its digest, so it never carries over to a later version.
-- Answers are only added: another one is another row. The name is what the visitor typed; DonLoft did
-- not check it. They are deleted with the file (purgeEntries in src/routes/lifecycle.ts).
CREATE TABLE link_answer (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL,
  link_id uuid NOT NULL,
  file_id uuid NOT NULL,
  version_id uuid NOT NULL,
  sha256 bytea NOT NULL CHECK (length(sha256) = 32),
  -- What the file was called on the page that was answered.
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  answer text NOT NULL CHECK (answer IN ('approved', 'changes')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  note text CHECK (length(note) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, link_id) REFERENCES file_link (scope_id, id),
  FOREIGN KEY (scope_id, file_id, version_id) REFERENCES file_version (scope_id, file_id, id),
  -- Asking for changes without saying which helps nobody.
  CHECK (answer = 'approved' OR note IS NOT NULL)
);
CREATE INDEX link_answer_file ON link_answer (scope_id, file_id, created_at DESC);
CREATE INDEX link_answer_link ON link_answer (scope_id, link_id, created_at DESC);
