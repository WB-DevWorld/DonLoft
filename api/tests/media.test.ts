import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import sharp from 'sharp'
import { digitalSourceType, makePhotoRenditions, processMediaJobs, removeOrphanRenditions } from '../src/renditions.ts'
import { removeRetired } from '../src/routes/lifecycle.ts'
import { setup, type MemoryStore } from './helpers.ts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

/** A noisy photo, so WebP sizes differ in bytes, with optional EXIF orientation and GPS. */
async function photo(
  width: number,
  height: number,
  opts: { orientation?: number; gps?: boolean } = {},
) {
  const raw = Buffer.alloc(width * height * 3)
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 31 + (i >> 7)) & 255
  let img = sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 80 })
  if (opts.gps)
    img = img.withExif({
      IFD0: { Make: 'TestCam' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '5/1 33/1 0/1' },
    })
  const buf = await img.toBuffer()
  return opts.orientation
    ? sharp(buf).withMetadata({ orientation: opts.orientation }).jpeg().toBuffer()
    : buf
}

describe('photo sizes', () => {
  test('a large photo gets the full ladder as WebP without location or camera data', async () => {
    const source = await photo(2000, 1000, { gps: true })
    assert.ok((await sharp(source).metadata()).exif, 'the test photo carries EXIF')
    const out = await makePhotoRenditions(source)
    assert.deepEqual(
      out.map((r) => [r.variant, r.width, r.height, r.mediaType]),
      [
        ['w360', 360, 180, 'image/webp'],
        ['w720', 720, 360, 'image/webp'],
        ['w1080', 1080, 540, 'image/webp'],
        ['w1600', 1600, 800, 'image/webp'],
      ],
    )
    for (const r of out) {
      const meta = await sharp(r.body).metadata()
      assert.equal(meta.format, 'webp')
      assert.equal(meta.exif, undefined, 'EXIF must be stripped')
    }
  })

  test('sizes keep whether an AI made the picture, and nothing else of its XMP', async () => {
    const xmp =
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" xmlns:dc="http://purl.org/dc/elements/1.1/"' +
      ' Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia">' +
      '<dc:creator>Someone private</dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>'
    const made = await sharp(await photo(800, 600)).withXmp(xmp).jpeg().toBuffer()
    for (const r of await makePhotoRenditions(made)) {
      const kept = (await sharp(r.body).metadata()).xmp?.toString() ?? ''
      assert.match(kept, /digitalsourcetype\/trainedAlgorithmicMedia/)
      assert.doesNotMatch(kept, /Someone private/)
    }
    for (const r of await makePhotoRenditions(await photo(800, 600))) assert.equal((await sharp(r.body).metadata()).xmp, undefined)
  })

  test('the digital source type is read in every way XMP writes it', () => {
    const t = 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia'
    for (const form of [
      `Iptc4xmpExt:DigitalSourceType="${t}"`,
      `Iptc4xmpExt:DigitalSourceType='${t}'`,
      `<Iptc4xmpExt:DigitalSourceType>${t}</Iptc4xmpExt:DigitalSourceType>`,
      `<Iptc4xmpExt:DigitalSourceType rdf:resource="${t}"/>`,
    ])
      assert.equal(digitalSourceType(Buffer.from(`<rdf:Description ${form}/>`)), t, form)
    assert.equal(digitalSourceType(Buffer.from('Iptc4xmpExt:DigitalSourceType="https://example.com/x"')), null)
    assert.equal(digitalSourceType(undefined), null)
  })

  test('a small photo is never enlarged and gets no duplicate sizes', async () => {
    const out = await makePhotoRenditions(await photo(500, 300))
    assert.deepEqual(
      out.map((r) => [r.variant, r.width]),
      [
        ['w360', 360],
        ['w720', 500],
      ],
    )
  })

  test('a photo taken sideways is turned upright', async () => {
    // Stored 800 wide and 400 high, but EXIF says rotate 90 degrees: it shows 400 wide, 800 high.
    const out = await makePhotoRenditions(await photo(800, 400, { orientation: 6 }))
    assert.deepEqual(
      out.map((r) => [r.variant, r.width, r.height]),
      [
        ['w360', 360, 720],
        ['w720', 400, 800],
      ],
    )
  })

  test('bytes that are not an image are refused', async () => {
    await assert.rejects(
      makePhotoRenditions(Buffer.from('not really a jpeg')),
      /Not a readable image/,
    )
  })
})

