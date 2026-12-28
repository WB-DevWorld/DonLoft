-- What waits for a person (src/routes/waiting.ts): files that arrived in a folder, or comments and
-- clients' answers about a file, up to the moment they looked or said they were done with it. Rows older than the list
-- itself looks back are deleted when the person next marks something.
CREATE TABLE waiting_seen (
  principal_id uuid NOT NULL REFERENCES principal (id),
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  kind text NOT NULL CHECK (kind IN ('files', 'comments', 'answers')),
  -- The folder the files arrived in, or the file with the comments or answers.
  item_id uuid NOT NULL,
  seen_at timestamptz NOT NULL,
  PRIMARY KEY (principal_id, scope_id, kind, item_id),
  FOREIGN KEY (scope_id, item_id) REFERENCES entry (scope_id, id)
);
