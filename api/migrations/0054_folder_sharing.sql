-- Sharing folders, sharing whatever the latest version is, and three things a person can be allowed
-- to do: viewer (look, no download offered), downloader, and editor (add and change files too).

-- NULL version: the file as it is now, or a folder with everything in it.
ALTER TABLE access_grant ALTER COLUMN version_id DROP NOT NULL;
ALTER TABLE access_grant ADD CONSTRAINT access_grant_item FOREIGN KEY (scope_id, file_id) REFERENCES entry (scope_id, id);
ALTER TABLE access_grant DROP CONSTRAINT access_grant_role_check;
ALTER TABLE access_grant ADD CONSTRAINT access_grant_role_check CHECK (role IN ('viewer', 'downloader', 'editor'));
-- Changing a fixed version makes no sense.
ALTER TABLE access_grant ADD CONSTRAINT access_grant_editor_latest CHECK (role <> 'editor' OR version_id IS NULL);
-- NULLs do not collide in access_grant_one_active.
CREATE UNIQUE INDEX access_grant_one_latest ON access_grant (scope_id, file_id, principal_id)
  WHERE revoked_at IS NULL AND version_id IS NULL;

ALTER TABLE access_invite ALTER COLUMN version_id DROP NOT NULL;
ALTER TABLE access_invite ADD CONSTRAINT access_invite_item FOREIGN KEY (scope_id, file_id) REFERENCES entry (scope_id, id);
ALTER TABLE access_invite DROP CONSTRAINT access_invite_role_check;
ALTER TABLE access_invite ADD CONSTRAINT access_invite_role_check CHECK (role IN ('viewer', 'downloader', 'editor'));
ALTER TABLE access_invite ADD CONSTRAINT access_invite_editor_latest CHECK (role <> 'editor' OR version_id IS NULL);

-- To offer sharing again with the same rights. NULL: ended before this was kept, when all could download.
ALTER TABLE ended_share ADD COLUMN role text CHECK (role IN ('viewer', 'downloader', 'editor'));

-- An item inside a shared folder that this grant no longer reaches, with everything in the item.
-- Restoring from Trash writes one for every grant above it, so a restore never gives access back.
CREATE TABLE share_cut (
  scope_id uuid NOT NULL,
  grant_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  cut_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, grant_id, entry_id),
  FOREIGN KEY (scope_id, grant_id) REFERENCES access_grant (scope_id, id),
  FOREIGN KEY (scope_id, entry_id) REFERENCES entry (scope_id, id)
);

-- Everything people can reach through a shared folder now. Used when a backup is restored, to close
-- what was trashed or moved away since (deploy/backup/backup.sh).
CREATE VIEW share_reach AS
WITH RECURSIVE down AS (
  SELECT g.scope_id, g.id AS grant_id, e.id AS entry_id
  FROM access_grant g JOIN entry e ON e.scope_id = g.scope_id AND e.parent_id = g.file_id AND e.state = 'active'
  WHERE g.version_id IS NULL AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())
    AND NOT EXISTS (SELECT 1 FROM share_cut c WHERE c.scope_id = g.scope_id AND c.grant_id = g.id AND c.entry_id = e.id)
  UNION ALL
  SELECT d.scope_id, d.grant_id, e.id
  FROM down d JOIN entry e ON e.scope_id = d.scope_id AND e.parent_id = d.entry_id AND e.state = 'active'
  WHERE NOT EXISTS (SELECT 1 FROM share_cut c WHERE c.scope_id = d.scope_id AND c.grant_id = d.grant_id AND c.entry_id = e.id)
) SELECT scope_id, grant_id, entry_id FROM down;
