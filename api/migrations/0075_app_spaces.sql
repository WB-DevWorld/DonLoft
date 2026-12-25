-- Separate storage inside one connected app, one for each shop or customer it serves (docs/31-apps.md).
-- A space is an application scope of its own, so every check on scopes keeps spaces apart too: an ID
-- from one space is not found in another. The app reaches it with its own sign-in.
CREATE TABLE app_space (
  scope_id uuid PRIMARY KEY REFERENCES storage_scope (id),
  app_scope_id uuid NOT NULL REFERENCES connected_app (scope_id),
  -- The app's own lasting ID for the shop or customer.
  key text NOT NULL CHECK (key ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app_scope_id, key),
  CHECK (scope_id <> app_scope_id)
);
