import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:net'
import { Readable } from 'node:stream'
import { after, before, describe, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { loadConfig } from '../src/config.ts'
import { inspect, realType } from '../src/filetype.ts'
import { checkScanner, MAX_ATTEMPTS, processScanJobs, queueUnscanned, releaseWaiting } from '../src/safety.ts'
import { clamd, listDate, ScannerDown } from '../src/scanner.ts'
import { memoryStore } from '../src/storage.ts'
import { setup, type MemoryStore } from './helpers.ts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

/** A stand-in for clamd that speaks its protocol; CI runs the real one too (scripts/test-scanner.sh). */
async function fakeClamd(limit = 1e9) {
  const seen: number[] = []
  let broken = false
  const server: Server = createServer((s) => {
    let buf = Buffer.alloc(0)
    let body: Buffer[] | null = null
    let size = 0
    const say = (x: string) => s.end(x + '\0')
    s.on('error', () => {})
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d])
      if (!body) {
        const end = buf.indexOf(0)
        if (end < 0) return
        const command = buf.toString('utf8', 0, end)
        buf = buf.subarray(end + 1)
        if (command === 'zVERSION') return void say(`ClamAV 1.4.3/27800/${new Date().toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) (\S+) GMT$/, '$1 $3 $2 $5 $4')}`)
        body = []
      }
      while (buf.length >= 4) {
        const n = buf.readUInt32BE(0)
        if (n === 0) {
          seen.push(size)
          const text = Buffer.concat(body).toString('latin1')
          if (broken) return void s.destroy()
          if (text.includes('VIRUS')) return void say('stream: Test.Signature FOUND')
          const heuristic = /LIMIT:(\w+)/.exec(text)?.[1]
          if (heuristic) return void say(`stream: Heuristics.Limits.Exceeded.${heuristic} FOUND`)
          if (text.includes('ODD')) return void say('stream: Cannot scan ERROR')
          return void say('stream: OK')
        }
        if (buf.length < 4 + n) return
        size += n
        if (size > limit) return void say('INSTREAM size limit exceeded. ERROR')
        body.push(buf.subarray(4, 4 + n))
        buf = buf.subarray(4 + n)
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  return { port, seen, breakDown: (b: boolean) => (broken = b), close: () => new Promise<void>((r) => server.close(() => r())) }
}

/** A zip's list of contents alone, saying what each entry opens into. */
function zipSaying(sizes: number[], zip64 = false, name = 'a') {
  const local = Buffer.from('PK\x03\x04' + '\0'.repeat(26), 'latin1')
  const entries = sizes.map((n) => {
    const b = Buffer.alloc(46 + name.length + (zip64 ? 12 : 0))
    b.write('PK\x01\x02', 0, 'latin1')
    b.writeUInt32LE(zip64 ? 0xffffffff : n, 24)
    b.writeUInt16LE(name.length, 28)
    b.write(name, 46)
    if (zip64) {
      b.writeUInt16LE(12, 30)
      b.writeUInt16LE(1, 47)
      b.writeUInt16LE(8, 49)
      b.writeBigUInt64LE(BigInt(n), 51)
    }
    return b
  })
  const list = Buffer.concat(entries)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 0, 'latin1')
  end.writeUInt16LE(zip64 ? 0xffff : sizes.length, 10)
  end.writeUInt32LE(list.length, 12)
  end.writeUInt32LE(zip64 ? 0xffffffff : local.length, 16)
  if (!zip64) return Buffer.concat([local, list, end])
  const big = Buffer.alloc(56)
  big.write('PK\x06\x06', 0, 'latin1')
  big.writeBigUInt64LE(BigInt(sizes.length), 32)
  big.writeBigUInt64LE(BigInt(list.length), 40)
  big.writeBigUInt64LE(BigInt(local.length), 48)
  const where = Buffer.alloc(20)
  where.write('PK\x06\x07', 0, 'latin1')
  where.writeBigUInt64LE(BigInt(local.length + list.length), 8)
  return Buffer.concat([local, list, big, where, end])
}
function program(at = 64) {
  const b = Buffer.alloc(at + 64)
  b.write('MZ')
  b.writeUInt32LE(at, 0x3c)
  b.write('PE\0\0', at, 'latin1')
  return b
}
async function look(name: string, body: Buffer) {
  const store = memoryStore()
  await store.put('k', body)
  return inspect(store, 'k', body.length, name)
}
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

describe('what a file really is', () => {
  test('the recorded type comes from the bytes when the name does not match them', () => {
    const cases: [string, Buffer | string, string][] = [
      ['a.pdf', '%PDF-1.7', 'application/pdf'],
      ['a.pdf', 'just words', 'application/octet-stream'],
      ['a.jpg', png, 'image/png'],
      ['a.txt', png, 'image/png'],
      ['a.txt', 'About %PDF- files', 'text/plain'],
      ['utf16.txt', Buffer.from('\ufeffHello', 'utf16le'), 'text/plain'],
      ['a.docx', 'PK\x03\x04', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      ['locked.docx', Buffer.from('d0cf11e0a1b11ae1', 'hex'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      ['a.zip', png, 'image/png'],
      ['film.mov', '\0\0\0\x18ftypisom', 'video/quicktime'],
      ['song.mp3', 'no known start', 'audio/mpeg'],
      ['photo', png, 'image/png'],
      ['a.odt', 'PK\x03\x04', 'application/vnd.oasis.opendocument.text'],
      ['a.heic', '\0\0\0\x18ftypheic', 'image/heic'],
      ['empty.jpg', '', 'image/jpeg'],
    ]
    for (const [name, body, type] of cases) assert.equal(realType(name, Buffer.from(body as string, 'latin1')), type, name)
  })

  test('a program under another name is refused, and under its own name is not', async () => {
    assert.equal((await look('invoice.pdf', program())).refused, 'disguised_program')
    assert.equal((await look('invoice.pdf', program(20_000))).refused, 'disguised_program', 'its mark is past the first part read')
    assert.equal((await look('notes.txt', Buffer.from('7f454c460201', 'hex'))).refused, 'disguised_program')
    assert.equal((await look('setup.exe', program())).refused, undefined)
    assert.equal((await look('MZ.txt', Buffer.from('MZ is how a program starts. '.repeat(9)))).refused, undefined)
  })

  test('an archive that opens into far too much is refused', async () => {
    const gb = 1024 ** 3
    assert.equal((await look('a.zip', zipSaying([gb, gb]))).refused, 'archive_bomb')
    assert.equal((await look('a.zip', zipSaying([3 * gb, 5 * gb], true))).refused, 'archive_bomb')
    assert.equal((await look('report.docx', zipSaying([2 * gb]))).refused, 'archive_bomb', 'whatever it is called')
    assert.equal((await look('a.zip', zipSaying([5000, 9000]))).refused, undefined)
    assert.equal((await look('a.zip', zipSaying([5000], true))).refused, undefined)
    const gz = gzipSync(Buffer.alloc(1000))
    assert.equal((await look('a.gz', gz)).refused, undefined)
    gz.writeUInt32LE(2 * gb, gz.length - 4)
    assert.equal((await look('a.gz', gz)).refused, 'archive_bomb')
    for (const cut of [22, 40, 60]) assert.equal((await look('cut.zip', zipSaying([gb, gb]).subarray(0, cut))).refused, undefined, 'damaged, so left alone')
  })
})

describe('the ClamAV client', () => {
  test('understands every answer, and tells a scanner that is away from one that failed', async () => {
    const c = await fakeClamd(200_000)
    const s = clamd('127.0.0.1', c.port)
    const scan = (x: string | Buffer) => s.scan(Readable.from([Buffer.from(x as string)]))
    assert.deepEqual(await scan('fine'), { result: 'clean' })
    assert.deepEqual(await scan('a VIRUS'), { result: 'found', name: 'Test.Signature' })
    assert.deepEqual(await scan('LIMIT:MaxFiles'), { result: 'limit', name: 'Heuristics.Limits.Exceeded.MaxFiles' })
    assert.deepEqual(await scan(Buffer.alloc(300_000)), { result: 'limit', name: 'StreamMaxLength' })
    await assert.rejects(scan('ODD'), /failed: stream: Cannot scan ERROR/)
    c.breakDown(true)
    await assert.rejects(scan('fine'), (e) => !(e instanceof ScannerDown))
    const v = await s.version()
    assert.ok(Math.abs(listDate(v)!.getTime() - Date.now()) < 5000, v)
    await assert.rejects(checkScanner(s, new Date(Date.now() + 9 * 86400_000)), /9 days old/)
    await c.close()
    await assert.rejects(s.version(), ScannerDown)
  })

  test('its address is checked when the server starts', () => {
    const at = (v?: string) => loadConfig({ DONLOFT_AUTH_MODE: 'dev', DONLOFT_SCANNER: v }).scanner
    assert.equal(at(), null)
    assert.equal(at(''), null)
    assert.deepEqual(at('scanner:3311'), { host: 'scanner', port: 3311 })
    assert.deepEqual(at('scanner'), { host: 'scanner', port: 3310 })
    assert.throws(() => at('http://scanner'), /host:port/)
  })
})

describe('files and the virus check', () => {
  let c: Awaited<ReturnType<typeof fakeClamd>>
  let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
  const settings = { scanner: { host: '127.0.0.1', port: 1 }, scanMaxBytes: 100_000 }
  before(async () => {
    c = await fakeClamd()
    t = await setup(settings)
  })
  after(async () => {
    await t.close()
    await c.close()
  })
  const run = (port = c.port) => processScanJobs(t.db, t.store, clamd('127.0.0.1', port), settings)

  async function workspace() {
    const person = 'p' + randomUUID().slice(0, 8)
    const scope = await t.as(person).scope()
    const base = `/v1/scopes/${scope}`
    const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object, rev?: number) =>
      t.app.inject({
        method,
        url: base + path,
        headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...(rev ? { 'if-match': `"${rev}"` } : {}) },
        ...(payload ? { payload } : {}),
      })
    const upload = async (target: object, body: Buffer) => {
      const u = (await send('POST', '/uploads', { ...target, bytes: body.length })).json()
      if (body.length)
        await t.app.inject({
          method: 'PUT',
          url: `${base}/uploads/${u.id}/parts/1`,
          headers: { 'x-dev-person': person, 'x-part-sha256': sha(body), 'content-type': 'application/octet-stream' },
          payload: body,
        })
      const done = await send('POST', `/uploads/${u.id}/complete`, { parts: body.length ? [{ index: 1, bytes: body.length, sha256: sha(body) }] : [] })
      return { u, done }
    }
    const events = async () =>
      (
        await t.db.query<{ event_type: string; payload: { versionId?: string; safety?: string; reason?: string } }>(
          `SELECT event_type, payload FROM outbox WHERE scope_id = $1 AND event_type LIKE 'version.%' ORDER BY created_at, id`,
          [scope],
        )
      ).rows.map((e) => [e.event_type, e.payload.safety, ...(e.payload.reason ? [e.payload.reason] : [])].join(' '))
    return {
      person,
      scope,
      send,
      upload,
      events,
      file: async (name: string, text: string | Buffer = name) => {
        const { u, done } = await upload({ name, parentId: null }, Buffer.from(text as string))
        assert.equal(done.json().stage, 'ready', done.body)
        return { id: u.fileId as string, version: done.json().versionId as string }
      },
      item: async (id: string) => (await send('GET', `/items/${id}`)).json(),
    }
  }

  test('a new file waits: nobody opens, shares, publishes or hands it over until it passes', async () => {
    const w = await workspace()
    const f = await w.file('plan.txt')
    const waiting = await w.item(f.id)
    assert.equal(waiting.safety, 'pending')
    assert.deepEqual(waiting.actions, ['replace', 'manage'])
    assert.deepEqual(waiting.media, { state: 'pending' })
    const content = `/items/${f.id}/versions/${f.version}/content`
    const tries: [('GET' | 'POST' | 'PUT'), string, object?][] = [
      ['GET', content],
      ['GET', `/items/${f.id}/versions/${f.version}/renditions/w360`],
      ['GET', `/export/versions/${f.version}/content`],
      ['PUT', `/items/${f.id}/publication`, { versionId: f.version }],
      ['PUT', `/items/${f.id}/review-link`, { mode: 'pinned', days: 7 }],
      ['PUT', `/collections/${randomUUID()}`, { published: { title: 'C', pins: [{ itemId: f.id, versionId: f.version, name: 'plan' }] } }],
      ['POST', `/items/${f.id}/invites`, { versionId: f.version, role: 'downloader', days: 7, anyone: true }],
    ]
    for (const [method, path, body] of tries) {
      const r = await w.send(method, path, body)
      assert.equal(r.statusCode, 409, `${method} ${path}: ${r.body}`)
      assert.equal(r.json().code, 'being_checked')
      assert.ok(r.headers['retry-after'])
    }
    const about = await w.send('PUT', `/items/${f.id}/versions/${f.version}/about`, { credit: 'Me' })
    assert.equal(about.statusCode, 200, 'describing it opens nothing')

    assert.equal((await run()).checked, 1)
    const passed = await w.item(f.id)
    assert.equal(passed.safety, 'clean')
    assert.ok(passed.actions.includes('download'))
    assert.equal((await w.send('GET', content)).body, 'plan.txt')
    assert.deepEqual(await w.events(), ['version.created pending', 'version.available clean'])
  })

  test('a file with a virus stays closed, for its copy too, and its owner can still remove it', async () => {
    const w = await workspace()
    const f = await w.file('gift.txt', 'a VIRUS')
    const copy = (await w.send('POST', `/items/${f.id}/copy`, { parentId: null, name: 'copy.txt' })).json()
    assert.equal((await run()).blocked, 1)
    for (const id of [f.id, copy.id]) {
      const e = await w.item(id)
      assert.deepEqual([e.safety, e.safetyReason], ['blocked', 'malware'])
      assert.doesNotMatch(JSON.stringify(e), /Test\.Signature/, 'the virus name is for staff')
    }
    const r = await w.send('GET', `/items/${f.id}/versions/${f.version}/content`)
    assert.deepEqual([r.statusCode, r.json().code], [409, 'file_blocked'])
    assert.equal((await w.send('POST', `/items/${f.id}/copy`, { parentId: null, name: 'again.txt' })).json().code, 'file_blocked')
    assert.equal((await w.send('POST', `/items/${f.id}/versions/${f.version}/restore`, undefined, 1)).json().code, 'file_blocked')
    assert.deepEqual(await w.events(), ['version.created pending', 'version.blocked blocked malware', 'version.blocked blocked malware'])
    const sizes = await t.db.query(`SELECT 1 FROM processing_job WHERE scope_id = $1`, [w.scope])
    assert.equal(sizes.rowCount, 0, 'no sizes are made from it')
    assert.equal((await w.send('POST', `/items/${f.id}/trash`, undefined, 1)).statusCode, 200)
    assert.equal((await w.send('DELETE', `/items/${f.id}`, undefined, 2)).statusCode, 202)
  })

  test('a link that follows edits keeps showing the version before until the new one passes', async () => {
    const w = await workspace()
    const f = await w.file('draft.txt', 'one')
    const token = (await w.send('PUT', `/items/${f.id}/review-link`, { mode: 'latest', days: 7 })).json().token
    const open = () => t.app.inject({ method: 'GET', url: `/v1/links/${token}/content` })
    assert.equal((await open()).json().code, 'being_checked', 'there is no version before')
    await run()
    assert.equal((await open()).body, 'one')
    await w.upload({ fileId: f.id, expectedRevision: 1 }, Buffer.from('two VIRUS'))
    assert.equal((await open()).body, 'one')
    await run()
    assert.equal((await open()).body, 'one', 'blocked, so never shown')
    await w.upload({ fileId: f.id, expectedRevision: 2 }, Buffer.from('three'))
    await run()
    assert.equal((await open()).body, 'three')
  })

  test('while the scanner is away files wait, for as long as it takes', async () => {
    const w = await workspace()
    const f = await w.file('wait.txt')
    for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
      const r = await run(1)
      assert.match(r.down!, /cannot be reached/)
      assert.equal(r.checked, 0)
      await t.db.query('UPDATE scan_job SET next_attempt_at = now()')
    }
    assert.equal((await w.item(f.id)).safety, 'pending')
    await run()
    assert.equal((await w.item(f.id)).safety, 'clean')
  })

  test('a file the scanner breaks on is closed after a few tries, and storage trouble is not counted', async () => {
    const w = await workspace()
    const f = await w.file('odd.txt', 'ODD')
    const again = () => t.db.query('UPDATE scan_job SET next_attempt_at = now()')
    const read = t.store.read
    t.store.read = async () => {
      throw new Error('storage away')
    }
    for (let i = 0; i < MAX_ATTEMPTS + 1; i++) {
      await run()
      await again()
    }
    t.store.read = read
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      await run()
      assert.equal((await w.item(f.id)).safety, 'pending', `try ${i}`)
      await again()
    }
    await run()
    const e = await w.item(f.id)
    assert.deepEqual([e.safety, e.safetyReason], ['blocked', 'check_failed'])
  })

  test('what the scanner cannot check in full is marked, and a small file that hits its limits is closed', async () => {
    const w = await workspace()
    const empty = await w.file('empty.txt', '')
    const large = await w.file('large.txt', Buffer.alloc(100_001, 'x'))
    const many = await w.file('many.txt', 'LIMIT:MaxFiles')
    const bomb = await w.file('bomb.txt', 'LIMIT:MaxScanSize')
    const deep = await w.file('deep.txt', 'LIMIT:MaxRecursion')
    assert.equal((await run()).checked, 3, 'empty and too large files are not sent')
    const states = await Promise.all([empty, large, many, bomb, deep].map(async (f) => w.item(f.id)))
    assert.deepEqual(
      states.map((e) => [e.safety, e.safetyReason].filter(Boolean).join(' ')),
      ['clean', 'skipped too_large', 'skipped too_complex', 'blocked archive_bomb', 'blocked archive_bomb'],
    )
    assert.ok(states[1].actions.includes('download'))
  })

  test('refused files are not saved, and their space is given back', async () => {
    const w = await workspace()
    const before = t.store.keys().length
    for (const [name, body, code] of [
      ['invoice.pdf', program(), 'disguised_program'],
      ['photos.zip', zipSaying([1024 ** 3, 1024 ** 3]), 'archive_bomb'],
    ] as const) {
      const { u, done } = await w.upload({ name, parentId: null }, body)
      assert.deepEqual([done.statusCode, done.json().code], [422, code])
      const after = (await w.send('GET', `/uploads/${u.id}`)).json()
      assert.deepEqual([after.stage, after.reasonCode], ['rejected', code])
    }
    assert.deepEqual((await w.send('GET', '/items')).json().items, [])
    assert.equal(t.store.keys().length, before)
    const q = await t.db.query<{ reserved_bytes: number }>('SELECT reserved_bytes FROM quota WHERE scope_id = $1', [w.scope])
    assert.equal(Number(q.rows[0]!.reserved_bytes), 0)
  })

  test('a file sent through a file request goes through the same checks', async () => {
    const w = await workspace()
    const folder = (await w.send('POST', '/folders', { name: 'In', parentId: null })).json().id
    const token = (
      await w.send('PUT', `/requests/${randomUUID()}`, { title: 'Send', folderId: folder, expiresAt: new Date(Date.now() + 86400_000).toISOString() })
    ).json().token
    const drop = (name: string, payload: Buffer) =>
      t.app.inject({ method: 'POST', url: `/v1/links/drop/${token}/files`, headers: { 'x-file-name': name, 'content-type': 'application/octet-stream' }, payload })
    const before = t.store.keys().length
    assert.equal((await drop('cv.pdf', program())).json().code, 'disguised_program')
    // Without an account the rules are stricter, because the scanner may be off.
    assert.equal((await drop('art.psd', program())).json().code, 'disguised_program')
    assert.equal((await drop('photos.zip', zipSaying([9], false, 'album/setup.EXE'))).json().code, 'program_inside')
    assert.equal((await drop('report.docx', zipSaying([9], false, 'word/vbaProject.bin'))).json().code, 'program_inside')
    assert.equal((await drop('report.docx', Buffer.from('d0cf11e0a1b11ae1', 'hex'))).json().code, 'cannot_check')
    assert.equal((await drop('cut.zip', zipSaying([9], false, 'a.txt').subarray(0, 40))).json().code, 'cannot_check')
    assert.equal(t.store.keys().length, before)
    assert.equal((await drop('site.zip', zipSaying([9], false, 'site/index.html'))).statusCode, 201)
    assert.equal((await drop('note.txt', Buffer.from('a VIRUS'))).statusCode, 201)
    const listed = async () => (await w.send('GET', `/items?parentId=${folder}`)).json().items[0]
    assert.equal((await listed()).safety, 'pending')
    await run()
    assert.equal((await listed()).safety, 'blocked')
  })

  test('files from before the scanner stay usable while it catches up, after new ones', async () => {
    const w = await workspace()
    t.config.scanner = null
    const old = await w.file('old.txt')
    const bad = await w.file('old-bad.txt', 'an old VIRUS')
    const odd = await w.file('old-odd.txt', 'ODD')
    t.config.scanner = settings.scanner
    assert.equal((await w.item(old.id)).safety, 'unscanned')
    const link = (await w.send('PUT', `/items/${bad.id}/publication`, { versionId: bad.version })).json().id
    assert.equal(await queueUnscanned(t.db, settings), 3)
    assert.equal(await queueUnscanned(t.db, settings), 0, 'queued once')
    assert.equal((await w.send('GET', `/items/${old.id}/versions/${old.version}/content`)).statusCode, 200)
    const fresh = await w.file('new.txt', 'new and longer')
    const order = c.seen.length
    await run()
    assert.equal(c.seen[order], 'new and longer'.length, 'the new file went first')
    assert.equal((await w.item(old.id)).safety, 'clean')
    assert.equal((await w.item(fresh.id)).safety, 'clean')
    assert.equal((await w.item(bad.id)).safety, 'blocked')
    assert.equal((await t.app.inject({ method: 'GET', url: `/v1/links/${link}/content` })).statusCode, 404, 'its public page ends')
    await t.db.query('UPDATE scan_job SET next_attempt_at = now(), attempts = $1', [MAX_ATTEMPTS])
    await run()
    assert.equal((await w.item(odd.id)).safety, 'skipped', 'was usable, so it stays usable')
  })

  test('when the scanner is taken away, waiting files are let through unscanned', async () => {
    const w = await workspace()
    const f = await w.file('left.txt')
    await releaseWaiting(t.db)
    assert.equal((await w.item(f.id)).safety, 'unscanned')
    assert.deepEqual(await w.events(), ['version.created pending', 'version.available unscanned'])
    const left = await t.db.query('SELECT 1 FROM scan_job')
    assert.equal(left.rowCount, 0)
  })
})
