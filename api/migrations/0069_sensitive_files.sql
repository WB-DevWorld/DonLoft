-- Identity, money and legal files (docs/35-sensitive-files.md). A label on a folder covers everything
-- in it. Whatever is labelled has no public links, and people it is shared with lose it after a while.
ALTER TABLE entry ADD COLUMN sensitivity text CHECK (sensitivity IN ('identity', 'money', 'legal'));
CREATE INDEX entry_labelled ON entry (scope_id) WHERE sensitivity IS NOT NULL;

-- As before (0054), except that sharing a folder does not give away what is labelled inside it. When the
-- shared folder is labelled itself, or is in a labelled folder, everything in it was shared on purpose.
CREATE OR REPLACE VIEW share_reach AS
WITH RECURSIVE down AS (
  SELECT g.scope_id, g.id AS grant_id, e.id AS entry_id, t.labelled
  FROM access_grant g
  CROSS JOIN LATERAL (
    WITH RECURSIVE up AS (
      SELECT f.parent_id, f.sensitivity FROM entry f WHERE f.scope_id = g.scope_id AND f.id = g.file_id
      UNION ALL
      SELECT p.parent_id, p.sensitivity FROM entry p JOIN up ON p.scope_id = g.scope_id AND p.id = up.parent_id
    ) SELECT count(up.sensitivity) > 0 AS labelled FROM up
  ) t
  JOIN entry e ON e.scope_id = g.scope_id AND e.parent_id = g.file_id AND e.state = 'active' AND (t.labelled OR e.sensitivity IS NULL)
  WHERE g.version_id IS NULL AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())
    AND NOT EXISTS (SELECT 1 FROM share_cut c WHERE c.scope_id = g.scope_id AND c.grant_id = g.id AND c.entry_id = e.id)
  UNION ALL
  SELECT d.scope_id, d.grant_id, e.id, d.labelled
  FROM down d JOIN entry e ON e.scope_id = d.scope_id AND e.parent_id = d.entry_id AND e.state = 'active' AND (d.labelled OR e.sensitivity IS NULL)
  WHERE NOT EXISTS (SELECT 1 FROM share_cut c WHERE c.scope_id = d.scope_id AND c.grant_id = d.grant_id AND c.entry_id = e.id)
) SELECT scope_id, grant_id, entry_id FROM down;