describe('sizes through the API', () => {
  let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
  before(async () => {
    t = await setup({ partSize: 1024 * 1024, defaultQuotaBytes: 64 * 1024 * 1024 })
  })
  after(() => t.close())

  async function upload(person: string, name: string, data: Buffer) {
    const headers = { 'x-dev-person': person }
    const scope = (
      (await t.app.inject({ method: 'GET', url: '/v1/scopes', headers })).json() as { id: string }[]
    )[0]!.id
    const s = await t.app.inject({
      method: 'POST',
      url: `/v1/scopes/${scope}/uploads`,
      headers: { ...headers, 'idempotency-key': randomUUID() },
      payload: { name, parentId: null, bytes: data.length, sha256: sha(data) },
    })
    assert.equal(s.statusCode, 201, s.body)
    const id = s.json().id
    const part = await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${scope}/uploads/${id}/parts/1`,
      headers: {
        ...headers,
        'content-type': 'application/octet-stream',
        'x-part-sha256': sha(data),
      },
      payload: data,
    })
    assert.equal(part.statusCode, 200, part.body)
    const done = await t.app.inject({
      method: 'POST',
      url: `/v1/scopes/${scope}/uploads/${id}/complete`,
      headers: { ...headers, 'idempotency-key': randomUUID() },
      payload: { parts: [part.json()] },
    })
    assert.equal(done.statusCode, 202, done.body)
    return {
      scope,
      fileId: done.json().fileId as string,
      versionId: done.json().versionId as string,
      headers,
    }
  }

  const item = async (u: { scope: string; fileId: string; headers: Record<string, string> }) =>
    (
      await t.app.inject({
        method: 'GET',
        url: `/v1/scopes/${u.scope}/items/${u.fileId}`,
        headers: u.headers,
      })
    ).json()

  test('a photo is pending, then lists its sizes inline and serves them privately, never kept on the device', async () => {
    const u = await upload('ama', 'beach.jpg', await photo(1200, 800, { gps: true }))
    assert.equal((await item(u)).media.state, 'pending')

    await processMediaJobs(t.db, t.store)
    const e = await item(u)
    assert.equal(e.media.state, 'ready')
    assert.equal(e.media.width, 1200)
    assert.deepEqual(
      e.media.variants.map((v: { name: string }) => v.name),
      ['w360', 'w720', 'w1080', 'w1600'],
    )
    assert.match(e.media.srcset, /renditions\/w360 360w, .*renditions\/w720 720w/)

    // The list answer carries the same block, so a page of photos costs one request.
    const list = await t.app.inject({
      method: 'GET',
      url: `/v1/scopes/${u.scope}/items`,
      headers: u.headers,
    })
    assert.equal(list.json().items[0].media.state, 'ready')

    const url = e.media.variants[1].url as string
    const r = await t.app.inject({ method: 'GET', url, headers: u.headers })
    assert.equal(r.statusCode, 200)
    assert.equal(r.headers['content-type'], 'image/webp')
    assert.equal(r.headers['cache-control'], 'private, no-store')
    assert.equal((await sharp(r.rawPayload).metadata()).width, 720)

    const again = await t.app.inject({
      method: 'GET',
      url,
      headers: { ...u.headers, 'if-none-match': r.headers.etag as string },
    })
    assert.equal(again.statusCode, 304)

    // Someone else cannot read it, and an unknown size is not found.
    const other = await t.app.inject({ method: 'GET', url, headers: { 'x-dev-person': 'kofi' } })
    assert.ok(other.statusCode === 403 || other.statusCode === 404, String(other.statusCode))
    const missing = await t.app.inject({
      method: 'GET',
      url: url.replace('w720', 'w9999'),
      headers: u.headers,
    })
    assert.equal(missing.statusCode, 404)

    // Stored names are random, never the photo's fingerprint.
    const names = t.store.keys().filter((k) => k.startsWith('renditions/'))
    assert.equal(names.length, 4)
    for (const n of names) assert.match(n, /^renditions\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/)
  })

  test('links and collections give small pictures under the same rules as the file', async () => {
    const u = await upload('lena', 'shore.jpg', await photo(1200, 800))
    const note = await upload('lena', 'note.txt', Buffer.from('hello'))
    const mine = { ...u.headers, 'idempotency-key': randomUUID() }
    const send = (method: 'PUT' | 'POST' | 'DELETE', path: string, payload?: object) =>
      t.app.inject({ method, url: `/v1/scopes/${u.scope}${path}`, payload, headers: { ...mine, 'idempotency-key': randomUUID() } })
    const anon = (url: string) => t.app.inject({ method: 'GET', url })
    const width = async (r: { rawPayload: Buffer }) => (await sharp(r.rawPayload).metadata()).width
    const link = async (body: object) => {
      const r = await send('POST', `/items/${u.fileId}/review-links`, { mode: 'pinned', days: 7, ...body })
      assert.equal(r.statusCode, 201, r.body)
      return `/v1/links/${r.json().token}/content?width=360`
    }
    const pin = (x: typeof u, name: string) => ({ itemId: x.fileId, versionId: x.versionId, name })
    const id = randomUUID()
    const ed = { title: 'Coast', description: '', pins: [pin(u, 'a.jpg'), pin(note, 'b.txt')] }
    const token = (await send('PUT', `/collections/${id}`, { published: ed })).json().published.token
    const inGallery = (x: typeof u) => `/v1/links/gallery/${token}/files/${x.versionId}?width=360`

    const open = await link({})
    for (const url of [open, inGallery(u)]) assert.equal((await anon(url)).json().code, 'preview_pending')
    await processMediaJobs(t.db, t.store)
    for (const url of [open, inGallery(u)]) {
      const r = await anon(url)
      assert.deepEqual([r.statusCode, r.headers['content-type'], await width(r)], [200, 'image/webp', 360])
      assert.equal(r.headers['cache-control'], 'no-store')
    }
    assert.equal((await anon(inGallery(note))).json().code, 'no_size', 'never the file itself')

    // A small picture is not a download, so a link that limits downloads gives none.
    const count = await t.db.query<{ n: number }>(`SELECT sum(downloads)::int AS n FROM file_link WHERE scope_id = $1`, [u.scope])
    assert.equal(count.rows[0]!.n, 0)
    assert.equal((await anon(await link({ maxDownloads: 1 }))).json().code, 'no_size')
    assert.equal((await anon(await link({ password: 'secret-word' }))).json().code, 'password_required')

    // Ended access ends the small picture too.
    await send('PUT', `/collections/${id}`, { draft: ed, published: null })
    assert.equal((await anon(inGallery(u))).statusCode, 404)
    await t.db.query(`UPDATE file_link SET revoked_at = now() WHERE scope_id = $1`, [u.scope])
    assert.equal((await anon(open)).json().code, 'link_unavailable')
  })

  test('kinds without sizes and unreadable photos say so and keep working', async () => {
    const text = await upload('yaw', 'notes.txt', Buffer.from('hello'))
    const fake = await upload('yaw', 'fake.jpg', Buffer.from('this is not a jpeg at all'))
    await processMediaJobs(t.db, t.store)
    assert.equal((await item(text)).media.state, 'none')
    assert.equal((await item(fake)).media.state, 'none')
    const jobs = await t.db.query<{ state: string }>(
      `SELECT state FROM processing_job WHERE scope_id = $1`,
      [text.scope],
    )
    assert.deepEqual(jobs.rows.map((j) => j.state).sort(), ['skipped', 'skipped'])
  })

  test('purging a photo removes its sizes too', async () => {
    const u = await upload(
      'esi',
      'gone.png',
      await sharp(await photo(400, 400))
        .png()
        .toBuffer(),
    )
    await processMediaJobs(t.db, t.store)
    const before = (await item(u)).media.variants.length
    assert.equal(before, 2)
    const e = await item(u)
    const trash = await t.app.inject({
      method: 'POST',
      url: `/v1/scopes/${u.scope}/items/${u.fileId}/trash`,
      headers: { ...u.headers, 'idempotency-key': randomUUID(), 'if-match': `"${e.revision}"` },
    })
    assert.equal(trash.statusCode, 200, trash.body)
    const purge = await t.app.inject({
      method: 'DELETE',
      url: `/v1/scopes/${u.scope}/items/${u.fileId}`,
      headers: {
        ...u.headers,
        'idempotency-key': randomUUID(),
        'if-match': `"${trash.json().revision}"`,
      },
    })
    assert.equal(purge.statusCode, 202, purge.body)
    await removeRetired(t.db, t.store)
    assert.equal(await removeOrphanRenditions(t.db, t.store), 2)
    const left = await t.db.query(`SELECT 1 FROM rendition WHERE scope_id = $1`, [u.scope])
    assert.equal(left.rowCount, 0)
  })
})
