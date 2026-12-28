// Finding files by the words inside them (src/words.ts, src/text-index.ts), and who may.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { emptyExpiredTrash } from '../src/routes/lifecycle.ts'
import { setSafety } from '../src/safety.ts'
import { tools } from '../src/makers.ts'
import { followFiles, readDueWords } from '../src/text-index.ts'
import { plainWords, readWords } from '../src/words.ts'
import { DocumentsAway, type Documents } from '../src/documents.ts'
import { setup, type MemoryStore } from './helpers.ts'
import { docx, paragraph, pdf, rtf, zip } from './office.ts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const dir = mkdtempSync(join(tmpdir(), 'search-test-'))
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const SLIDES = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const ORG = '7b0f2c11-5a55-4d0c-8f0e-2f6f7f5b1a77'
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type Item = { id: string; name: string; revision: number }

let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
/** The team's workspace, where boss is the owner, clerk is in Finance and other is not. */
let S = ''
const ids: Record<string, string> = {}
before(async () => {
  t = await setup({ rateLimitPerIp: 0, rateLimitPerPerson: 0, devTeams: [{ id: ORG, name: 'Harbour', members: { boss: 'owner', clerk: 'member', other: 'member' } }] })
  S = `/v1/scopes/${(await call('boss', 'POST', '/v1/team/workspace')).json().workspace.scopeId}`
  for (const p of ['boss', 'clerk', 'other']) {
    ids[p] = (await call(p, 'GET', '/v1/me')).json().principalId
    await call(p, 'GET', '/v1/team')
  }
  for (const p of ['clerk', 'other']) assert.equal((await call('boss', 'PUT', `${S}/team/members/${ids[p]}`, { access: 'editor' })).statusCode, 204)
})
after(async () => {
  await t.close()
  rmSync(dir, { recursive: true, force: true })
})

const call = (person: string, method: Method, url: string, payload?: unknown, extra: Record<string, string> = {}) =>
  t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
const own = async (person: string) => `/v1/scopes/${await t.as(person).scope()}`
async function add(person: string, at: string, name: string, data: Buffer | string, more: { parentId?: string; onto?: Item } = {}) {
  const body = Buffer.from(data as string)
  const to = more.onto ? { fileId: more.onto.id, expectedRevision: more.onto.revision } : { name, parentId: more.parentId ?? null }
  const up = await call(person, 'POST', `${at}/uploads`, { ...to, bytes: body.length })
  assert.equal(up.statusCode, 201, up.body)
  const one = `${at}/uploads/${up.json().id}`
  await call(person, 'PUT', `${one}/parts/1`, body, { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(body) })
  const done = await call(person, 'POST', `${one}/complete`, { parts: [{ index: 1, bytes: body.length, sha256: sha(body) }] })
  assert.equal(done.statusCode, 202, done.body)
  return (await call(person, 'GET', `${at}/items/${done.json().fileId}`)).json() as Item
}
const readAll = (documents: Documents | null = null) => readDueWords(t.db, t.store, documents)
async function find(person: string, at: string, query: string) {
  const r = await call(person, 'GET', `${at}/search?query=${encodeURIComponent(query)}`)
  assert.equal(r.statusCode, 200, r.body)
  return r.json() as { complete: boolean; items: { match: 'name' | 'text'; item: Item }[] }
}
const names = async (person: string, at: string, query: string) => (await find(person, at, query)).items.map((x) => x.item.name)
const words = async (type: string, data: Buffer) => {
  const f = join(dir, randomUUID())
  writeFileSync(f, data)
  return plainWords(await readWords(type, f, null))
}
const rows = async (at: string) => (await t.db.query<{ state: string; reason: string | null }>('SELECT state, reason FROM content_text WHERE scope_id = $1', [at.split('/').at(-1)])).rows

