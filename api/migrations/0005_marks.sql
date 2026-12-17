-- Each person's own marks on an entry: a star, a folder colour and tags. Marks are personal, so
-- starring a shared folder changes nothing for its owner.
CREATE TABLE entry_mark (
  scope_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  principal_id uuid NOT NULL REFERENCES principal (id),
  starred boolean NOT NULL DEFAULT false,
  color text CHECK (color IS NULL OR length(color) BETWEEN 1 AND 32),
  tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 15),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, entry_id, principal_id),
  FOREIGN KEY (scope_id, entry_id) REFERENCES entry (scope_id, id) ON DELETE CASCADE
);
CREATE INDEX entry_mark_starred ON entry_mark (scope_id, principal_id) WHERE starred;
