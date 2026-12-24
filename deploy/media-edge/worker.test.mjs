// The media edge against in-memory stand-ins for R2, KV and the data centre's cache.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { sign } from './sign.mjs'
import worker from './worker.mjs'

const MASTER = 'test-master-secret'
const SCOPE = '11111111-2222-4333-8444-555555555555'
const NAME = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const BYTES = new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 256))
const now = () => Math.floor(Date.now() / 1000)

class R2 {
  objects = new Map()
  gets = 0
  put(key, bytes) {
    this.objects.set(key, { bytes, etag: `"etag-${key.length}-${bytes.length}"` })
  }
  async head(key) {
    const o = this.objects.get(key)
    return o ? { size: o.bytes.length, httpEtag: o.etag } : null
  }
  async get(key, opts) {
    const o = this.objects.get(key)
    if (!o) return null
    this.gets++
    const b = opts?.range
      ? o.bytes.slice(opts.range.offset, opts.range.offset + opts.range.length)
      : o.bytes
    return { body: new Response(b).body, size: o.bytes.length, httpEtag: o.etag }
  }
}
class KV {
  values = new Map()
  async get(k) {
    return this.values.has(k) ? this.values.get(k) : null
  }
}
class Cache {
  kept = new Map()
  async match(req) {
    const r = this.kept.get(req.url)
    return r ? new Response(r.bytes, { headers: r.headers }) : undefined
  }
  async put(req, res) {
    this.kept.set(req.url, { bytes: new Uint8Array(await res.arrayBuffer()), headers: res.headers })
  }
}

let env, cache
beforeEach(() => {
  cache = new Cache()
  globalThis.caches = { default: cache }
  env = { MEDIA: new R2(), WITHDRAWN: new KV(), MEDIA_SIGNING_SECRET: MASTER }
  env.MEDIA.put(`renditions/${SCOPE}/${NAME}.webp`, BYTES)
  env.MEDIA.put(`public/${NAME}.mp4`, BYTES)
})

async function signed({
  kid = 'donloft.1',
  e = now() + 300,
  path = `/s/${SCOPE}/${NAME}.webp`,
  master = MASTER,
} = {}) {
  const s = await sign(master, kid, path, String(e))
  return `https://media.test${path}?e=${e}&k=${kid}&s=${s}`
}
const get = (url, init) => worker.fetch(new Request(url, init), env, {})

test('a good signature serves the size, private and not kept on the device', async () => {
  const r = await get(await signed())
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('cache-control'), 'private, no-store')
  assert.equal(r.headers.get('content-type'), 'image/webp')
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(r.headers.get('cross-origin-resource-policy'), 'cross-origin')
  assert.ok(r.headers.get('etag'))
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), BYTES)
})

test('an app key works in its own workspace only', async () => {
  assert.equal((await get(await signed({ kid: `app.${SCOPE}.1` }))).status, 200)
  const elsewhere = '00000000-0000-4000-8000-000000000000'
  assert.equal((await get(await signed({ kid: `app.${elsewhere}.1` }))).status, 404)
  assert.equal((await get(await signed({ kid: 'app.42.1' }))).status, 404)
})

test('wrong, expired, too-long and malformed signatures are refused with a bare 404', async () => {
  const cases = [
    await signed({ master: 'other' }),
    await signed({ e: now() - 1 }),
    await signed({ e: now() + 3601 }),
    (await signed()).replace(/s=[^&]+/, 's=AAAA'),
    (await signed()).replace(/s=[^&]+$/, ''),
    (await signed()).replace('k=donloft.1', 'k=donloft.2'),
    await signed({ kid: 'Bad_Kid' }),
    (await signed()).replace(/e=\d+/, `e=${now() + 200}`),
  ]
  for (const url of cases) {
    const r = await get(url)
    assert.equal(r.status, 404, url)
    assert.equal(await r.text(), '')
  }
})

test('an hour exactly is allowed', async () => {
  assert.equal((await get(await signed({ e: now() + 3600 }))).status, 200)
})

