-- Activity: what happened in a workspace, for its own history page. One row per change, with the
-- item's name at the time, so the history stays readable after renames and deletes.
-- actor_id is NULL for people without an account (reviewers, file-request senders).
CREATE TABLE activity (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid REFERENCES principal (id),
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 40),
  item_id uuid,
  item_name text,
  detail jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (scope_id, id)
);
CREATE INDEX activity_recent ON activity (scope_id, at DESC);
