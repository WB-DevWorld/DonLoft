-- Safer sharing: moving something to Trash ends all sharing for good, an invitation can name the
-- email address that may use it, a withdrawal waits for the devices that opened the file, and
-- messages wait here until an email service sends them.

-- The address AccessLobby had verified when this session signed in. Used to check invitations,
-- never to find or link an account.
ALTER TABLE browser_session ADD COLUMN verified_email text;

-- NULL: anyone with the link may use the invitation, once.
ALTER TABLE access_invite ADD COLUMN email text CHECK (length(email) BETWEEN 3 AND 254);

-- What was shared when a file went to Trash, so its owner can choose to share it again.
CREATE TABLE ended_share (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('person', 'invite', 'review', 'public', 'collection', 'request')),
  -- Which share it was: the person, the invited address or label, the collection or the request.
  ref text NOT NULL,
  principal_id uuid REFERENCES principal (id),
  version_id uuid,
  label text,
  ended_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, id),
  UNIQUE (scope_id, file_id, kind, ref),
  FOREIGN KEY (scope_id, file_id) REFERENCES entry (scope_id, id),
  CHECK ((kind = 'person') = (principal_id IS NOT NULL))
);

-- Browsers that opened a shared file through DonLoft. When the access ends, each one removes its
-- copy and says so. The device ID is random and made by the browser.
CREATE TABLE shared_copy (
  scope_id uuid NOT NULL,
  grant_id uuid NOT NULL,
  device_id uuid NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  cleared_at timestamptz,
  PRIMARY KEY (scope_id, grant_id, device_id),
  FOREIGN KEY (scope_id, grant_id) REFERENCES access_grant (scope_id, id)
);
CREATE INDEX shared_copy_by_device ON shared_copy (device_id) WHERE cleared_at IS NULL;

ALTER TABLE file_request ADD COLUMN notify_email text CHECK (length(notify_email) BETWEEN 3 AND 254);

-- Messages waiting to be sent. The text is made when it is sent; `data` is emptied after that,
-- because an invitation's holds its link.
CREATE TABLE email_message (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  kind text NOT NULL CHECK (kind IN ('invite', 'request_received')),
  -- The invitation or file request it is about.
  ref_id uuid NOT NULL,
  to_address text NOT NULL,
  data jsonb NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sent', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX email_message_due ON email_message (next_attempt_at) WHERE state = 'pending';
CREATE INDEX email_message_by_ref ON email_message (scope_id, ref_id);
CREATE INDEX email_message_recent ON email_message (created_at);
-- Files that arrive close together are told about in one message.
CREATE UNIQUE INDEX email_message_one_notice ON email_message (scope_id, ref_id)
  WHERE kind = 'request_received' AND state = 'pending' AND attempts = 0;

-- Items already in Trash follow the new rule too.
CREATE TEMP TABLE in_trash ON COMMIT DROP AS
WITH RECURSIVE down AS (
  SELECT scope_id, id FROM entry WHERE state = 'trashed'
  UNION
  SELECT c.scope_id, c.id FROM entry c JOIN down ON c.scope_id = down.scope_id AND c.parent_id = down.id
  WHERE c.state = 'active'
) SELECT scope_id, id FROM down;

INSERT INTO ended_share (scope_id, file_id, kind, ref, principal_id, version_id)
SELECT DISTINCT ON (g.scope_id, g.file_id, g.principal_id)
  g.scope_id, g.file_id, 'person', g.principal_id::text, g.principal_id, g.version_id
FROM access_grant g JOIN in_trash t ON t.scope_id = g.scope_id AND t.id = g.file_id
WHERE g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())
ORDER BY g.scope_id, g.file_id, g.principal_id, g.created_at DESC;

INSERT INTO ended_share (scope_id, file_id, kind, ref, version_id, label)
SELECT DISTINCT ON (i.scope_id, i.file_id, i.label) i.scope_id, i.file_id, 'invite', i.label, i.version_id, i.label
FROM access_invite i JOIN in_trash t ON t.scope_id = i.scope_id AND t.id = i.file_id
WHERE i.revoked_at IS NULL AND i.claimed_at IS NULL AND i.expires_at > now()
ORDER BY i.scope_id, i.file_id, i.label, i.created_at DESC;

UPDATE access_grant g SET revoked_at = now() FROM in_trash t
WHERE t.scope_id = g.scope_id AND t.id = g.file_id AND g.revoked_at IS NULL;

UPDATE access_invite i SET revoked_at = now() FROM in_trash t
WHERE t.scope_id = i.scope_id AND t.id = i.file_id AND i.revoked_at IS NULL AND i.claimed_at IS NULL;

UPDATE file_request r SET token = NULL FROM in_trash t
WHERE t.scope_id = r.scope_id AND t.id = r.folder_id;

UPDATE collection c SET
  draft = CASE WHEN draft IS NULL THEN NULL ELSE jsonb_set(draft, '{pins}', coalesce((
    SELECT jsonb_agg(p ORDER BY n) FROM jsonb_array_elements(draft -> 'pins') WITH ORDINALITY x (p, n)
    WHERE NOT EXISTS (SELECT 1 FROM in_trash t WHERE t.scope_id = c.scope_id AND t.id = (p ->> 'itemId')::uuid)), '[]')) END,
  published = CASE WHEN published IS NULL THEN NULL ELSE jsonb_set(published, '{pins}', coalesce((
    SELECT jsonb_agg(p ORDER BY n) FROM jsonb_array_elements(published -> 'pins') WITH ORDINALITY x (p, n)
    WHERE NOT EXISTS (SELECT 1 FROM in_trash t WHERE t.scope_id = c.scope_id AND t.id = (p ->> 'itemId')::uuid)), '[]')) END;

UPDATE collection SET draft = coalesce(draft, published), published = NULL, token = NULL, published_at = NULL
WHERE published -> 'pins' = '[]'::jsonb;
