// DonLoft's own makers for clips, audio and page previews (src/makers.ts). Skipped where the
// server has no ffmpeg or pdftoppm; CI installs them.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { tools } from '../src/makers.ts'
import { processMediaJobs } from '../src/renditions.ts'
import { setup, type MemoryStore } from './helpers.ts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const dir = mkdtempSync(join(tmpdir(), 'makers-test-'))
const ff = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'pipe' })
/** A short video with sound, carrying a location tag that must not survive. */
function video(seconds: number, w = 640, h = 360) {
  const out = join(dir, `${randomUUID()}.mp4`)
  ff('-f', 'lavfi', '-i', `testsrc=size=${w}x${h}:rate=15`, '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', String(seconds), '-metadata', 'location=+05.5600-000.2000/', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', out)
  return readFileSync(out)
}
function sound() {
  const out = join(dir, `${randomUUID()}.wav`)
  ff('-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '2', '-metadata', 'artist=Someone', out)
  return readFileSync(out)
}
/** A one-page PDF, written by hand. */
function pdf() {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Contents 4 0 R >>',
  ]
  const stream = '0 0 1 rg 20 20 260 360 re f'
  objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  objs.forEach((o, i) => {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = body.length
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}

const can = tools()
let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
before(async () => {
  t = await setup({ partSize: 8 * 1024 * 1024, defaultQuotaBytes: 256 * 1024 * 1024 })
})
after(async () => {
  await t.close()
  rmSync(dir, { recursive: true, force: true })
})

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
  await processMediaJobs(t.db, t.store)
  const item = (await p.get(`/v1/scopes/${scope}/items/${done.json().fileId}`)).json()
  return { scope, item, person }
}
type Size = { profile: string; name: string; mediaType: string; width?: number; height?: number; durationMs?: number; url: string }
const read = (person: string, url: string, headers = {}) => t.app.inject({ method: 'GET', url, headers: { 'x-dev-person': person, ...headers } })
const probe = (b: Buffer) => {
  const f = join(dir, `${randomUUID()}`)
  writeFileSync(f, b)
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', f]).toString())
}

describe('clips, audio and page previews', { skip: !can.ffmpeg || !can.pdftoppm ? 'ffmpeg or pdftoppm is not installed' : false }, () => {
  test('a short video gets a poster and MP4 clips without its location', async () => {
    const { item, person } = await upload('ama', 'trip.mp4', video(3, 1280, 720))
    assert.equal(item.media.state, 'none', 'videos have no photo ladder')
    const others = item.media.others as Size[]
    assert.deepEqual(others.map((o) => `${o.profile}/${o.name}`), ['clip/v480', 'clip/v720', 'poster/w720'])
    const clip = others[0]!
    assert.deepEqual([clip.width, clip.height, clip.mediaType], [854, 480, 'video/mp4'])
    assert.ok(clip.durationMs! >= 2900 && clip.durationMs! <= 3200, String(clip.durationMs))
    const r = await read(person, clip.url)
    assert.equal(r.statusCode, 200)
    const meta = probe(r.rawPayload)
    assert.equal(meta.format.tags?.location, undefined, 'location removed')
    assert.equal(meta.streams[0].codec_name, 'h264')
    const part = await read(person, clip.url, { range: 'bytes=0-99' })
    assert.equal(part.statusCode, 206)
    assert.equal((await read(person, others[2]!.url)).headers['content-type'], 'image/webp')
  })

  test('a long video gets a poster only', async () => {
    const { item } = await upload('kofi', 'long.mp4', video(125, 320, 180))
    assert.deepEqual((item.media.others as Size[]).map((o) => o.profile), ['poster'])
  })

  test('audio gets a mono AAC listening copy without its tags', async () => {
    const { item, person } = await upload('esi', 'note.wav', sound())
    const [voice] = item.media.others as Size[]
    assert.deepEqual([voice!.profile, voice!.name, voice!.mediaType, voice!.width], ['voice', 'a48', 'audio/mp4', undefined])
    const meta = probe((await read(person, voice!.url)).rawPayload)
    assert.equal(meta.streams[0].codec_name, 'aac')
    assert.equal(meta.streams[0].channels, 1)
    assert.equal(meta.format.tags?.artist, undefined)
  })

  test('a PDF gets its first page as WebP; broken files are skipped and say none', async () => {
    const { item } = await upload('yaw', 'form.pdf', pdf())
    assert.deepEqual((item.media.others as Size[]).map((o) => [o.profile, o.name, o.width]), [
      ['page', 'w720', 720],
      ['page', 'w1080', 1080],
    ])
    const broken = await upload('yaw', 'broken.pdf', Buffer.from('%PDF-1.4 nothing here'))
    assert.equal(broken.item.media.state, 'none')
    const fake = await upload('yaw', 'fake.mp4', Buffer.from('not a video'))
    assert.equal(fake.item.media.state, 'none')
    // A playlist named like a video is never followed to other files.
    const list = await upload('yaw', 'list.mp4', Buffer.from('#EXTM3U\n#EXTINF:1,\nfile:///etc/hostname\n'))
    assert.equal(list.item.media.others, undefined)
  })
})

describe('usage', { skip: !can.ffmpeg ? 'ffmpeg is not installed' : false }, () => {
  test('what the makers made is counted per workspace', async () => {
    const { scope } = await upload('abena', 'hello.wav', sound())
    const months = (await t.as('abena').get(`/v1/scopes/${scope}/usage/months`)).json()
    const voice = months.items[0].processing.find((p: { profile: string }) => p.profile === 'voice')
    assert.equal(voice.jobs, 1)
    assert.ok(voice.outputMs >= 1900 && voice.bytes > 0, JSON.stringify(voice))
  })
})
