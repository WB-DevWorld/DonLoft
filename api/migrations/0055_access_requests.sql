-- Someone asks the workspace for access to an item, or for more than they have. Asking gives
-- nothing by itself: a person who may share decides (api/src/routes/access-requests.ts).
CREATE TABLE access_request (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  principal_id uuid NOT NULL REFERENCES principal (id),
  -- Verified by AccessLobby when they asked, so the owner knows who it is. Names are self-chosen.
  email text,
  role text NOT NULL CHECK (role IN ('viewer', 'downloader', 'editor')),
  message text CHECK (length(message) <= 500),
  -- cancelled: the item went to Trash before anyone decided.
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'approved', 'declined', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES principal (id),
  PRIMARY KEY (scope_id, id),
  FOREIGN KEY (scope_id, item_id) REFERENCES entry (scope_id, id),
  CHECK ((state = 'pending') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX access_request_one_pending ON access_request (scope_id, item_id, principal_id) WHERE state = 'pending';
CREATE INDEX access_request_waiting ON access_request (scope_id, created_at) WHERE state = 'pending';