describe('reading words', () => {
  test('Word: pieces of one word stay together, and what is hidden stays out', async () => {
    const body =
      '<w:p><w:r><w:t>Tena</w:t></w:r><w:r><w:t>ncy</w:t></w:r><w:r><w:tab/><w:t>Caf&#233; &amp; bar</w:t></w:r></w:p><w:p><w:del><w:r><w:delText>secretprice</w:delText></w:r></w:del><w:r><w:instrText>HYPERLINK</w:instrText></w:r><w:r><w:t>end</w:t></w:r></w:p>'
    assert.equal(await words(WORD, docx(body, { 'word/footnotes.xml': '<w:p><w:t>a note</w:t></w:p>', 'docProps/app.xml': '<a>Nobody</a>' })), 'Tenancy Cafe & bar end a note')
  })
  test('Excel: words, sheet names and long numbers, not the numbers of words', async () => {
    const book = zip({
      'xl/workbook.xml': '<workbook><sheets><sheet name="Stock &amp; sales" sheetId="1"/></sheets></workbook>',
      'xl/sharedStrings.xml': '<sst><si><t>Cement</t></si><si><r><t>Roof</t></r><r><t>ing</t></r></si></sst>',
      'xl/worksheets/sheet1.xml': '<c r="A1" t="s"><v>10000</v></c><c r="A2"><v>7654321</v></c><c r="A3"><v>12.5</v></c><c r="A4" t="inlineStr"><is><t>Inline</t></is></c>',
    })
    assert.equal(await words(EXCEL, book), 'Stock & sales Cement Roof ing 7654321 Inline')
  })
  test('PowerPoint: slides and notes', async () => {
    const deck = zip({ 'ppt/slides/slide1.xml': '<a:p><a:r><a:t>Harbour</a:t></a:r></a:p><a:p><a:t>plan</a:t></a:p>', 'ppt/notesSlides/notesSlide1.xml': '<a:p><a:t>say hello</a:t></a:p>' })
    assert.equal(await words(SLIDES, deck), 'Harbour plan say hello')
  })
  test('a damaged, locked or swollen file is refused and never hangs', async () => {
    await assert.rejects(words(WORD, Buffer.from('PK\x03\x04 nothing')), /damaged/)
    await assert.rejects(words(WORD, zip({ 'word/document.xml': 'x' }, { locked: true })), /password/)
    await assert.rejects(words(WORD, zip({ 'word/document.xml': 'a'.repeat(70 * 1024 ** 2) })), /too much/)
    const whole = docx(paragraph('fine'))
    for (let i = 0; i < whole.length; i += 7) {
      const bent = Buffer.from(whole)
      bent[i] = bent[i]! ^ 0xff
      await words(WORD, bent).catch((e: Error) => assert.match(e.message, /damaged|password|too much/))
    }
    const began = Date.now()
    await words(WORD, zip({ 'word/document.xml': '<w:p'.repeat(5_000_000) }))
    assert.ok(Date.now() - began < 10_000, 'open tags without an end cost no more than others')
  })
  test('text in the encodings Windows writes', async () => {
    assert.equal(await words('text/plain', Buffer.from('\ufeffNkrumah', 'utf16le')), 'Nkrumah')
    assert.equal(await words('text/plain', Buffer.from('Résumé', 'latin1')), 'Resume')
  })
  test('references, addresses and file names come apart', () => {
    assert.equal(plainWords('INV-2026/14 for ama@shop.example, plan_v2.pdf at 3.50 on 12.05.2026'), 'INV 2026 14 for ama shop example, plan v2 pdf at 3.50 on 12.05.2026')
    assert.equal(plainWords('cement -roofing "osu road" well-known'), 'cement -roofing "osu road" well-known')
  })
})

