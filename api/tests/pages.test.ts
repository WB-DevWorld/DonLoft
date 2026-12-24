import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import sharp from 'sharp'
import { buildApp } from '../src/app.ts'
import { Meter } from '../src/meter.ts'
import { prunePages, siteOrigin } from '../src/pages.ts'
import { processMediaJobs } from '../src/renditions.ts'
import { watch } from './contract.ts'
import { setup } from './helpers.ts'

let t: Awaited<ReturnType<typeof setup>>
let app: ReturnType<typeof buildApp>
let meter: Meter
const LIMIT = 200_000
before(async () => {
  t = await setup()
  meter = new Meter(t.db)
  app = buildApp({ db: t.db, store: t.store, meter, config: { ...t.config, siteUrl: 'https://donloft.example', publicDailyBytes: LIMIT, operators: ['boss'] } })
  watch(app)
  await app.ready()
})
after(async () => {
  await app.close()
  await t.close()
})

const open = (url: string, method: 'GET' | 'HEAD' = 'GET') => app.inject({ method, url })
async function owner(name: string) {
  const me = t.as(name)
  const s = await me.scope()
  const req = (method: 'GET' | 'PUT' | 'DELETE', path: string, payload?: object) =>
    app.inject({ method, url: `/v1/scopes/${s}${path}`, payload, headers: { 'x-dev-person': name } })
  async function publish(fileName: string, bytes: Buffer) {
    const u = (await me.post(`/v1/scopes/${s}/uploads`, { name: fileName, parentId: null, bytes: bytes.length })).json()
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${s}/uploads/${u.id}/parts/1`,
      payload: bytes,
      headers: { 'x-dev-person': name, 'content-type': 'application/octet-stream', 'x-part-sha256': sha256 },
    })
    const v = (await me.post(`/v1/scopes/${s}/uploads/${u.id}/complete`, { parts: [{ index: 1, bytes: bytes.length, sha256 }] })).json()
    const at = `/items/${u.fileId}/publication`
    const page = (await req('PUT', at, { versionId: v.versionId })).json()
    return { fileId: u.fileId as string, versionId: v.versionId as string, at, token: page.id as string }
  }
  const choose = (token: string, body: object) => req('PUT', `/pages/${token}`, { searchable: false, embed: 'off', ...body })
  return { s, req, publish, choose }
}
const photo = () => sharp({ create: { width: 900, height: 600, channels: 3, background: '#3478c0' } }).jpeg().toBuffer()

describe('public pages', () => {
  test('say so in words while a file is checked, and close when it did not pass', async () => {
    const o = await owner('checked')
    const p = await o.publish('plan.txt', Buffer.from('being checked'))
    const mark = (safety: string) =>
      t.db.query(`UPDATE content SET safety = $2 WHERE id = (SELECT content_id FROM file_version WHERE id = $1)`, [p.versionId, safety])
    await mark('pending')
    const wait = await open('/p/' + p.token)
    assert.equal(wait.statusCode, 409)
    assert.match(String(wait.headers['content-type']), /^text\/html/)
    assert.match(wait.body, /being checked/)
    await mark('blocked')
    assert.equal((await open('/p/' + p.token)).statusCode, 404)
    await mark('clean')
    assert.equal((await open('/p/' + p.token)).statusCode, 200)
  })
  test('are closed to search engines and other websites until the owner opens them', async () => {
    const o = await owner('closed')
    const p = await o.publish('plan.txt', Buffer.from('words'))
    const r = await open('/p/' + p.token)
    assert.equal(r.statusCode, 200, r.body)
    assert.match(String(r.headers['content-type']), /^text\/html/)
    assert.equal(r.headers['x-robots-tag'], 'noindex, nofollow')
    assert.match(r.body, /name="robots" content="noindex, nofollow"/)
    assert.match(String(r.headers['content-security-policy']), /default-src 'none';.*frame-ancestors 'none'$/)
    assert.equal((await open('/embed/' + p.token)).statusCode, 404)
    assert.ok(!(await open('/p/sitemap.xml')).body.includes(p.token))
  })

  test('show the chosen title, description and alt text, safely', async () => {
    const o = await owner('words')
    const p = await o.publish('sea.jpg', await photo())
    await processMediaJobs(t.db, t.store)
    const saved = await o.choose(p.token, { title: '<script>alert(1)</script>', description: 'By the "sea"', alt: 'A blue " onerror=x', searchable: true })
    assert.equal(saved.statusCode, 200, saved.body)
    const r = await open('/p/' + p.token)
    assert.ok(!r.body.includes('<script'), r.body)
    assert.ok(r.body.includes('<title>&#60;script&#62;alert(1)&#60;/script&#62;</title>'))
    assert.ok(r.body.includes('alt="A blue &#34; onerror=x"'))
    assert.equal(r.headers['x-robots-tag'], 'index, follow')
    assert.ok(r.body.includes(`<link rel="canonical" href="https://donloft.example/p/${p.token}">`))
    assert.ok(r.body.includes(`property="og:image" content="https://donloft.example/p/${p.token}/picture/${p.versionId}"`))
    assert.ok((await open('/p/sitemap.xml')).body.includes(`https://donloft.example/p/${p.token}<`))
    const link = (await open('/v1/links/' + p.token)).json()
    assert.deepEqual([link.description, link.alt], ['By the "sea"', 'A blue " onerror=x'])
    // The picture is the small copy without camera data, never the original.
    const picture = await open(`/p/${p.token}/picture/${p.versionId}`)
    assert.deepEqual([picture.statusCode, picture.headers['content-type'], picture.headers['x-robots-tag']], [200, 'image/webp', 'all'])
  })

  test('go on the websites the owner named, and no other', async () => {
    const o = await owner('embed')
    const p = await o.publish('note.txt', Buffer.from('words'))
    assert.equal((await o.choose(p.token, { embed: 'sites' })).json().code, 'sites_required')
    for (const bad of ["example.com; script-src *", "'self'", '*', 'https://a.example/path', 'http://example.com', 'a b.com', 'localhost'])
      assert.equal((await o.choose(p.token, { embed: 'sites', sites: [bad] })).json().code, 'invalid_site', bad)
    const ok = await o.choose(p.token, { embed: 'sites', sites: ['Example.com', 'https://*.shop.example/', 'example.com'] })
    assert.deepEqual(ok.json().sites, ['https://example.com', 'https://*.shop.example'])
    const r = await open('/embed/' + p.token)
    assert.equal(r.statusCode, 200)
    assert.ok(String(r.headers['content-security-policy']).endsWith('frame-ancestors https://example.com https://*.shop.example'))
    assert.equal(r.headers['x-robots-tag'], 'noindex, nofollow')
    await o.choose(p.token, { embed: 'anywhere' })
    assert.ok(String((await open('/embed/' + p.token)).headers['content-security-policy']).endsWith('frame-ancestors *'))
    assert.ok(String((await open('/p/' + p.token)).headers['content-security-policy']).endsWith("frame-ancestors 'none'"))
  })

  test('withdrawing ends the page, and publishing again starts closed', async () => {
    const o = await owner('withdraw')
    const p = await o.publish('old.txt', Buffer.from('words'))
    await o.choose(p.token, { searchable: true, embed: 'anywhere' })
    await o.req('DELETE', p.at)
    for (const url of ['/p/', '/embed/']) assert.equal((await open(url + p.token)).statusCode, 404)
    assert.ok(!(await open('/p/sitemap.xml')).body.includes(p.token))
    assert.equal((await o.req('GET', '/pages/' + p.token)).statusCode, 404)
    const again = (await o.req('PUT', p.at, { versionId: p.versionId })).json()
    const now = (await o.req('GET', '/pages/' + again.id)).json()
    assert.deepEqual([now.searchable, now.embed], [false, 'off'])
    await prunePages(t.db)
    assert.equal((await t.db.query('SELECT 1 FROM public_page WHERE token = $1', [p.token])).rowCount, 0)
  })

  test('a review link is never a page, and strangers cannot read or change the choices', async () => {
    const o = await owner('private')
    const p = await o.publish('a.txt', Buffer.from('words'))
    const review = (await o.req('PUT', `/items/${p.fileId}/review-link`, { mode: 'pinned', days: 1 })).json()
    for (const url of ['/p/', '/embed/']) assert.equal((await open(url + review.token)).statusCode, 404)
    assert.equal((await o.choose(review.token, {})).statusCode, 404)
    const other = await owner('other')
    assert.equal((await other.req('GET', '/pages/' + p.token)).statusCode, 404)
    assert.equal((await other.choose(p.token, { searchable: true })).statusCode, 404)
    const r = await app.inject({ method: 'GET', url: `/v1/scopes/${o.s}/pages/${p.token}`, headers: { 'x-dev-person': 'other' } })
    assert.ok([403, 404].includes(r.statusCode))
  })

  test('count openings on the site and inside other websites apart, collections too', async () => {
    const o = await owner('counted')
    const p = await o.publish('b.txt', Buffer.from('words'))
    await o.choose(p.token, { embed: 'anywhere' })
    await open('/p/' + p.token)
    await open('/p/' + p.token, 'HEAD')
    await open('/v1/links/' + p.token)
    await open('/embed/' + p.token)
    const id = '6f1c1c9e-6f0b-4d8a-9a55-0f6d2f0c7a11'
    const c = (await o.req('PUT', '/collections/' + id, { published: { title: 'Set', description: 'All', pins: [{ itemId: p.fileId, versionId: p.versionId, name: 'b.txt' }] } })).json()
    const gallery = c.published.token
    assert.match((await open('/p/' + gallery)).body, /<h1>Set<\/h1>/)
    await meter.flush()
    assert.deepEqual((await o.req('GET', '/pages/' + p.token)).json().views, { today: 2, last30Days: 2, total: 2, embedded: 1 })
    const g = (await o.req('GET', '/pages/' + gallery)).json()
    assert.deepEqual([g.kind, g.views.total], ['gallery', 1])
    assert.equal((await o.choose(gallery, { title: 'No' })).json().code, 'set_in_collection')
    assert.equal((await o.choose(gallery, { searchable: true })).statusCode, 200)
  })

  test('rest for the day once the workspace has sent its limit, without touching the owner', async () => {
    const o = await owner('busy')
    const p = await o.publish('big.bin', Buffer.alloc(LIMIT + 1, 7))
    const content = `/v1/links/${p.token}/content`
    assert.equal((await open(content)).statusCode, 200)
    await meter.flush()
    const r = await open(content)
    assert.deepEqual([r.statusCode, r.json().code], [429, 'public_limit'])
    assert.ok(Number(r.headers['retry-after']) > 0)
    const page = await open('/p/' + p.token)
    assert.equal(page.statusCode, 200)
    assert.match(page.body, /opened too often today/)
    const { traffic } = (await o.req('GET', '/pages/' + p.token)).json()
    assert.deepEqual(traffic, { bytesToday: LIMIT + 1, dailyLimit: LIMIT })
    assert.equal((await o.req('GET', `/items/${p.fileId}/versions/${p.versionId}/content`)).statusCode, 200)
    const quiet = await owner('quiet')
    const q = await quiet.publish('c.txt', Buffer.from('words'))
    assert.equal((await open(`/v1/links/${q.token}/content`)).statusCode, 200, 'other workspaces go on')

    // An operator changes the limit for everyone, without the server's settings. It counts at once.
    const limit = async (person: string, dailyBytes: number) =>
      (await app.inject({ method: 'PUT', url: '/v1/operator/public-limit', payload: { dailyBytes }, headers: { 'x-dev-person': person } })).statusCode
    assert.equal(await limit('busy', 10), 403)
    assert.equal((await open(content)).statusCode, 429)
    assert.equal(await limit('boss', LIMIT * 10), 200)
    assert.equal((await open(content)).statusCode, 200)
    assert.equal((await o.req('GET', '/pages/' + p.token)).json().traffic.dailyLimit, LIMIT * 10)
    assert.equal(await limit('boss', 5), 200)
    assert.equal((await open(content)).statusCode, 429)
    assert.equal(await limit('boss', 0), 200)
    assert.equal((await open(content)).statusCode, 200)
    assert.equal((await o.req('GET', '/pages/' + p.token)).json().traffic.dailyLimit, undefined)
    assert.equal(await limit('boss', -1), 400)
    const plans = await app.inject({ method: 'GET', url: '/v1/operator/plans', headers: { 'x-dev-person': 'boss' } })
    assert.equal(plans.json().publicDailyBytes, 0)
    await t.db.query('DELETE FROM public_limit')
  })
})

test('website names keep their port and lose nothing else', () => {
  assert.equal(siteOrigin('HTTPS://Shop.Example:8443/'), 'https://shop.example:8443')
  assert.equal(siteOrigin('*.com.'), null)
})
