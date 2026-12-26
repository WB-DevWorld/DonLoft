-- When the copy people get turns out damaged and another copy reads well, that one is served instead
-- (src/reread.ts). The damaged one stays until an operator asks for it to be deleted.
ALTER TABLE storage_damage DROP CONSTRAINT storage_damage_found_check;
-- missing and size: also counted by the daily report (src/inventory.ts); here so that another copy can take over.
ALTER TABLE storage_damage ADD CONSTRAINT storage_damage_found_check CHECK (found IN ('contents', 'unreadable', 'unproven', 'missing', 'size'));
-- Asked by an operator. The job remove-damaged-copies first reads the served copy from beginning to end again.
ALTER TABLE storage_damage ADD COLUMN remove_asked_at timestamptz;

-- Every time another copy took over. IDs only, and no reference to the file: the record outlives it.
CREATE TABLE storage_repair (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_id uuid NOT NULL,
  content_id uuid NOT NULL,
  -- The damaged copy.
  placement_id uuid NOT NULL,
  found text NOT NULL,
  from_account text NOT NULL,
  to_account text NOT NULL,
  repaired_at timestamptz NOT NULL DEFAULT now(),
  -- When the damaged copy was deleted, if an operator asked for that.
  removed_at timestamptz
);
CREATE INDEX storage_repair_by_copy ON storage_repair (scope_id, placement_id);
