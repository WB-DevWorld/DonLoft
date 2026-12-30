import { createPrivateKey, type KeyObject } from 'node:crypto'

export interface Config {
  /** 'dev' trusts an X-Dev-Person header and must never face the public internet. */
  authMode: 'dev' | 'oidc'
  defaultQuotaBytes: number
  /** Storage a new team workspace starts with. */
  teamQuotaBytes: number
  /** With test sign-in only: organizations and their members, in place of AccessLobby's. */
  devTeams: DevTeam[]
  maxUploadBytes: number
  partSize: number
  uploadTtlSeconds: number
  /** The ClamAV daemon that checks every new file, or null while there is none (docs/33-file-safety.md). */
  scanner: { host: string; port: number } | null
  /** Larger files are not sent to the scanner. Its own limits must be at least this. */
  scanMaxBytes: number
  /** The socket of the closed service that opens documents, or empty while there is none (docs/document-previews.md). */
  documents: string
  /** Whether files are found by the words inside them (docs/text-search.md). */
  textSearch: boolean
  /** Days an item stays in trash before it is emptied automatically; 0 keeps trash until emptied by hand. */
  trashRetentionDays: number
  /** Days between asking to close an account and its end. Until then the person can change their mind. */
  accountClosingDays: number
  /** Requests per minute for one signed-in person (0 = no limit). */
  rateLimitPerPerson: number
  /** Requests per minute from one address, before sign-in is checked (0 = no limit). */
  rateLimitPerIp: number
  /** Sign-in starts per minute from one address (0 = no limit). */
  signInLimitPerIp: number
  /** What one workspace's links and public pages may send in a day, in bytes (0 = no limit). */
  publicDailyBytes: number
  /** Uploads one storage scope may have open at once. */
  maxOpenUploads: number
  /** Header carrying the real client address behind a proxy, e.g. cf-connecting-ip; empty uses the connection. */
  clientIpHeader: string
  /** Let webhooks go to http:// and private addresses. For local tests only; refused in production. */
  webhooksAllowLocal: boolean
  /** The same for storage that customers move their files to. */
  exportsAllowLocal: boolean
  /** Seals the storage keys customers lend for moving out (src/sealed.ts). Empty: a new key at each start. */
  secretsKey: string
  /** Who may connect apps (docs/31-apps.md): their principal IDs, or '*' for everyone who can sign in. */
  appDevelopers: string[] | '*'
  /** Apps that everyone who can sign in may hand files to, by AccessLobby ID. Others only by who connected them. */
  sharedApps: string[]
  /** Answer GET /metrics, which asks for no sign-in. Only where a password or private network stands in front. */
  metrics: boolean
  /** The report the backup container writes, for GET /health/backups/ok. */
  backupStatus: string
  /** Who may see DonLoft's own figures and set plans: AccessLobby person IDs (GET /v1/operator/access). */
  operators: string[]
  /** Web origins allowed to call the API from a browser, e.g. https://donloft.example. */
  corsOrigins: string[]
  /** Where people open DonLoft, for links in emails, e.g. https://donloft.example. */
  siteUrl: string
  /** AccessLobby's website, where people verify their email address; empty leaves the link out. */
  accessLobbyWeb: string
  /** The SMTP service that sends DonLoft's email, or null while there is none. */
  email: EmailConfig | null
  /** AccessLobby (or any OpenID Connect provider) settings, required in oidc mode. */
  oidc: OidcConfig | null
  /** The service that asks AccessLobby whether accounts and memberships still stand (src/standing.ts). Null: never asked. */
  standing: { serviceId: string; key: KeyObject } | null
}

export interface DevTeam {
  id: string
  name: string
  status?: 'active' | 'suspended'
  /** Test sign-in name to role in the organization. */
  members: Record<string, 'owner' | 'administrator' | 'member'>
}

export interface EmailConfig {
  host: string
  port: number
  /** 'none' is only for local tests; refused in production. */
  tls: 'implicit' | 'starttls' | 'none'
  user: string
  password: string
  /** The sender, e.g. DonLoft <hello@donloft.example>. */
  from: string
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
  /** AccessLobby's website, where people choose the organization DonLoft may see. */
  accessLobbyWeb: string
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

/** The draft terms and privacy notice name this number (app/legal/details.ts); a test keeps them equal. */
export const ACCOUNT_CLOSING_DAYS = 30
function atLeastOne(name: string, n: number) {
  if (n < 1) throw new Error(`${name} must be at least 1`)
  return n
}

function list(v = ''): string[] | '*' {
  const ids = v.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
  return ids.includes('*') ? '*' : ids
}

/** AccessLobby IDs, as they are written on the app's page there. */
function appIds(v = ''): string[] {
  const ids = v.split(',').map((x) => x.trim().toLowerCase().replace(/^machine-/, '')).filter(Boolean)
  const bad = ids.find((x) => !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x))
  if (bad) throw new Error('DONLOFT_SHARED_APPS must hold AccessLobby app IDs separated by commas')
  return ids
}

