-- Server-held browser sessions for AccessLobby sign-in (docs/05: OIDC code flow with PKCE,
-- tokens kept on the server, an HttpOnly same-site cookie and CSRF protection on writes).
-- Only digests of the cookie value and of the login state are stored.

CREATE TABLE auth_attempt (
  state_digest bytea PRIMARY KEY CHECK (length(state_digest) = 32),
  code_verifier text NOT NULL,
  nonce text NOT NULL,
  return_to text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX auth_attempt_by_expiry ON auth_attempt (expires_at);

CREATE TABLE browser_session (
  token_digest bytea PRIMARY KEY CHECK (length(token_digest) = 32),
  principal_id uuid NOT NULL REFERENCES principal (id),
  issuer text NOT NULL,
  subject text NOT NULL,
  csrf_token text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX browser_session_by_principal ON browser_session (principal_id);
CREATE INDEX browser_session_by_expiry ON browser_session (expires_at);
