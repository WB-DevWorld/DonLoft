-- As waiting_seen, for clients' answers about several files in one link (delivery_answer): until when
-- a person has seen the answers about a delivery. Its own table, because a delivery is not an item.
CREATE TABLE waiting_seen_delivery (
  principal_id uuid NOT NULL REFERENCES principal (id),
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  delivery_id uuid NOT NULL,
  seen_at timestamptz NOT NULL,
  PRIMARY KEY (principal_id, scope_id, delivery_id),
  FOREIGN KEY (scope_id, delivery_id) REFERENCES delivery (scope_id, id)
);
