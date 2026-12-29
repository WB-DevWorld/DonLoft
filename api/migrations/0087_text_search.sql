-- The words in people's files, for searching (docs/text-search.md). One row for the content of each
-- file's current version that DonLoft can read. Only the words and where they stand, never the text.
-- `words` also holds 'scope:ID', so a search looks at one workspace's files and no others.
-- UNLOGGED: everything here can be read from the files again, and this keeps people's words out of
-- the backups. After a crash or a restore the table is empty and fills by itself.
CREATE UNLOGGED TABLE content_text (
  scope_id uuid NOT NULL,
  content_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'reading', 'done', 'none', 'failed')),
  reason text,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  words tsvector,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, content_id),
  FOREIGN KEY (scope_id, content_id) REFERENCES content (scope_id, id),
  CHECK ((state = 'done') = (words IS NOT NULL))
);
CREATE INDEX content_text_words ON content_text USING gin (words) WHERE state = 'done';
CREATE INDEX content_text_due ON content_text (created_at) WHERE state IN ('waiting', 'reading');
