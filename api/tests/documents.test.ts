// Previews of documents: the closed service (deploy/documents), DonLoft's side of it, and who sees them.
// The part with the real service runs where LibreOffice is installed, and in CI against the container
// itself (scripts/test-documents.sh sets TEST_DOCUMENTS to its socket).
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import sharp from 'sharp'
import { loadConfig } from '../src/config.ts'
import { DocumentRefused, documentsAt, DocumentsAway, OFFICE_TYPES, PDF, type Documents } from '../src/documents.ts'
import { processMediaJobs, queueDocuments } from '../src/renditions.ts'
import { setup, type MemoryStore } from './helpers.ts'
import { docx, paragraph, pdf, rtf } from './office.ts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const dir = mkdtempSync(join(tmpdir(), 'documents-test-'))
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const letter = docx(paragraph('Harbour letter'))
const on = (data: Buffer) => {
  const f = join(dir, randomUUID())
  writeFileSync(f, data)
  return f
}
after(() => rmSync(dir, { recursive: true, force: true }))

test('the switch: a deploy’s profiles or an address of its own', () => {
  const at = (env: NodeJS.ProcessEnv) => loadConfig({ DONLOFT_AUTH_MODE: 'dev', ...env })
  assert.equal(at({}).documents, '')
  assert.equal(at({ COMPOSE_PROFILES: 'scanner' }).documents, '')
  assert.deepEqual(at({ COMPOSE_PROFILES: 'scanner' }).scanner, { host: 'scanner', port: 3310 })
  assert.equal(at({ COMPOSE_PROFILES: 'documents' }).scanner, null, 'one switch does not turn the other on')
  assert.equal(at({ COMPOSE_PROFILES: 'scanner, documents' }).documents, '/run/documents/socket')
  assert.equal(at({ DONLOFT_DOCUMENTS: '/tmp/s' }).documents, '/tmp/s')
  assert.equal(at({}).textSearch, true)
  assert.equal(at({ DONLOFT_TEXT_SEARCH: 'off' }).textSearch, false)
})

describe('asking the service', () => {
  let server: Server
  let answer = { code: 200, body: 'ok', hang: false, cut: false }
  const socket = join(dir, 's')
  before(async () => {
    server = createServer((req, res) => {
      req.resume().on('end', () => {
        if (answer.cut) return void req.socket.destroy()
        if (!answer.hang) res.writeHead(answer.code).end(answer.body)
      })
    })
    await new Promise<void>((done) => server.listen(socket, done))
  })
  after(() => {
    server.closeAllConnections()
    server.close()
  })
  const set = (x: Partial<typeof answer>) => (answer = { code: 200, body: 'ok', hang: false, cut: false, ...x })
  test('what each answer means', async () => {
    const d = documentsAt(socket, { waitMs: 300 })
    const file = on(letter)
    set({ body: 'words' })
    assert.equal(await d.text(WORD, file), 'words')
    assert.equal(await d.up(), true)
    set({ code: 422, body: 'password' })
    await assert.rejects(d.page(WORD, file), DocumentRefused)
    set({ code: 503 })
    await assert.rejects(d.page(WORD, file), DocumentsAway)
    const breaks = (e: Error) => !(e instanceof DocumentRefused) && !(e instanceof DocumentsAway)
    set({ code: 500 })
    await assert.rejects(d.page(WORD, file), breaks)
    set({ cut: true })
    await assert.rejects(d.page(WORD, file), breaks, 'it died on this file')
    set({ hang: true })
    await assert.rejects(d.page(WORD, file), /in time/)
    const gone = documentsAt(join(dir, 'nobody'))
    await assert.rejects(gone.page(WORD, file), DocumentsAway)
    assert.equal(await gone.up(), false)
  })
})

