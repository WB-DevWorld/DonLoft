-- Apps that store files in DonLoft for themselves (docs/31-apps.md). AccessLobby keeps the app's
-- identity and key and says whether it may use DonLoft now; this row says which storage is its own.
-- Each app is a workload principal and an editor of one application scope. The person who connected
-- it owns that scope.
CREATE TABLE connected_app (
  scope_id uuid PRIMARY KEY REFERENCES storage_scope (id),
  principal_id uuid NOT NULL UNIQUE REFERENCES principal (id),
  issuer text NOT NULL,
  -- The service or AI agent in AccessLobby's register. Replaced when the app is registered again.
  accesslobby_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'on' CHECK (state IN ('on', 'off')),
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- What AccessLobby last said, for the Developers page. Never used to let an app in.
  last_seen_at timestamptz,
  last_access text CHECK (last_access IN ('read', 'write')),
  identity_ends_at timestamptz,
  UNIQUE (issuer, accesslobby_id)
);
CREATE INDEX connected_app_by_creator ON connected_app (created_by);
