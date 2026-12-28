-- Large files sent to a file request, in parts, by people without an account (src/routes/uploads.ts).
-- request_id: the request it goes to; actor_id is then the request's owner. No foreign key: a request
-- can be removed while a file is on its way, and that upload then expires.
ALTER TABLE upload ADD COLUMN request_id uuid;
CREATE INDEX upload_request_idx ON upload (scope_id, request_id) WHERE request_id IS NOT NULL;
