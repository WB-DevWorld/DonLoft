-- Receipts: what became of something that was sent. Opened and downloaded, first and last, and how
-- often. Never who: a link has no name behind it.
-- `opens` stays empty for links from before this migration, because nobody counted then.
-- When a review link was first opened is there since migration 0076.
ALTER TABLE file_link
  ADD COLUMN opens integer CHECK (opens >= 0),
  ADD COLUMN last_opened_at timestamptz,
  ADD COLUMN first_download_at timestamptz;
ALTER TABLE file_link ALTER COLUMN opens SET DEFAULT 0;
ALTER TABLE delivery
  ADD COLUMN opens integer CHECK (opens >= 0),
  ADD COLUMN first_opened_at timestamptz,
  ADD COLUMN last_opened_at timestamptz,
  ADD COLUMN first_download_at timestamptz,
  -- Asks whoever opens it to approve what was sent, or to ask for changes (as file_link.answers).
  ADD COLUMN answers boolean NOT NULL DEFAULT false;
ALTER TABLE delivery ALTER COLUMN opens SET DEFAULT 0;

-- An answer about a whole delivery. As link_answer: only added to, and the name is as typed.
CREATE TABLE delivery_answer (
  scope_id uuid NOT NULL,
  id uuid NOT NULL,
  delivery_id uuid NOT NULL,
  answer text NOT NULL CHECK (answer IN ('approved', 'changes')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  note text CHECK (length(note) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, delivery_id) REFERENCES delivery (scope_id, id),
  CHECK (answer = 'approved' OR note IS NOT NULL)
);
CREATE INDEX delivery_answer_delivery ON delivery_answer (scope_id, delivery_id, created_at DESC);

-- The files the visitor had before them, so the answer stays true when one is taken out later. A row
-- goes with its file, and the answer with its last row (purgeEntries in src/routes/lifecycle.ts).
CREATE TABLE delivery_answer_item (
  scope_id uuid NOT NULL,
  answer_id uuid NOT NULL,
  file_id uuid NOT NULL,
  version_id uuid NOT NULL,
  sha256 bytea NOT NULL CHECK (length(sha256) = 32),
  name text NOT NULL,
  PRIMARY KEY (scope_id, answer_id, file_id),
  FOREIGN KEY (scope_id, answer_id) REFERENCES delivery_answer (scope_id, id) ON DELETE CASCADE,
  FOREIGN KEY (scope_id, file_id, version_id) REFERENCES file_version (scope_id, file_id, id)
);
CREATE INDEX delivery_answer_item_file ON delivery_answer_item (scope_id, file_id, version_id);
