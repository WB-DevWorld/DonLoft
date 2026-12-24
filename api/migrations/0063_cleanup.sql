-- Keeping and cleaning up (docs/32-keeping-files.md). Nothing here deletes anything by itself: a
-- workspace without a row in version_rule keeps every version, and Trash keeps its 30 days.

-- An earlier version removed by a person or by the workspace's rule. The row stays, because old
-- shares and handoffs point at it and the numbers of the other versions must not change.
ALTER TABLE file_version ADD COLUMN removed_at timestamptz;

-- How long earlier versions stay, chosen by a workspace's owner. A version goes only when it is not
-- among the newest keep_latest and was replaced more than keep_days ago.
CREATE TABLE version_rule (
  scope_id uuid PRIMARY KEY REFERENCES storage_scope (id),
  keep_latest integer NOT NULL CHECK (keep_latest BETWEEN 1 AND 1000),
  keep_days integer NOT NULL CHECK (keep_days BETWEEN 1 AND 3650),
  set_by uuid NOT NULL REFERENCES principal (id),
  set_at timestamptz NOT NULL DEFAULT now(),
  -- Nothing is removed before this, so there is time to change one's mind.
  starts_at timestamptz NOT NULL
);

-- Days in Trash for workspaces with this plan. Null: the server's own number (30).
ALTER TABLE plan ADD COLUMN trash_days integer CHECK (trash_days BETWEEN 1 AND 3650);
-- The days promised when an item went to Trash (0: until deleted by hand), so that a plan changed
-- later never shortens them. Null for items trashed before this migration: the server's number.
ALTER TABLE entry ADD COLUMN trash_days integer CHECK (trash_days >= 0);
CREATE INDEX entry_in_trash ON entry (trashed_at) WHERE state = 'trashed';

-- A held file no longer needs the contents of versions removed before the hold (0033 looked at all of
-- them, so deleting a copy that shares those contents would have been refused).
CREATE OR REPLACE FUNCTION refuse_retiring_held() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM file_version v WHERE v.scope_id = OLD.scope_id AND v.content_id = OLD.content_id
      AND v.removed_at IS NULL AND file_is_held(v.scope_id, v.file_id)) THEN
    RAISE EXCEPTION 'file is held' USING ERRCODE = 'DL001';
  END IF;
  RETURN NEW;
END $$;