function need(env: NodeJS.ProcessEnv, name: string, because = 'DONLOFT_OIDC_ISSUER') {
  const v = env[name]
  if (!v) throw new Error(`${name} is required when ${because} is set`)
  return v
}

/** https://stagingapi.accesslobby.com is behind https://staging.accesslobby.com; https://api. is behind https://app. */
export const websiteOf = (api: string) => api.replace(/^(https?:\/\/)(\w+)api\./, '$1$2.').replace(/^(https?:\/\/)api\./, '$1app.')

/** Off until both are set. The key is a PEM file, as it is or on one line in base64. No message shows it. */
function standingConfig(env: NodeJS.ProcessEnv): Config['standing'] {
  const id = (env.DONLOFT_STANDING_SERVICE_ID ?? '').trim().toLowerCase().replace(/^machine-/, '')
  const given = (env.DONLOFT_STANDING_KEY ?? '').trim()
  if (!id && !given) return null
  if (!id || !given) throw new Error('Set DONLOFT_STANDING_SERVICE_ID and DONLOFT_STANDING_KEY together, or neither')
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new Error('DONLOFT_STANDING_SERVICE_ID must be the ID of the service in AccessLobby')
  need(env, 'DONLOFT_OIDC_ISSUER', 'DONLOFT_STANDING_KEY')
  need(env, 'DONLOFT_ACCESSLOBBY_API', 'DONLOFT_STANDING_KEY')
  let key: KeyObject | null = null
  try {
    key = createPrivateKey(given.includes('-----BEGIN') ? given.replaceAll('\\n', '\n') : Buffer.from(given, 'base64').toString())
  } catch {
    /* said below, without the key */
  }
  const d = key?.asymmetricKeyDetails
  if (!key || !(d?.namedCurve === 'prime256v1' || (key.asymmetricKeyType === 'rsa' && (d?.modulusLength ?? 0) >= 2048)))
    throw new Error('DONLOFT_STANDING_KEY must be a private key, P-256 or RSA of at least 2048 bits, as PEM text or its base64')
  return { serviceId: id, key }
}

/** Email is off until DONLOFT_SMTP_HOST is set. */
function emailConfig(env: NodeJS.ProcessEnv): EmailConfig | null {
  const host = env.DONLOFT_SMTP_HOST
  if (!host) return null
  const port = int(env.DONLOFT_SMTP_PORT, 587)
  const tls = (env.DONLOFT_SMTP_TLS || (port === 465 || port === 2465 ? 'implicit' : 'starttls')) as EmailConfig['tls']
  if (!['implicit', 'starttls', 'none'].includes(tls)) throw new Error('DONLOFT_SMTP_TLS must be implicit or starttls')
  if (tls === 'none' && env.NODE_ENV === 'production') throw new Error('Email must be sent encrypted: DONLOFT_SMTP_TLS=none is for local tests')
  const from = need(env, 'DONLOFT_EMAIL_FROM', 'DONLOFT_SMTP_HOST')
  if (!/^[^<>\r\n]*<?[^\s<>@]+@[^\s<>@]+>?$/.test(from)) throw new Error('DONLOFT_EMAIL_FROM must be an address, such as DonLoft <hello@donloft.example>')
  return { host, port, tls, user: env.DONLOFT_SMTP_USER ?? '', password: env.DONLOFT_SMTP_PASSWORD ?? '', from }
}

/** Whether COMPOSE_PROFILES, the deploy's switch for optional containers, starts this one. */
const started = (env: NodeJS.ProcessEnv, profile: string) =>
  (env.COMPOSE_PROFILES ?? '').split(',').some((p) => p.trim() === profile || p.trim() === '*')

