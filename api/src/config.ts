export interface Config {
  /** 'dev' trusts an X-Dev-Person header and must never face the public internet. */
  authMode: 'dev' | 'oidc'
  defaultQuotaBytes: number
  maxUploadBytes: number
  partSize: number
  uploadTtlSeconds: number
  /** Web origins allowed to call the API from a browser, e.g. https://donloft.example. */
  corsOrigins: string[]
}

const int = (v: string | undefined, fallback: number) => {
  if (v === undefined || v === '') return fallback
  const n = Number(v)
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Expected a whole number, got ${v}`)
  return n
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
    corsOrigins: (env.DONLOFT_CORS_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  }
}