test('a signature for one path does not open another', async () => {
  const good = await signed()
  const other = good.replace(NAME, 'aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff')
  env.MEDIA.put(`renditions/${SCOPE}/aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff.webp`, BYTES)
  assert.equal((await get(other)).status, 404)
  assert.equal((await get(good.replace('.webp', '.jpg'))).status, 404)
})

test('each withdrawal key and a revoked key ID refuse the size', async () => {
  for (const k of [`w:${SCOPE}/${NAME}`, `w:${SCOPE}`, 'kr:donloft.1']) {
    env.WITHDRAWN.values = new Map([[k, '1']])
    assert.equal((await get(await signed())).status, 404, k)
  }
})

test('a cached size is still refused once withdrawn', async () => {
  const url = await signed()
  assert.equal((await get(url)).status, 200)
  assert.equal(cache.kept.size, 1)
  const before = env.MEDIA.gets
  const again = await get(url)
  assert.equal(again.status, 200)
  assert.deepEqual(new Uint8Array(await again.arrayBuffer()), BYTES)
  assert.equal(env.MEDIA.gets, before, 'second answer came from the cache')
  env.WITHDRAWN.values.set(`w:${SCOPE}/${NAME}`, '1')
  assert.equal((await get(url)).status, 404)
})

test('If-None-Match gives 304', async () => {
  const url = await signed()
  const etag = (await get(url)).headers.get('etag')
  const r = await get(url, { headers: { 'If-None-Match': etag } })
  assert.equal(r.status, 304)
  assert.equal(r.headers.get('cache-control'), 'private, no-store')
})

test('ranges give 206 and are not cached; impossible ranges give 416', async () => {
  const url = await signed()
  const r = await get(url, { headers: { Range: 'bytes=10-19' } })
  assert.equal(r.status, 206)
  assert.equal(r.headers.get('content-range'), 'bytes 10-19/1000')
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), BYTES.slice(10, 20))
  assert.equal(cache.kept.size, 0)
  const tail = await get(url, { headers: { Range: 'bytes=-5' } })
  assert.deepEqual(new Uint8Array(await tail.arrayBuffer()), BYTES.slice(995))
  for (const range of ['bytes=2000-', 'bytes=5-1', 'bytes=-0', 'items=1-2']) {
    const bad = await get(url, { headers: { Range: range } })
    assert.equal(bad.status, 416, range)
    assert.equal(bad.headers.get('content-range'), 'bytes */1000')
  }
})

test('HEAD gives headers only; other methods are refused', async () => {
  const url = await signed()
  const h = await get(url, { method: 'HEAD' })
  assert.equal(h.status, 200)
  assert.equal(h.headers.get('content-length'), '1000')
  assert.equal(await h.text(), '')
  for (const method of ['PUT', 'POST', 'DELETE'])
    assert.equal((await get(url, { method })).status, 405)
})

test('public sizes are kept a day and can be withdrawn', async () => {
  const url = `https://media.test/p/${NAME}.mp4`
  const r = await get(url)
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('cache-control'), 'public, max-age=86400')
  assert.equal(r.headers.get('content-type'), 'video/mp4')
  const part = await get(url, { headers: { Range: 'bytes=0-1' } })
  assert.equal(part.status, 206)
  env.WITHDRAWN.values.set(`w:p/${NAME}`, '1')
  assert.equal((await get(url)).status, 404)
})

test('anything else, missing objects and a missing secret are 404', async () => {
  for (const path of [
    '/',
    `/s/${SCOPE}/${NAME}.png`,
    `/p/${NAME}.svg`,
    `/renditions/${SCOPE}/${NAME}.webp`,
  ])
    assert.equal((await get(`https://media.test${path}`)).status, 404, path)
  env.MEDIA.objects.clear()
  assert.equal((await get(await signed())).status, 404)
  assert.equal((await get(`https://media.test/p/${NAME}.mp4`)).status, 404)
  env.MEDIA.put(`renditions/${SCOPE}/${NAME}.webp`, BYTES)
  env.MEDIA_SIGNING_SECRET = ''
  assert.equal((await get(await signed())).status, 404)
})