describe('in DonLoft', () => {
  let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
  let png: Buffer
  before(async () => {
    t = await setup({ rateLimitPerIp: 0, rateLimitPerPerson: 0 })
    png = await sharp({ create: { width: 1200, height: 1600, channels: 3, background: 'white' } }).png().toBuffer()
  })
  after(() => t.close())
  const service = (page: () => Promise<Buffer>, up = true): Documents => ({ page, text: () => Promise.resolve(''), up: () => Promise.resolve(up) })
  const works = () => service(() => Promise.resolve(png))
  const call = (person: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, extra: Record<string, string> = {}) =>
    t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
  async function upload(person: string, name: string, data: Buffer) {
    const at = `/v1/scopes/${await t.as(person).scope()}`
    const up = await call(person, 'POST', `${at}/uploads`, { name, parentId: null, bytes: data.length })
    const one = `${at}/uploads/${up.json().id}`
    await call(person, 'PUT', `${one}/parts/1`, data, { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) })
    const done = await call(person, 'POST', `${one}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sha(data) }] })
    assert.equal(done.statusCode, 202, done.body)
    const read = async () => (await call(person, 'GET', `${at}/items/${done.json().fileId}`)).json()
    return { at, read, item: await read() }
  }
  const run = (d: Documents | null) => processMediaJobs(t.db, t.store, 100, d)
  const job = async (id: string) =>
    (await t.db.query<{ state: string; reason: string | null }>('SELECT j.state, j.reason FROM processing_job j JOIN file_version v ON v.scope_id = j.scope_id AND v.content_id = j.content_id WHERE v.file_id = $1', [id])).rows[0]!

  test('the first page becomes small pictures, only for who may open the file', async () => {
    const { at, read } = await upload('ama', 'letter.docx', letter)
    await run(works())
    const item = await read()
    const sizes = (item.media.others ?? []) as { profile: string; mediaType: string; url: string }[]
    assert.ok(sizes.length && sizes.every((s) => s.profile === 'page' && s.mediaType === 'image/webp'), JSON.stringify(item.media))
    const url = sizes[0]!.url
    const small = await call('ama', 'GET', url)
    assert.equal(small.statusCode, 200, small.body)
    assert.equal(small.headers['content-type'], 'image/webp')
    assert.ok([403, 404].includes((await call('kojo', 'GET', url)).statusCode))
  })
  test('without the service nothing breaks, and older files get their picture once it is there', async () => {
    const { item } = await upload('ama', 'before.docx', docx(paragraph('Before')))
    await run(null)
    assert.equal((await job(item.id)).state, 'skipped')
    assert.equal(await queueDocuments(t.db, service(() => Promise.resolve(png), false)), 0, 'not while it is down')
    assert.ok((await queueDocuments(t.db, works()))! >= 1)
    await run(service(() => Promise.reject(new DocumentsAway('stopped'))))
    assert.deepEqual(await job(item.id), { state: 'skipped', reason: 'documents_away' })
    await queueDocuments(t.db, works())
    await run(works())
    assert.equal((await job(item.id)).state, 'done')
  })
  test('a file it cannot open is asked once, one that breaks it three times', async () => {
    const locked = await upload('ama', 'locked.docx', docx(paragraph('Locked')))
    let asked = 0
    await run(service(() => (asked++, Promise.reject(new DocumentRefused('This file has a password')))))
    assert.deepEqual([await job(locked.item.id), asked], [{ state: 'skipped', reason: 'This file has a password' }, 1])
    assert.equal(await queueDocuments(t.db, works()), 0)
    const bomb = await upload('ama', 'bomb.docx', docx(paragraph('Bomb')))
    for (let i = 0; i < 5; i++) {
      await run(service(() => (asked++, Promise.reject(new Error('it stopped')))))
      await t.db.query(`UPDATE processing_job SET next_attempt_at = now()`)
    }
    assert.deepEqual([(await job(bomb.item.id)).state, asked], ['failed', 4])
  })
  test('an answer that is no picture is not kept', async () => {
    const { item, read } = await upload('ama', 'liar.docx', docx(paragraph('Liar')))
    await run(service(() => Promise.resolve(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'))))
    assert.notEqual((await job(item.id)).state, 'done')
    assert.ok(!(await read()).media?.others?.length)
  })
  test('whoever may only look at an Office file sees its first page, never the file', async () => {
    const { at, item } = await upload('ama', 'offer.docx', docx(paragraph('Offer')))
    const kojo = (await call('kojo', 'GET', '/v1/me')).json().principalId
    const made = await call('ama', 'POST', `${at}/items/${item.id}/grants`, { principalId: kojo, role: 'viewer' }, { 'if-match': `"${item.revision}"` })
    assert.equal(made.statusCode, 201, made.body)
    const look = (person = 'kojo') => call(person, 'GET', `/v1/shared/${made.json().id}/items/${item.id}/preview`)
    assert.equal((await look()).json().code, 'preview_pending')
    await run(null)
    assert.equal((await look()).json().code, 'preview_unavailable', 'no picture, and the file itself is not sent instead')
    await queueDocuments(t.db, works())
    await run(works())
    const seen = await look()
    assert.deepEqual([seen.statusCode, seen.headers['content-type']], [200, 'image/webp'], seen.body.slice(0, 200))
    assert.equal((await look('esi')).statusCode, 404, 'only for the person it was shared with')
  })
})

const local = (() => {
  try {
    return execFileSync('sh', ['-c', 'command -v soffice && command -v pdftotext'], { encoding: 'utf8' }).length > 0
  } catch {
    return false
  }
})()
describe('the real service', { skip: !process.env.TEST_DOCUMENTS && !local && 'no LibreOffice here' }, () => {
  let child: ChildProcess | null = null
  let d: Documents
  before(async () => {
    const socket = process.env.TEST_DOCUMENTS || join(dir, 'real')
    if (!process.env.TEST_DOCUMENTS) child = spawn(process.execPath, [new URL('../../deploy/documents/server.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH, SOCKET: socket }, stdio: 'ignore' })
    d = documentsAt(socket)
    for (let i = 0; i < 100 && !(await d.up()); i++) await new Promise((r) => setTimeout(r, 100))
    assert.ok(await d.up())
  })
  after(() => child?.kill())
  for (const [name, type, data] of [
    ['Word', WORD, letter],
    ['RTF', 'application/rtf', rtf('Harbour letter')],
    ['PDF', PDF, pdf('Harbour letter')],
  ] as const)
    test(`${name}: a picture with something on it, and the words`, async () => {
      const file = on(data)
      const { data: px, info } = await sharp(await d.page(type, file)).greyscale().raw().toBuffer({ resolveWithObject: true })
      assert.equal(Math.max(info.width, info.height), 1600)
      assert.ok(px.some((v) => v < 100), 'not blank')
      assert.match(await d.text(type, file), /Harbour letter/)
    })
  test('a file it cannot open is refused, and the next one works', async () => {
    await assert.rejects(d.page(PDF, on(Buffer.from('%PDF-1.7 nothing'))), DocumentRefused)
    await assert.rejects(d.page('text/html', on(Buffer.from('<p>'))), DocumentRefused)
    assert.match(await d.text(WORD, on(letter)), /Harbour/)
  })
  test('every type DonLoft sends is one it knows', async () => {
    for (const type of OFFICE_TYPES) await d.page(type, on(Buffer.from('x'))).catch((e: Error) => assert.doesNotMatch(e.message, /kind|type/i, type))
  })
})
