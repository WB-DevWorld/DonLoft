-- An event list that apps read from a saved position (docs/30-webhooks.md). Rows commit in any order,
-- so an event gets its position when the relay hands it out, one relay at a time (src/webhooks.ts):
-- whoever has read up to a position has seen everything before it.
CREATE SEQUENCE outbox_position;
ALTER TABLE outbox ADD COLUMN position bigint UNIQUE;
UPDATE outbox o SET position = n.position FROM (
  SELECT id, nextval('outbox_position') AS position FROM (
    SELECT id FROM outbox WHERE delivered_at IS NOT NULL AND event_type <> 'webhook.test' ORDER BY created_at, id) s) n
WHERE o.id = n.id;
CREATE INDEX outbox_feed ON outbox (scope_id, position) WHERE position IS NOT NULL;
-- Several events of one change keep the order they were written in.
ALTER TABLE outbox ALTER COLUMN created_at SET DEFAULT clock_timestamp();

-- How far each scope's old events have been dropped, so a reader who stopped before that is told.
CREATE TABLE event_feed (
  scope_id uuid PRIMARY KEY REFERENCES storage_scope (id),
  pruned_to bigint NOT NULL
);
