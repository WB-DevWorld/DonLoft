-- What DonLoft knows about the safety of stored bytes (src/safety.ts, docs/33-file-safety.md). It belongs to
-- the content, so every file and version made of the same bytes has the same answer.
--   unscanned  no virus scanner was set up when it arrived; usable
--   pending    waiting for the scanner; nobody can open or share it yet
--   clean      the scanner found nothing; usable
--   skipped    the scanner could not check all of it (too large or too complex); usable, and marked
--   blocked    kept, but nobody can open or share it
-- Files stored before this migration are 'unscanned' and stay usable.
ALTER TABLE content
  ADD COLUMN safety text NOT NULL DEFAULT 'unscanned'
    CHECK (safety IN ('unscanned', 'pending', 'clean', 'skipped', 'blocked')),
  ADD COLUMN safety_reason text CHECK (length(safety_reason) BETWEEN 1 AND 64),
  -- The scanner's own words, such as a virus name. For DonLoft's staff only.
  ADD COLUMN safety_detail text CHECK (length(safety_detail) <= 300),
  ADD COLUMN checked_by text CHECK (length(checked_by) <= 200),
  ADD COLUMN checked_at timestamptz;
CREATE INDEX content_blocked ON content (checked_at) WHERE safety = 'blocked';
CREATE INDEX content_unscanned ON content (created_at) WHERE safety = 'unscanned';

-- One row per content waiting for the scanner; it goes when there is an answer.
CREATE TABLE scan_job (
  scope_id uuid NOT NULL,
  content_id uuid NOT NULL,
  -- 0: somebody waits for this file. 1: a file that is already usable, checked when there is time.
  priority smallint NOT NULL DEFAULT 0 CHECK (priority IN (0, 1)),
  attempts integer NOT NULL DEFAULT 0,
  lease_until timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, content_id),
  FOREIGN KEY (scope_id, content_id) REFERENCES content (scope_id, id)
);
CREATE INDEX scan_job_due ON scan_job (priority, created_at);
