// iPhone photos (HEIC) and HEVC video: only read with DONLOFT_HEVC=on (src/hevc.ts).
//
// fixtures/turned.heic is a drawing made for this test: 400 x 300, blue with a red corner at the top
// left, to be turned a quarter to the right, in Display P3, with a place, a camera and an AI mark.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'
import sharp from 'sharp'
import { decodeHeic, HEVC_OFF, Undecodable } from '../src/hevc.ts'
import { inputOf, makeAudio, makeClip, tools } from '../src/makers.ts'
import { makePhotoRenditions, processMediaJobs, queueHevc } from '../src/renditions.ts'
import { setup, type MemoryStore } from './helpers.ts'

const photo = readFileSync(new URL('./fixtures/turned.heic', import.meta.url))
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const dir = mkdtempSync(join(tmpdir(), 'hevc-test-'))
const original = process.env.DONLOFT_HEVC
const allow = (on: boolean) => {
  if (on) process.env.DONLOFT_HEVC = 'on'
  else delete process.env.DONLOFT_HEVC
}
beforeEach(() => allow(false))
after(() => {
  if (original === undefined) delete process.env.DONLOFT_HEVC
  else process.env.DONLOFT_HEVC = original
  rmSync(dir, { recursive: true, force: true })
})

describe('reading a HEIC photo', () => {
  test('it comes out upright, in its own colours, without its place or camera', async () => {
    const made = await makePhotoRenditions(await decodeHeic(photo))
    assert.deepEqual(made.map((r) => [r.variant, r.width, r.height]), [['w360', 300, 400]])
    const { data, info } = await sharp(made[0]!.body).raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)]
    const [red, , blue] = at(280, 20)
    assert.ok(red! > 200 && blue! < 60, `the red corner is at the top right: ${at(280, 20)}`)
    assert.ok(at(20, 20)[2]! > 150 && at(20, 20)[0]! < 60, `the rest is blue: ${at(20, 20)}`)
    const meta = await sharp(made[0]!.body).metadata()
    assert.equal(meta.exif, undefined)
    assert.match(meta.xmp!.toString(), /digitalsourcetype\/trainedAlgorithmicMedia/)
    assert.ok((await sharp(await decodeHeic(photo)).metadata()).icc, 'the colour profile reaches the maker of sizes')
  })

  test('damaged and false files are refused, whatever is wrong with them', async () => {
    const damaged = Buffer.from(photo)
    for (let i = damaged.length - 400; i < damaged.length - 100; i++) damaged[i] = damaged[i]! ^ 0x5a
    const huge = Buffer.from(photo)
    // The size the file gives for itself: 65,000 by 65,000.
    for (let i = huge.indexOf('ispe'); i > 0; i = huge.indexOf('ispe', i + 4)) {
      huge.writeUInt32BE(65_000, i + 8)
      huge.writeUInt32BE(65_000, i + 12)
    }
    for (const bad of [Buffer.alloc(0), Buffer.from('not a photo'), photo.subarray(0, 300), photo.subarray(0, photo.length - 700), huge])
      await assert.rejects(decodeHeic(bad), Undecodable)
    // Damage inside the picture may still give one; it must end, either way.
    await decodeHeic(damaged).catch((e) => assert.ok(e instanceof Undecodable))
  })

  test('one that takes too long is stopped, and may be tried again', async () => {
    await assert.rejects(decodeHeic(photo, 0.001), (e: Error) => /took too long/.test(e.message) && !(e instanceof Undecodable))
  })
})

