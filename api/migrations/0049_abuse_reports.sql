-- Reports about something people outside a workspace can open: a public page, a review link, a
-- gallery, a file request, or a file shared with one person.
CREATE TABLE abuse_report (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  target_kind text NOT NULL CHECK (target_kind IN ('file', 'collection', 'request')),
  target_id uuid NOT NULL,
  -- The version the reporter was looking at, when it was a file.
  version_id uuid,
  via text NOT NULL CHECK (via IN ('public', 'review', 'gallery', 'request', 'shared')),
  -- The name the reporter saw.
  name text NOT NULL,
  -- Lets staff open what was reported. Only for public pages and galleries, or when the reporter
  -- chose to pass their private link on.
  token text,
  reason text NOT NULL CHECK (reason IN ('malware', 'scam', 'child_safety', 'violence', 'privacy', 'copyright', 'other')),
  details text CHECK (length(details) <= 2000),
  contact text CHECK (length(contact) <= 254),
  -- Only for files shared with a person, who is signed in.
  reporter_id uuid REFERENCES principal (id),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'closed')),
  outcome text CHECK (outcome IN ('taken_down', 'no_action')),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_by uuid REFERENCES principal (id),
  CHECK ((state = 'closed') = (outcome IS NOT NULL)),
  CHECK ((state = 'closed') = (closed_at IS NOT NULL))
);
CREATE INDEX abuse_report_recent ON abuse_report (state, created_at DESC, id DESC);
CREATE INDEX abuse_report_by_target ON abuse_report (scope_id, target_kind, target_id);
