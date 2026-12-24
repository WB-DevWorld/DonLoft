-- Media as a capability (docs/29-media.md): named size profiles that DonLoft or a connected app
-- owns, sizes an app made elsewhere and registers here, signed and public media addresses, and the
-- withdrawal list the media edge reads (deploy/media-edge).

-- A size recipe. DonLoft owns 'photo'; a connected app may declare its own and register sizes
-- for it. owner_scope is the app's workspace (connected_app.scope_id); NULL means DonLoft.
CREATE TABLE media_profile (
  name text PRIMARY KEY CHECK (name ~ '^[a-z0-9-]{1,32}$'),
  kind text NOT NULL CHECK (kind IN ('photo', 'clip', 'audio', 'document', 'poster')),
  owner_scope uuid REFERENCES connected_app (scope_id),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO media_profile (name, kind, description) VALUES ('photo', 'photo', 'WebP at 360, 720, 1080 and 1600 pixels wide');

-- Who made a size: NULL for DonLoft's own media worker, else the app's workspace.
ALTER TABLE rendition ADD COLUMN made_by uuid REFERENCES connected_app (scope_id);
ALTER TABLE rendition ADD COLUMN duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0);
ALTER TABLE rendition ADD CONSTRAINT rendition_profile_known FOREIGN KEY (profile) REFERENCES media_profile (name);

-- The secret every media key is derived from, when DONLOFT_MEDIA_SIGNING_SECRET is not set.
-- One row, made on first use. The edge needs the same secret (deploy/media-edge/README.md).
CREATE TABLE media_secret (
  id integer PRIMARY KEY CHECK (id = 1),
  secret bytea NOT NULL CHECK (length(secret) >= 32),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Signing keys. 'donloft.N' signs DonLoft's own short links; 'app.{scope}.N' is handed to the
-- connected app whose workspace is {scope}, and only signs addresses in that workspace.
CREATE TABLE media_key (
  kid text PRIMARY KEY CHECK (kid ~ '^[a-z0-9.-]{1,64}$'),
  app_scope uuid REFERENCES connected_app (scope_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

-- Public copies of a published version's sizes, under public/{name}.{ext} in storage. A fresh
-- name per publication, so a withdrawn address never comes back.
CREATE TABLE media_public (
  name uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_id uuid NOT NULL,
  file_id uuid NOT NULL,
  rendition_id uuid NOT NULL,
  variant text NOT NULL,
  media_type text NOT NULL,
  ext text NOT NULL CHECK (ext IN ('webp', 'jpg', 'mp4', 'm4a')),
  byte_length bigint NOT NULL,
  sha256 bytea NOT NULL,
  account_id text NOT NULL REFERENCES provider_account (id),
  locator text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  -- Set by the sweep once the public copy is deleted from storage.
  removed_at timestamptz
);
CREATE INDEX media_public_live ON media_public (scope_id, file_id) WHERE withdrawn_at IS NULL;

-- What the edge must refuse: w:{scope}/{name}, w:{scope}, w:p/{name}, kr:{kid}. The API checks it
-- too. synced_at is set once the edge's list holds the entry.
CREATE TABLE media_withdrawal (
  key text PRIMARY KEY CHECK (key ~ '^(w|kr):[a-z0-9./-]{1,80}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  synced_at timestamptz
);
CREATE INDEX media_public_to_remove ON media_public (withdrawn_at) WHERE withdrawn_at IS NOT NULL AND removed_at IS NULL;
