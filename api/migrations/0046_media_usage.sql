-- Media usage per workspace, and so per connected app (an app's workspace is the app):
-- what media addresses sent, and what DonLoft's makers made.
ALTER TABLE usage_transfer DROP CONSTRAINT usage_transfer_kind_check;
ALTER TABLE usage_transfer ADD CONSTRAINT usage_transfer_kind_check CHECK (kind IN ('files', 'previews', 'shared', 'links', 'export', 'media'));

-- One row per workspace, UTC day and profile: jobs that made sizes, seconds of clip or audio made,
-- and bytes of sizes stored.
CREATE TABLE usage_processing (
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  day date NOT NULL,
  profile text NOT NULL,
  jobs bigint NOT NULL DEFAULT 0,
  output_ms bigint NOT NULL DEFAULT 0,
  bytes bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (scope_id, day, profile)
);
