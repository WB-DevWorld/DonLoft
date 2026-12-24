-- What the owner chose for a public page: a published file or a published collection. The token is
-- the page's address, so withdrawing a page ends its choices too: publishing again starts private to
-- search engines and closed to other websites. No row means exactly that.
CREATE TABLE public_page (
  token text PRIMARY KEY CHECK (length(token) BETWEEN 16 AND 64),
  scope_id uuid NOT NULL REFERENCES storage_scope (id),
  title text CHECK (length(title) BETWEEN 1 AND 120),
  description text CHECK (length(description) BETWEEN 1 AND 1000),
  -- What the picture shows, for people who cannot see it.
  alt text CHECK (length(alt) BETWEEN 1 AND 300),
  searchable boolean NOT NULL DEFAULT false,
  embed text NOT NULL DEFAULT 'off' CHECK (embed IN ('off', 'sites', 'anywhere')),
  sites text[] NOT NULL DEFAULT '{}' CHECK (cardinality(sites) <= 20),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (embed <> 'sites' OR cardinality(sites) > 0)
);
CREATE INDEX public_page_searchable ON public_page (updated_at DESC) WHERE searchable;
