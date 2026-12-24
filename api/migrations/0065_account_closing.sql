-- Closing a DonLoft account (src/account.ts, docs/34-closing-an-account.md). The AccessLobby account is not
-- DonLoft's and stays.

-- closing: its owner asked to close their account. They can read and download, change nothing, and
-- everyone else is kept out as with a suspended workspace. Changing their mind makes it active again.
ALTER TABLE storage_scope DROP CONSTRAINT storage_scope_state_check;
ALTER TABLE storage_scope ADD CONSTRAINT storage_scope_state_check
  CHECK (state IN ('active', 'suspended', 'closing', 'closed'));
-- A closing workspace keeps its place, like a suspended one.
DROP INDEX storage_scope_one_personal;
CREATE UNIQUE INDEX storage_scope_one_personal ON storage_scope (owner_ref)
  WHERE kind = 'personal' AND state IN ('active', 'suspended', 'closing');

-- One row for each person who asked. Changing one's mind deletes it.
CREATE TABLE account_closing (
  principal_id uuid PRIMARY KEY REFERENCES principal (id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  -- Nothing is deleted before this.
  closes_at timestamptz NOT NULL,
  -- The person's name, identity and access are gone, and nobody can open the files.
  closed_at timestamptz,
  -- Nothing of it is left to delete. Later than closed_at while something must be kept as evidence.
  finished_at timestamptz,
  CHECK (finished_at IS NULL OR closed_at IS NOT NULL)
);
CREATE INDEX account_closing_open ON account_closing (closes_at) WHERE finished_at IS NULL;

-- A person is only ever disabled because their account closed. A restored backup may hold such a
-- person without the row above: closeDueAccounts finds them here and closes the account again.
CREATE INDEX principal_disabled ON principal (id) WHERE kind = 'person' AND status = 'disabled';
