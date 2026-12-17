-- AccessLobby sessions: the issuer's session ID (sid) lets a signed back-channel logout end the
-- matching DonLoft sessions, and the ID token is kept server-side as the hint for issuer logout.
ALTER TABLE browser_session ADD COLUMN sid text;
ALTER TABLE browser_session ADD COLUMN id_token text;
CREATE INDEX browser_session_by_sid ON browser_session (issuer, sid) WHERE sid IS NOT NULL;
CREATE INDEX browser_session_by_subject ON browser_session (issuer, subject);

-- Logout tokens already acted on (their jti), so a replayed token does nothing new.
CREATE TABLE logout_token_seen (
  jti_digest bytea PRIMARY KEY CHECK (length(jti_digest) = 32),
  expires_at timestamptz NOT NULL
);
