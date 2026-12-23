-- AccessLobby session receipts: DonLoft asks AccessLobby whether a sign-in is still good, so ending
-- or suspending it there also ends the DonLoft session. The receipt is encrypted with a key made
-- from the browser's cookie, which is never stored, so neither the database nor a backup can use it.
-- Sessions without a receipt (an older AccessLobby) keep their own expiry only.
ALTER TABLE browser_session ADD COLUMN receipt bytea;
ALTER TABLE browser_session ADD COLUMN receipt_checked_at timestamptz;
ALTER TABLE browser_session ADD CONSTRAINT browser_session_receipt_checked
  CHECK ((receipt IS NULL) = (receipt_checked_at IS NULL));
