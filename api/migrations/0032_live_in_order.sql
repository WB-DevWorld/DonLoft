-- Listing a whole workspace page by page. Without these, every page sorted the workspace again, so
-- opening one of 50,000 files took minutes (docs/ops/load.md).

-- The order the list is shown in: folders first, then by name.
CREATE INDEX entry_live_in_order ON entry (scope_id, ((kind = 'file')::int), normalized_name, id)
  WHERE state = 'active';
-- The folders whose contents are hidden.
CREATE INDEX entry_hidden_folders ON entry (scope_id) WHERE kind = 'folder' AND state <> 'active';
