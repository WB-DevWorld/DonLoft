-- Uploads written straight into their final object (src/routes/uploads.ts), by the browser through
-- signed addresses or by the API, without staging copies that are read back.
-- account_id: the store the upload began on, so a change of provider never strands it.
-- object_key: the final object; provider_upload_id: the provider's multipart upload, if any.
-- sweep_after: an ended upload is cleaned again once every signed address has expired.
ALTER TABLE upload ADD COLUMN account_id text;
ALTER TABLE upload ADD COLUMN object_key text;
ALTER TABLE upload ADD COLUMN provider_upload_id text;
ALTER TABLE upload ADD COLUMN sweep_after timestamptz;
CREATE INDEX upload_sweep_idx ON upload (sweep_after) WHERE sweep_after IS NOT NULL;
-- A part is claimed (its SHA-256 fixed) before it is sent, and stored once the bytes are there.
ALTER TABLE upload_part ADD COLUMN stored boolean NOT NULL DEFAULT true;
-- whole: DonLoft hashed every byte of the file. parts: every part was checked against its SHA-256
-- on arrival, and the file's SHA-256 was computed by the uploader.
ALTER TABLE content ADD COLUMN digest_basis text NOT NULL DEFAULT 'whole'
  CHECK (digest_basis IN ('whole', 'parts'));
