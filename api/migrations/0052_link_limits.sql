-- Review links: several per file, each with its own note, password and download limit.
-- A public page is still one per file, because it is the file's address.
ALTER TABLE file_link
  ADD COLUMN label text CHECK (length(label) BETWEEN 1 AND 80),
  -- scrypt, salted (src/linkpass.ts). Never the password itself.
  ADD COLUMN password_hash text,
  -- Signs what a visitor's browser keeps after the password or a counted download. Replaced when
  -- the password changes, which ends every earlier opening.
  ADD COLUMN pass_key text NOT NULL DEFAULT (gen_random_uuid()::text || gen_random_uuid()::text),
  ADD COLUMN max_downloads integer CHECK (max_downloads BETWEEN 1 AND 100000),
  ADD COLUMN downloads integer NOT NULL DEFAULT 0 CHECK (downloads >= 0),
  ADD COLUMN last_download_at timestamptz,
  ADD CONSTRAINT file_link_limits_review CHECK (kind = 'review' OR (password_hash IS NULL AND max_downloads IS NULL AND label IS NULL));
DROP INDEX file_link_one_active;
CREATE UNIQUE INDEX file_link_one_public ON file_link (scope_id, file_id) WHERE kind = 'public' AND revoked_at IS NULL;
CREATE INDEX file_link_live_review ON file_link (scope_id, file_id) WHERE kind = 'review' AND revoked_at IS NULL;
