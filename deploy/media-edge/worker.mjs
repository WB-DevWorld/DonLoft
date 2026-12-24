// The media address (media.donloft.com). It serves the sizes DonLoft makes, never originals:
//   /s/{scope}/{name}.{ext}?e=&k=&s=  signed, private: checked on every request, never kept on devices
//   /p/{name}.{ext}                   public: published sizes, kept a day on devices
// It holds one secret, the master key; each key ID's key is derived from it (sign.mjs). A size
// that was withdrawn, or a key that was revoked, is refused even when this data centre has it.
// Every refusal is a bare 404 that names nothing.
import { sign } from './sign.mjs'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const SIGNED = new RegExp(`^/s/(${UUID})/(${UUID})\\.(webp|jpg|mp4|m4a)$`)
const PUBLIC = new RegExp(`^/p/(${UUID})\\.(webp|jpg|mp4|m4a)$`)
const KID = /^[a-z0-9.-]{1,64}$/
const TYPES = { webp: 'image/webp', jpg: 'image/jpeg', mp4: 'video/mp4', m4a: 'audio/mp4' }
/** Longest life of a signed address. DonLoft mints 5 minutes; apps may mint up to an hour. */
export const MAX_LIFE = 3600
/** Kept in one data centre's cache at most this long, and only up to this size. */
const CACHE_SECONDS = 86400
const CACHE_MAX_BYTES = 100 * 1024 * 1024

const notFound = () => new Response(null, { status: 404 })

/** Equal-time comparison, so a guess learns nothing from how long the refusal took. */
function same(a, b) {
  if (typeof a !== 'string' || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

async function withdrawn(env, keys) {
  const found = await Promise.all(keys.map((k) => env.WITHDRAWN.get(k)))
  return found.some((v) => v !== null)
}

/** One `bytes=a-b`, `bytes=a-` or `bytes=-n` range; null for none, 'bad' when it cannot be met. */
function parseRange(header, size) {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return 'bad'
  let start, end
  if (m[1] === '') {
    const n = Number(m[2])
    if (n === 0) return 'bad'
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  }
  if (start >= size || start > end) return 'bad'
  return { start, end }
}

async function serve(request, env, ctx, key, ext, cacheControl) {
  const headers = new Headers({
    'Content-Type': TYPES[ext],
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Accept-Ranges': 'bytes',
  })
  const range = request.headers.get('range')
  const cacheKey = new Request(`https://media-cache.invalid/${key}`)
  const cache = globalThis.caches?.default

  // Whole answers only: a hit still went through the signature and withdrawal checks above.
  let hit = !range && cache ? await cache.match(cacheKey) : undefined
  let etag, size, body
  if (hit) {
    etag = hit.headers.get('etag')
    size = Number(hit.headers.get('content-length'))
  } else {
    const head = await env.MEDIA.head(key)
    if (!head) return notFound()
    etag = head.httpEtag
    size = head.size
  }
  headers.set('ETag', etag)
  const inm = request.headers.get('if-none-match')
  if (inm && inm.split(',').some((t) => t.trim() === etag || t.trim() === '*'))
    return new Response(null, { status: 304, headers })

  const r = parseRange(range, size)
  if (r === 'bad') {
    headers.set('Content-Range', `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }
  if (r) {
    headers.set('Content-Range', `bytes ${r.start}-${r.end}/${size}`)
    headers.set('Content-Length', String(r.end - r.start + 1))
    if (request.method === 'HEAD') return new Response(null, { status: 206, headers })
    const obj = await env.MEDIA.get(key, {
      range: { offset: r.start, length: r.end - r.start + 1 },
    })
    if (!obj) return notFound()
    return new Response(obj.body, { status: 206, headers })
  }
  headers.set('Content-Length', String(size))
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
  if (hit) return new Response(hit.body, { status: 200, headers })
  const obj = await env.MEDIA.get(key)
  if (!obj) return notFound()
  if (cache && size <= CACHE_MAX_BYTES) {
    const [mine, kept] = obj.body.tee()
    body = mine
    const stored = new Response(kept, {
      headers: {
        'Cache-Control': `max-age=${CACHE_SECONDS}`,
        'Content-Length': String(size),
        ETag: etag,
      },
    })
    const put = cache.put(cacheKey, stored)
    if (ctx?.waitUntil) ctx.waitUntil(put)
    else await put
  } else body = obj.body
  return new Response(body, { status: 200, headers })
}

export default {
  /**
   * env.MEDIA: R2 bucket with the sizes. env.WITHDRAWN: KV of withdrawn sizes and revoked keys.
   * env.MEDIA_SIGNING_SECRET: master key, the same as the API's.
   */
  async fetch(request, env, ctx) {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD')
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
      const url = new URL(request.url)
      const s = SIGNED.exec(url.pathname)
      if (s) {
        const [, scope, name, ext] = s
        const e = url.searchParams.get('e') ?? ''
        const kid = url.searchParams.get('k') ?? ''
        const now = Math.floor(Date.now() / 1000)
        if (!/^\d{1,12}$/.test(e) || !KID.test(kid) || !env.MEDIA_SIGNING_SECRET) return notFound()
        const exp = Number(e)
        if (now > exp || exp - now > MAX_LIFE) return notFound()
        // An app's key (app.{scope}.{n}) signs only inside the app's own workspace.
        if (kid.startsWith('app.') && kid !== `app.${scope}.${kid.split('.')[2]}`) return notFound()
        if (kid.startsWith('app.') && !/^app\.[0-9a-f-]{36}\.\d+$/.test(kid)) return notFound()
        const want = await sign(env.MEDIA_SIGNING_SECRET, kid, url.pathname, e)
        if (!same(url.searchParams.get('s'), want)) return notFound()
        if (await withdrawn(env, [`w:${scope}/${name}`, `w:${scope}`, `kr:${kid}`]))
          return notFound()
        return await serve(
          request,
          env,
          ctx,
          `renditions/${scope}/${name}.${ext}`,
          ext,
          'private, no-store',
        )
      }
      const p = PUBLIC.exec(url.pathname)
      if (p) {
        const [, name, ext] = p
        if (await withdrawn(env, [`w:p/${name}`])) return notFound()
        return await serve(request, env, ctx, `public/${name}.${ext}`, ext, 'public, max-age=86400')
      }
      return notFound()
    } catch {
      return notFound()
    }
  },
}