/** host:port, or only a host when it listens on clamd's usual port. */
function scannerAt(v = ''): Config['scanner'] {
  if (!v.trim()) return null
  const m = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(v.trim())
  const port = Number(m?.[2] ?? 3310)
  if (!m || port < 1 || port > 65535) throw new Error('DONLOFT_SCANNER must be host:port, such as scanner:3310')
  return { host: m[1]!, port }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const authMode = (env.DONLOFT_AUTH_MODE ?? 'oidc') as Config['authMode']
  if (authMode !== 'dev' && authMode !== 'oidc') throw new Error('DONLOFT_AUTH_MODE must be dev or oidc')
  if (authMode === 'dev' && env.NODE_ENV === 'production' && env.DONLOFT_ALLOW_DEV_AUTH !== '1')
    throw new Error('Dev sign-in is off in production. Set DONLOFT_ALLOW_DEV_AUTH=1 only on a closed staging host.')
  const secretsKey = env.DONLOFT_SECRETS_KEY ?? ''
  if (secretsKey && secretsKey.length < 32) throw new Error('DONLOFT_SECRETS_KEY must have at least 32 characters')
  // Said at the start, not when the first photo is opened (src/media-addresses.ts reads it).
  if (env.DONLOFT_MEDIA_SIGNING_SECRET && env.DONLOFT_MEDIA_SIGNING_SECRET.length < 32) throw new Error('DONLOFT_MEDIA_SIGNING_SECRET must have at least 32 characters')
  const email = emailConfig(env)
  const siteUrl = (env.DONLOFT_SITE_URL || (env.DONLOFT_OIDC_REDIRECT_URI ? new URL(env.DONLOFT_OIDC_REDIRECT_URI).origin : '')).replace(/\/+$/, '')
  if (email && !siteUrl) throw new Error('DONLOFT_SITE_URL is required when DONLOFT_SMTP_HOST is set')
  return {
    authMode,
    siteUrl,
    accessLobbyWeb: (env.DONLOFT_ACCESSLOBBY_WEB ?? '').replace(/\/+$/, ''),
    email,
    standing: standingConfig(env),
    defaultQuotaBytes: int(env.DONLOFT_DEFAULT_QUOTA_BYTES, 2 * 1024 ** 3),
    teamQuotaBytes: int(env.DONLOFT_TEAM_QUOTA_BYTES, 2 * 1024 ** 3),
    devTeams: authMode === 'dev' && env.DONLOFT_DEV_TEAMS ? (JSON.parse(env.DONLOFT_DEV_TEAMS) as DevTeam[]) : [],
    maxUploadBytes: int(env.DONLOFT_MAX_UPLOAD_BYTES, 5 * 1024 ** 3),
    partSize: int(env.DONLOFT_PART_SIZE, 8 * 1024 ** 2),
    uploadTtlSeconds: int(env.DONLOFT_UPLOAD_TTL_SECONDS, 24 * 3600),
    scanner: scannerAt(env.DONLOFT_SCANNER || (started(env, 'scanner') ? 'scanner:3310' : '')),
    scanMaxBytes: int(env.DONLOFT_SCAN_MAX_BYTES, 512 * 1024 ** 2),
    documents: env.DONLOFT_DOCUMENTS || (started(env, 'documents') ? '/run/documents/socket' : ''),
    textSearch: env.DONLOFT_TEXT_SEARCH !== 'off',
    trashRetentionDays: int(env.DONLOFT_TRASH_RETENTION_DAYS, 30),
    accountClosingDays: atLeastOne('DONLOFT_ACCOUNT_CLOSING_DAYS', int(env.DONLOFT_ACCOUNT_CLOSING_DAYS, ACCOUNT_CLOSING_DAYS)),
    rateLimitPerPerson: int(env.DONLOFT_RATE_LIMIT_PER_PERSON, 600),
    // An address can be a whole office or thousands of phones on one mobile network. Opening DonLoft
    // takes 14 requests, so this is about 400 openings a minute (docs/ops/load.md).
    rateLimitPerIp: int(env.DONLOFT_RATE_LIMIT_PER_IP, 6000),
    signInLimitPerIp: int(env.DONLOFT_SIGN_IN_LIMIT_PER_IP, 120),
    publicDailyBytes: int(env.DONLOFT_PUBLIC_DAILY_BYTES, 50 * 1024 ** 3),
    maxOpenUploads: int(env.DONLOFT_MAX_OPEN_UPLOADS, 20),
    clientIpHeader: (env.DONLOFT_CLIENT_IP_HEADER ?? '').trim().toLowerCase(),
    webhooksAllowLocal: env.DONLOFT_WEBHOOKS_ALLOW_LOCAL === '1' && env.NODE_ENV !== 'production',
    exportsAllowLocal: env.DONLOFT_EXPORTS_ALLOW_LOCAL === '1' && env.NODE_ENV !== 'production',
    secretsKey,
    appDevelopers: list(env.DONLOFT_APP_DEVELOPERS),
    sharedApps: appIds(env.DONLOFT_SHARED_APPS),
    metrics: env.DONLOFT_METRICS === '1',
    backupStatus: env.DONLOFT_BACKUP_STATUS || '/status/backups.json',
    operators: (env.DONLOFT_OPERATORS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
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
          accessLobbyWeb: (env.DONLOFT_ACCESSLOBBY_WEB || websiteOf(env.DONLOFT_ACCESSLOBBY_API ?? '')).replace(/\/+$/, ''),
          apiAudience: env.DONLOFT_ACCESSLOBBY_AUDIENCE || 'accesslobby-api',
          scope: env.DONLOFT_OIDC_SCOPE ?? 'openid profile email',
          personClaim: env.DONLOFT_OIDC_PERSON_CLAIM ?? 'sub',
          sessionHours: int(env.DONLOFT_SESSION_HOURS, 8),
          allowHttp: env.DONLOFT_OIDC_ALLOW_HTTP === '1' && env.NODE_ENV !== 'production',
        }
      : null,
  }
}
