-- Files a connected app stores for a limited time (docs/31-apps.md). Only an app's own storage can
-- have them, and only the upload that makes the file can say so.
ALTER TABLE upload ADD COLUMN keep_hours integer CHECK (keep_hours BETWEEN 1 AND 8760);
ALTER TABLE entry ADD COLUMN expires_at timestamptz CHECK (expires_at IS NULL OR kind = 'file');
CREATE INDEX entry_temporary ON entry (expires_at) WHERE expires_at IS NOT NULL AND state = 'active';