describe('finding', () => {
  test('by words inside, by the start of the last word, and by name first', async () => {
    const at = await own('ama')
    await add('ama', at, 'scan-004.docx', docx(paragraph('Tenancy agreement for the Osu warehouse, signed by Mr Mensah')))
    await add('ama', at, 'notes.txt', 'Call the plumber about invoices')
    await add('ama', at, 'warehouse.csv', 'name,price\nbolt,3\nreference,INV-2026/14')
    assert.equal((await find('ama', at, 'mensah')).complete, false, 'words are still being read')
    await readAll()
    const r = await find('ama', at, 'warehouse')
    assert.equal(r.complete, true)
    assert.deepEqual(r.items.map((x) => [x.match, x.item.name]), [['name', 'warehouse.csv'], ['text', 'scan-004.docx']])
    assert.deepEqual(await names('ama', at, 'tenancy agree'), ['scan-004.docx'])
    assert.deepEqual(await names('ama', at, 'invoice'), ['notes.txt'], 'another ending')
    assert.deepEqual(await names('ama', at, '"osu warehouse"'), ['scan-004.docx'])
    assert.deepEqual(await names('ama', at, '"warehouse osu"'), [])
    assert.deepEqual(await names('ama', at, 'inv-2026'), ['warehouse.csv'])
    assert.deepEqual(await names('ama', at, '2026'), ['warehouse.csv'])
    for (const odd of ['the', '!!', `' | '`, ':*', '((', '""', '\\ %_', 'a:b & !c', 'warehouse:*']) await find('ama', at, odd)
  })
  test('nobody else’s files, even with the workspace mark typed in', async () => {
    const at = await own('ama')
    const theirs = await own('kojo')
    assert.deepEqual(await names('kojo', theirs, 'mensah'), [])
    assert.deepEqual(await names('kojo', theirs, `mensah or scope:${at.split('/').at(-1)}`), [])
    assert.ok([403, 404].includes((await call('kojo', 'GET', `${at}/search?query=mensah`)).statusCode))
  })
  test('the current version only, and nothing in Trash, blocked or deleted', async () => {
    const at = await own('efua')
    const folder = (await call('efua', 'POST', `${at}/folders`, { name: 'Box', parentId: null })).json() as Item
    await add('efua', at, 'one.txt', 'pineapple crates', { parentId: folder.id })
    await readAll()
    assert.deepEqual(await names('efua', at, 'pineapple'), ['one.txt'])
    const bin = await call('efua', 'POST', `${at}/items/${folder.id}/trash`, {}, { 'if-match': `"${folder.revision}"` })
    assert.ok(bin.statusCode < 300, bin.body)
    assert.deepEqual(await names('efua', at, 'pineapple'), [], 'its folder is in Trash')
    await t.db.query(`UPDATE entry SET trashed_at = now() - interval '100 days' WHERE id = $1`, [folder.id])
    await emptyExpiredTrash(t.db, t.store, 30)
    assert.equal((await rows(at)).length, 0, 'the words went with the file')

    await add('efua', at, 'bad.txt', 'mango crates')
    await readAll()
    const c = (await t.db.query<{ id: string; scope_id: string }>(`SELECT c.id, c.scope_id FROM content c JOIN file_version v ON v.content_id = c.id JOIN entry e ON e.id = v.file_id WHERE e.display_name = 'bad.txt'`)).rows[0]!
    await t.db.tx((q) => setSafety(q, c.scope_id, c.id, () => ({ safety: 'blocked', reason: 'virus' }), null))
    assert.deepEqual(await names('efua', at, 'mango'), [])
    assert.equal((await rows(at)).length, 0)
  })
  test('a new version replaces the words of the old one', async () => {
    const at = await own('yaw')
    const f = await add('yaw', at, 'plan.txt', 'yellow door')
    await readAll()
    await add('yaw', at, 'plan.txt', 'green door', { onto: f })
    assert.deepEqual(await names('yaw', at, 'yellow'), [], 'at once, before the new words are read')
    await readAll()
    assert.deepEqual(await names('yaw', at, 'green'), ['plan.txt'])
    assert.equal((await rows(at)).length, 2)
    await t.db.query(`UPDATE content_text SET created_at = now() - interval '1 hour'`)
    await followFiles(t.db, null)
    assert.equal((await rows(at)).length, 1, 'the old words are deleted')
  })
  test('a department’s files only for its members and managers, and what is labelled by name only', async () => {
    const dep = (await call('boss', 'POST', `${S}/departments`, { name: 'Finance', members: [{ id: ids.clerk, access: 'editor' }] })).json().folderId as string
    await add('clerk', S, 'pay.txt', 'salaries for december', { parentId: dep })
    const papers = (await call('other', 'POST', `${S}/folders`, { name: 'Papers', parentId: null })).json() as Item
    await add('other', S, 'passport.txt', 'born in kumasi', { parentId: papers.id })
    await readAll()
    assert.deepEqual(await names('clerk', S, 'salaries'), ['pay.txt'])
    assert.deepEqual(await names('boss', S, 'salaries'), ['pay.txt'])
    assert.deepEqual(await names('other', S, 'salaries'), [])
    assert.deepEqual(await names('other', S, 'pay'), [])
    assert.deepEqual(await names('boss', S, 'kumasi'), ['passport.txt'])
    const marked = await call('other', 'PUT', `${S}/items/${papers.id}/sensitivity`, { kind: 'identity' }, { 'if-match': `"${papers.revision}"` })
    assert.ok(marked.statusCode < 300, marked.body)
    assert.deepEqual(await names('boss', S, 'kumasi'), [])
    assert.deepEqual(await names('boss', S, 'passport'), ['passport.txt'])
  })
  test('switched off, only names are found', async () => {
    t.config.textSearch = false
    try {
      const r = await find('ama', await own('ama'), 'warehouse')
      assert.deepEqual(r, { ...r, complete: true })
      assert.deepEqual(r.items.map((x) => x.match), ['name'])
    } finally {
      t.config.textSearch = true
    }
  })
})

