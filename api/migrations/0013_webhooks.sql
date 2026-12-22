-- Webhooks: tell connected apps what changed (docs/30-webhooks.md). The outbox row is written in
-- the same transaction as the change; the relay (src/webhooks.ts) queues it once per endpoint and
-- sends it with retries. outbox.delivered_at is when the relay queued the event, not when a
-- receiver took it: that is per endpoint, in webhook_delivery.

CREATE TABLE webhook_endpoint (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  url text NOT NULL CHECK (length(url) BETWEEN 1 AND 2048),
  -- Event types this endpoint wants; empty means all.
  events text[] NOT NULL DEFAULT '{}',
  -- HMAC keys must be readable to sign with, so they cannot be stored as digests.
  secret text NOT NULL,
  previous_secret text,
  previous_secret_until timestamptz,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'paused', 'disabled')),
  -- Why the relay disabled it: failing (retries ran out) or gone (the receiver answered 410).
  disabled_reason text CHECK (disabled_reason IN ('failing', 'gone')),
  -- Failed attempts since the last success.
  failures integer NOT NULL DEFAULT 0,
  last_success_at timestamptz,
  created_by uuid NOT NULL REFERENCES principal (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, id),
  CHECK ((state = 'disabled') = (disabled_reason IS NOT NULL))
);

CREATE TABLE webhook_delivery (
  scope_id uuid NOT NULL,
  endpoint_id uuid NOT NULL,
  event_id uuid NOT NULL REFERENCES outbox (id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'delivered', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  -- While an attempt is running this is its lease: another worker may try again after it.
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_attempt_at timestamptz,
  last_status integer,
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, endpoint_id, event_id),
  FOREIGN KEY (scope_id, endpoint_id) REFERENCES webhook_endpoint (scope_id, id) ON DELETE CASCADE
);
CREATE INDEX webhook_delivery_due ON webhook_delivery (next_attempt_at) WHERE state = 'pending';
CREATE INDEX webhook_delivery_by_event ON webhook_delivery (event_id);
CREATE INDEX outbox_dispatched ON outbox (delivered_at) WHERE delivered_at IS NOT NULL;
