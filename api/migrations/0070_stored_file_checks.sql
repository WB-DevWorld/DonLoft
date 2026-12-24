-- Stored files are read again, a sample every day, to notice damage (src/reread.ts). checked_at is
-- when a copy was last looked at like this, or read back after a move.
ALTER TABLE placement ADD COLUMN checked_at timestamptz;
CREATE INDEX placement_to_check ON placement (account_id, checked_at NULLS FIRST, verified_at) WHERE status = 'verified';

-- Copies that did not read back as what was saved. A row goes when the copy reads well again, or with it.
CREATE TABLE storage_damage (
  scope_id uuid NOT NULL,
  placement_id uuid NOT NULL,
  -- contents: other bytes than were saved. unreadable: it is there, but reading fails.
  -- unproven: it differs from a SHA-256 that only the uploader worked out, so that may be what is wrong.
  found text NOT NULL CHECK (found IN ('contents', 'unreadable', 'unproven')),
  first_found_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_id, placement_id),
  FOREIGN KEY (scope_id, placement_id) REFERENCES placement (scope_id, id) ON DELETE CASCADE
);

-- Old copies left by a move now stay 97 days instead of 15: longer than the backups kept elsewhere.
UPDATE placement SET retire_after = retire_after + interval '82 days' WHERE retire_after IS NOT NULL;
UPDATE preview_old_copy SET retire_after = retire_after + interval '82 days';
