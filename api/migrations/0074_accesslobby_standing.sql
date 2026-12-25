-- Asking AccessLobby whether people and memberships still stand (src/standing.ts, docs/closing-an-account.md).

-- When the person's AccessLobby account closed, if that is why this account is closing. Such an account is
-- only deleted while AccessLobby has just said so again (confirmed_at).
ALTER TABLE account_closing ADD COLUMN accesslobby_closed_at timestamptz;
ALTER TABLE account_closing ADD COLUMN confirmed_at timestamptz;

CREATE TABLE person_standing (
  principal_id uuid PRIMARY KEY REFERENCES principal (id),
  -- When AccessLobby last answered about this person.
  asked_at timestamptz,
  -- When their AccessLobby account closed, if the answer was that it did.
  closed_at timestamptz,
  -- Somebody kept the DonLoft account although the AccessLobby account closed at this time: that closing
  -- does not start the waiting time again.
  kept_closed_at timestamptz
);
CREATE INDEX person_standing_by_age ON person_standing (asked_at);