describe('keeping words', () => {
  test('files from before, and a lost table, are read again', async () => {
    const at = await own('ama')
    await t.db.query('DELETE FROM content_text')
    assert.ok((await followFiles(t.db, null)).queued! >= 3)
    assert.equal((await followFiles(t.db, null)).queued, 0)
    await readAll()
    assert.deepEqual(await names('ama', at, 'mensah'), ['scan-004.docx'])
  })
  test('PDF', { skip: !tools().pdftoppm && 'no poppler here' }, async () => {
    const at = await own('ama')
    await add('ama', at, 'letter.pdf', pdf('Shipment of cocoa beans'))
    await readAll()
    assert.deepEqual(await names('ama', at, 'cocoa'), ['letter.pdf'])
  })
  test('an older Office file waits for the service, and a service that is away says nothing about it', async () => {
    const at = await own('abena')
    await add('abena', at, 'old.rtf', rtf('Fishing licence'))
    await readAll()
    assert.equal((await rows(at)).length, 0, 'nothing here reads it')
    let away = true
    const service: Documents = {
      page: () => Promise.reject(new Error('not asked')),
      text: () => (away ? Promise.reject(new DocumentsAway('no')) : Promise.resolve('Fishing licence')),
      up: () => Promise.resolve(!away),
    }
    await followFiles(t.db, service)
    await readAll(service)
    assert.equal((await rows(at))[0]!.state, 'waiting')
    away = false
    await t.db.query('UPDATE content_text SET next_attempt_at = now()')
    await readAll(service)
    assert.deepEqual(await names('abena', at, 'fishing'), ['old.rtf'])
  })
  test('a file with more different words than PostgreSQL keeps is kept in part', async () => {
    const at = await own('esi')
    let n = 0
    await add('esi', at, 'long.txt', 'firstword ' + Array.from({ length: 60_000 }, () => sha(Buffer.from(String(n++))).slice(0, 25)).join(' '))
    await readAll()
    assert.deepEqual((await rows(at)).map((x) => x.state), ['done'])
    assert.deepEqual(await names('esi', at, 'firstword'), ['long.txt'])
  })
  test('a file that cannot be read is said once and not tried for ever', async () => {
    const at = await own('kwame')
    await add('kwame', at, 'broken.docx', 'PK\x03\x04 broken')
    await readAll()
    assert.equal((await rows(at))[0]!.state, 'none')
    assert.equal(await readAll(), 0)
    assert.equal((await find('kwame', at, 'anything')).complete, true)
  })
})
