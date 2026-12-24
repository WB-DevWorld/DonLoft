-- How often a public page was opened, by day (UTC). Nothing about who opened it is kept.
CREATE TABLE page_view (
  token text NOT NULL,
  day date NOT NULL,
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  views bigint NOT NULL DEFAULT 0 CHECK (views >= 0),
  -- Opened inside another website.
  embeds bigint NOT NULL DEFAULT 0 CHECK (embeds >= 0),
  PRIMARY KEY (token, day)
);
