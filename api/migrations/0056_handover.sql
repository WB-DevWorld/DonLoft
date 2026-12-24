-- Who looks after an item in a team workspace, when that is not the person who added it. The
-- organization owns it either way, and created_by keeps saying who added it.
ALTER TABLE entry ADD COLUMN responsible_id uuid REFERENCES principal (id);
