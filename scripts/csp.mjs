// The web app's Content Security Policy. deploy/staging/Caddyfile and deploy/production/Caddyfile
// send exactly this text (tests/csp.test.ts checks), and the browser tests run under it.
// Inline scripts stay allowed because the static Next.js export bootstraps with inline <script>
// tags; everything else is limited to this site: no outside scripts, no plugins, no framing, and
// data can only be sent back to this site. When files go straight to storage, the Caddyfiles add
// that one address (DONLOFT_S3_PUBLIC_ENDPOINT) to connect-src through {$STORAGE_CONNECT}.
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ')

/** The policy line in the Caddyfiles; STORAGE_CONNECT is empty or a space and one address. */
export const CADDY_CSP = CSP.replace("connect-src 'self'", "connect-src 'self'{$STORAGE_CONNECT}")

/** The same policy for a test setup where the API (and storage) run on other origins. */
export const cspWithApi = (api, storage = '') =>
  CSP.replace("connect-src 'self'", `connect-src 'self' ${api} ${storage}`.trimEnd())
    .replace("img-src 'self'", `img-src 'self' ${api}`)
    .replace("media-src 'self'", `media-src 'self' ${api}`)
