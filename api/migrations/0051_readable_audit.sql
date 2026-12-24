-- Audit records can be read by DonLoft's staff (GET /v1/operator/audit). detail holds what the
-- action needs to make sense later, such as why something was blocked. Never file names or links.
ALTER TABLE audit_event ADD COLUMN detail jsonb NOT NULL DEFAULT '{}';
CREATE INDEX audit_event_recent ON audit_event (at DESC, id DESC);
CREATE INDEX audit_event_by_target ON audit_event (target_id, at DESC);
CREATE INDEX audit_event_by_request ON audit_event (request_id);
-- Finding a file by one of its versions, or an upload by its ID alone, for support.
CREATE INDEX file_version_by_id ON file_version (id);
CREATE INDEX entry_by_id ON entry (id);
CREATE INDEX upload_by_id ON upload (id);
CREATE INDEX upload_by_file ON upload (scope_id, file_id);
