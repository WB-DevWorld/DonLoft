-- Telling a person that their account is closing, and that it has closed (docs/closing-an-account.md).

-- The verified address of whoever asked, for the message on the last day: by then no session holds it.
-- Only while email is switched on. It goes when the account closes or is kept.
ALTER TABLE account_closing ADD COLUMN email text CHECK (length(email) BETWEEN 3 AND 254);

ALTER TABLE email_message DROP CONSTRAINT email_message_kind_check;
ALTER TABLE email_message ADD CONSTRAINT email_message_kind_check
  CHECK (kind IN ('invite', 'request_received', 'account_closing', 'account_closed'));
