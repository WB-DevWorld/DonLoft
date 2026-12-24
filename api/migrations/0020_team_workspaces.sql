-- Team workspaces: one organization scope per AccessLobby organization. The organization owns the
-- files; people come and go. AccessLobby says who belongs, DonLoft says what they may do here.
CREATE UNIQUE INDEX storage_scope_one_team ON storage_scope (owner_ref)
  WHERE kind = 'organization' AND state = 'active';

-- What AccessLobby last said about one person: the one organization they chose to share with
-- DonLoft, or none. Team files open only while checked_at is recent (src/teams.ts), so a person
-- whose membership ended loses access without anyone having to act in DonLoft.
CREATE TABLE team_membership (
  principal_id uuid PRIMARY KEY REFERENCES principal (id),
  state text NOT NULL CHECK (state IN ('not_chosen', 'chosen', 'none', 'ended')),
  org_ref text,
  org_name text,
  org_status text CHECK (org_status IN ('active', 'suspended')),
  org_role text CHECK (org_role IN ('owner', 'administrator', 'member')),
  checked_at timestamptz NOT NULL,
  CHECK ((state = 'chosen') = (org_ref IS NOT NULL)),
  CHECK ((org_ref IS NULL) = (org_name IS NULL) AND (org_ref IS NULL) = (org_status IS NULL)
    AND (org_ref IS NULL) = (org_role IS NULL))
);

CREATE TABLE team_settings (
  scope_id uuid PRIMARY KEY REFERENCES storage_scope (id),
  -- What a new member gets: nothing until a manager approves, or access at once.
  new_members text NOT NULL DEFAULT 'approve' CHECK (new_members IN ('approve', 'viewer', 'editor')),
  -- Who may share, publish or collect files outside the team.
  outside_sharing text NOT NULL DEFAULT 'managers' CHECK (outside_sharing IN ('managers', 'editors')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- pending: waits for a manager. declined: a manager took access away. removed: left the organization.
ALTER TABLE scope_binding DROP CONSTRAINT scope_binding_status_check;
ALTER TABLE scope_binding ADD CONSTRAINT scope_binding_status_check
  CHECK (status IN ('active', 'pending', 'declined', 'removed'));
-- The person's role in the AccessLobby organization, and when it was last confirmed. For display.
ALTER TABLE scope_binding ADD COLUMN org_role text CHECK (org_role IN ('owner', 'administrator', 'member'));
ALTER TABLE scope_binding ADD COLUMN confirmed_at timestamptz;

-- AccessLobby tokens for asking about membership after sign-in, encrypted like the receipt with a
-- key made from the browser's cookie. A refresh token works once: whoever renews takes the tokens
-- out first (tokens_taken_at), so no copy of the API can use one twice.
ALTER TABLE browser_session ADD COLUMN tokens bytea;
ALTER TABLE browser_session ADD COLUMN tokens_taken_at timestamptz;
