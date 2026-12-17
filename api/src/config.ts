export interface Config {
  /** 'dev' trusts an X-Dev-Person header and must never face the public internet. */
  authMode: 'dev' | 'oidc'
  defaultQuotaBytes: number
  maxUploadBytes: number
  partSize: number
  uploadTtlSeconds: number
  /** Days an item stays in trash before it is emptied automatically; 0 keeps trash until emptied by hand. */
  trashRetentionDays: number
  /** Web origins allowed to call the API from a browser, e.g. https://donloft.example. */
  corsOrigins: string[]
  /** AccessLobby (or any OpenID Connect provider) settings, required in oidc mode. */
  oidc: OidcConfig | null
}

export interface OidcConfig {
  issuer: string
  clientId: string
  /** Empty for a public client (PKCE only); set for a confidential client. */
  clientSecret: string
  /** The public URL of /auth/callback, registered with the provider. */
  redirectUri: string
  /** Where the issuer sends the browser after "sign out of all apps"; registered too. */
  postLogoutRedirectUri: string
  scope: string
  /**
   * AccessLobby's API (https://stagingapi.accesslobby.com). When set, sign-in resolves the
   * durable person with GET /v1/me and checks GET /v1/application-entry; the access token
   * must be for apiAudience and this client. When empty, personClaim from the ID token is used.
   */
  accessLobbyApi: string
  apiAudience: string
  /** Claim that holds the durable person ID when no AccessLobby API is configured. */
  personClaim: string
  sessionHours: number
  /** Only for local tests against an http:// provider. */
  allowHttp: boolean
}

const int = (v: string | undefined, fallback: number) => {
  if (v === undefined || v === '') return fallback
  const n = Number(v)
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Expected a whole number, got ${v}`)
  return n
}

function need(env: NodeJS.ProcessEnv, name: string) {
  const v = env[name]
  if (!v) throw new Error(`${name} is required when DONLOFT_OIDC_ISSUER is set`)
  return v
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const authMode = (env.DONLOFT_AUTH_MODE ?? 'oidc') as Config['authMode']
  if (authMode !== 'dev' && authMode !== 'oidc') throw new Error('DONLOFT_AUTH_MODE must be dev or oidc')
  if (authMode === 'dev' && env.NODE_ENV === 'production' && env.DONLOFT_ALLOW_DEV_AUTH !== '1')
    throw new Error('Dev sign-in is off in production. Set DONLOFT_ALLOW_DEV_AUTH=1 only on a closed staging host.')
  return {
    authMode,
    defaultQuotaBytes: int(env.DONLOFT_DEFAULT_QUOTA_BYTES, 2 * 1024 ** 3),
    maxUploadBytes: int(env.DONLOFT_MAX_UPLOAD_BYTES, 5 * 1024 ** 3),
    partSize: int(env.DONLOFT_PART_SIZE, 8 * 1024 ** 2),
    uploadTtlSeconds: int(env.DONLOFT_UPLOAD_TTL_SECONDS, 24 * 3600),
    trashRetentionDays: int(env.DONLOFT_TRASH_RETENTION_DAYS, 30),
    corsOrigins: (env.DONLOFT_CORS_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    oidc: env.DONLOFT_OIDC_ISSUER
      ? {
          issuer: env.DONLOFT_OIDC_ISSUER,
          clientId: need(env, 'DONLOFT_OIDC_CLIENT_ID'),
          clientSecret: env.DONLOFT_OIDC_CLIENT_SECRET ?? '',
          redirectUri: need(env, 'DONLOFT_OIDC_REDIRECT_URI'),
          postLogoutRedirectUri:
            env.DONLOFT_OIDC_POST_LOGOUT_URI || new URL('/server/', need(env, 'DONLOFT_OIDC_REDIRECT_URI')).href,
          accessLobbyApi: (env.DONLOFT_ACCESSLOBBY_API ?? '').replace(/\/+$/, ''),
          apiAudience: env.DONLOFT_ACCESSLOBBY_AUDIENCE || 'accesslobby-api',
          scope: env.DONLOFT_OIDC_SCOPE ?? 'openid profile email',
          personClaim: env.DONLOFT_OIDC_PERSON_CLAIM ?? 'sub',
          sessionHours: int(env.DONLOFT_SESSION_HOURS, 8),
          allowHttp: env.DONLOFT_OIDC_ALLOW_HTTP === '1' && env.NODE_ENV !== 'production',
        }
      : null,
  }
}
