-- One private page for one client: what was sent to them and what they are asked for, under the
-- sender's own name and logo, without an account (docs/client-pages.md). It only points at deliveries
-- and file requests: each keeps its own link, password, limit and end.
CREATE TABLE client_page (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE CHECK (length(token) BETWEEN 16 AND 64),
  -- Who it is for, and who it is from. Both are shown on the page.
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  sender text NOT NULL CHECK (length(sender) BETWEEN 1 AND 80),
  message text CHECK (length(message) BETWEEN 1 AND 1000),
  -- One version of a picture in the workspace. No foreign key: the page shows no logo once the file is gone.
  logo_file_id uuid,
  logo_version_id uuid,
  -- As on file_link (migration 0052, src/linkpass.ts).
  password_hash text,
  pass_key text NOT NULL DEFAULT (gen_random_uuid()::text || gen_random_uuid()::text),
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (scope_id, id),
  CHECK ((logo_file_id IS NULL) = (logo_version_id IS NULL))
);
CREATE INDEX client_page_recent ON client_page (scope_id, created_at DESC, id DESC);
CREATE INDEX client_page_logo ON client_page (scope_id, logo_file_id) WHERE logo_file_id IS NOT NULL;

CREATE TABLE client_page_item (
  scope_id uuid NOT NULL,
  page_id uuid NOT NULL,
  delivery_id uuid,
  request_id uuid,
  added_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (scope_id, page_id) REFERENCES client_page (scope_id, id),
  FOREIGN KEY (scope_id, delivery_id) REFERENCES delivery (scope_id, id),
  -- A request is deleted for good by its owner.
  FOREIGN KEY (scope_id, request_id) REFERENCES file_request (scope_id, id) ON DELETE CASCADE,
  CHECK (num_nonnulls(delivery_id, request_id) = 1)
);
CREATE UNIQUE INDEX client_page_item_delivery ON client_page_item (scope_id, page_id, delivery_id) WHERE delivery_id IS NOT NULL;
CREATE UNIQUE INDEX client_page_item_request ON client_page_item (scope_id, page_id, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX client_page_item_of_request ON client_page_item (scope_id, request_id) WHERE request_id IS NOT NULL;

-- A page can be reported and blocked, as it shows a name and a logo of the sender's choice.
ALTER TABLE abuse_report DROP CONSTRAINT abuse_report_target_kind_check, DROP CONSTRAINT abuse_report_via_check;
ALTER TABLE abuse_report
  ADD CONSTRAINT abuse_report_target_kind_check CHECK (target_kind IN ('file', 'collection', 'request', 'delivery', 'client')),
  ADD CONSTRAINT abuse_report_via_check CHECK (via IN ('public', 'review', 'gallery', 'request', 'shared', 'delivery', 'client'));
ALTER TABLE takedown DROP CONSTRAINT takedown_target_kind_check;
ALTER TABLE takedown
  ADD CONSTRAINT takedown_target_kind_check CHECK (target_kind IN ('file', 'collection', 'request', 'delivery', 'client', 'workspace'));