describe('HEIC through the API', () => {
  let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
  before(async () => {
    t = await setup({ partSize: 1024 * 1024, defaultQuotaBytes: 64 * 1024 * 1024 })
  })
  after(() => t.close())

  async function upload(person: string, name: string, data: Buffer) {
    const p = t.as(person)
    const scope = await p.scope()
    const s = await p.post(`/v1/scopes/${scope}/uploads`, { name, parentId: null, bytes: data.length, sha256: sha(data) })
    assert.equal(s.statusCode, 201, s.body)
    const part = await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${scope}/uploads/${s.json().id}/parts/1`,
      headers: { 'x-dev-person': person, 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) },
      payload: data,
    })
    const done = await p.post(`/v1/scopes/${scope}/uploads/${s.json().id}/complete`, { parts: [part.json()] })
    assert.equal(done.statusCode, 202, done.body)
    return { scope, file: `/v1/scopes/${scope}/items/${done.json().fileId}`, version: done.json().versionId as string }
  }
  const job = async (scope: string) =>
    (await t.db.query<{ state: string; reason: string | null }>(`SELECT state, reason FROM processing_job WHERE scope_id = $1`, [scope])).rows

  test('without the setting nothing is read; once it is on, the sizes are made', async () => {
    const p = t.as('ama')
    const u = await upload('ama', 'IMG_0001.HEIC', photo)
    await processMediaJobs(t.db, t.store)
    assert.equal((await p.get(u.file)).json().media.state, 'none')
    assert.deepEqual(await job(u.scope), [{ state: 'skipped', reason: HEVC_OFF }])
    assert.equal(await queueHevc(t.db), 0, 'off: it stays')

    allow(true)
    assert.equal(await queueHevc(t.db), 1)
    assert.equal(await queueHevc(t.db), 0, 'queued once')
    await processMediaJobs(t.db, t.store)
    const { media } = (await p.get(u.file)).json()
    assert.deepEqual([media.state, media.width, media.height], ['ready', 300, 400])
    const size = await p.get(media.variants[0].url)
    assert.deepEqual([size.statusCode, size.headers['content-type']], [200, 'image/webp'])
    assert.equal((await t.as('kofi').get(media.variants[0].url)).statusCode, 404, 'only for its own people')
    const by = await t.db.query<{ processor: string }>(`SELECT processor FROM rendition WHERE scope_id = $1`, [u.scope])
    assert.match(by.rows[0]!.processor, /^libheif [\d.]+; sharp/)
    // The file itself is still what was uploaded.
    const whole = await p.get(`${u.file}/versions/${u.version}/content`)
    assert.ok(whole.rawPayload.equals(photo))
  })

  test('photos from before DonLoft could read HEIC are made too, other files are left alone', async () => {
    const u = await upload('esi', 'old.heic', photo)
    await upload('esi', 'notes.txt', Buffer.from('hello'))
    await t.db.query(`UPDATE processing_job SET state = 'skipped', reason = 'unsupported' WHERE scope_id = $1`, [u.scope])
    allow(true)
    assert.equal(await queueHevc(t.db), 1)
    await processMediaJobs(t.db, t.store)
    assert.equal((await t.as('esi').get(u.file)).json().media.state, 'ready')
  })

  test('a damaged photo is skipped once and for all, and keeps its original', async () => {
    allow(true)
    const u = await upload('yaw', 'broken.heic', photo.subarray(0, 300))
    await processMediaJobs(t.db, t.store)
    const [j] = await job(u.scope)
    assert.equal(j!.state, 'skipped')
    assert.match(j!.reason!, /^Not a readable HEIC photo/)
    assert.equal(await queueHevc(t.db), 0)
  })
})

const canEncode = tools().ffmpeg && /libx265/.test(spawnSync('ffmpeg', ['-v', 'error', '-encoders']).stdout.toString())
describe('HEVC video', { skip: canEncode ? false : 'ffmpeg with libx265 is not installed' }, () => {
  const ff = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'pipe' })
  const hevc = join(dir, 'hevc.mp4')
  const h264 = join(dir, 'h264.mp4')
  const both = join(dir, 'both.mov')
  before(() => {
    const picture = (size: string, seconds: string) => ['-f', 'lavfi', '-i', `testsrc=size=${size}:rate=5`, '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', seconds, '-shortest', '-c:a', 'aac']
    ff(...picture('320x240', '2'), '-c:v', 'libx265', '-x265-params', 'log-level=none', '-tag:v', 'hvc1', hevc)
    ff(...picture('160x120', '130'), '-c:v', 'libx264', '-preset', 'ultrafast', h264)
    ff('-i', hevc, '-i', h264, '-map', '0:v', '-map', '1:v', '-c', 'copy', both)
  })
  const work = () => mkdtempSync(join(dir, 'work-'))

  test('without the setting neither the poster nor the clips are made', async () => {
    await assert.rejects(makeClip('video/mp4', hevc, work()), { message: HEVC_OFF })
    allow(true)
    const made = await makeClip('video/mp4', hevc, work())
    assert.deepEqual(made.map((m) => [m.profile, m.width, m.height]), [['poster', 320, 240], ['clip', 320, 240]])
  })

  test('ffmpeg itself refuses HEVC, even if it is asked to read it', () => {
    const read = () => spawnSync('ffmpeg', ['-v', 'error', ...inputOf('video/mp4', hevc), '-map', '0:v:0', '-f', 'null', '-'])
    const refused = read()
    assert.notEqual(refused.status, 0)
    assert.match(refused.stderr.toString(), /hevc.*not on whitelist/i)
    allow(true)
    assert.equal(read().status, 0, 'the same call works with the setting')
  })

  test('a file that also holds H.264 is made from that, whatever comes first', async () => {
    const made = await makeClip('video/quicktime', both, work())
    // Its length is known too: longer than two minutes, so a poster only.
    assert.deepEqual(made.map((m) => [m.profile, m.width, m.height]), [['poster', 160, 120]])
  })

  test('the sound beside an HEVC video can still be heard', async () => {
    const [voice] = await makeAudio('audio/mp4', hevc, work())
    assert.ok(voice!.durationMs! >= 1900, String(voice!.durationMs))
  })
})
