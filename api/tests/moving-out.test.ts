// Moving a workspace to storage its owner controls (src/moving-out.ts, docs/32-moving-out.md).
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import dns from 'node:dns'
import { createServer } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import type { AddressInfo } from 'node:net'
import { after, describe, test } from 'node:test'
import { CreateBucketCommand, GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3'
import { apiClient } from '../../lib/api.ts'
import { Meter } from '../src/meter.ts'
import { pruneExports, runExports } from '../src/moving-out.ts'
import { makeSealer, sealerFor } from '../src/sealed.ts'
import { memoryStore, type BlobStore } from '../src/storage.ts'
import { checkEndpoint, openTarget } from '../src/target.ts'
import { setup } from './helpers.ts'

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

test('sealed keys open only with the same key and purpose, and never show in the sealed bytes', () => {
  const a = makeSealer('a'.repeat(32))
  const sealed = a.seal({ secret: 'hunter2hunter2' }, 'job 1')
  assert.ok(!sealed.includes('hunter2'))
  assert.deepEqual(makeSealer('a'.repeat(32)).open(sealed, 'job 1'), { secret: 'hunter2hunter2' })
  assert.throws(() => a.open(sealed, 'job 2'))
  assert.throws(() => makeSealer('b'.repeat(32)).open(sealed, 'job 1'))
  assert.notEqual(makeSealer('').id, makeSealer('').id, 'without a setting every start has its own key')
})

test('a customer cannot point DonLoft at a private address', async () => {
  for (const bad of ['http://s3.example.com', 'https://127.0.0.1', 'https://169.254.169.254', 'https://10.0.0.5', 'https://[::1]', 'https://[::ffff:10.0.0.1]',
    'https://db', 'https://minio.internal', 'https://s3.example.com:9000', 'https://u:p@s3.example.com', 'https://s3.example.com/bucket', 'https://s3.example.com/?x=1', 'https://2130706433', 'ftp://s3.example.com'])
    assert.throws(() => checkEndpoint(bad, false), (e: { status?: number }) => e.status === 400, bad)
  assert.equal(checkEndpoint('s3.example.com', false), 'https://s3.example.com')
  // A public name that points inside is refused when connecting, whatever was checked before.
  const real = dns.lookup
  dns.lookup = ((_: string, __: object, done: (e: null, found: object[]) => void) => done(null, [{ address: '10.0.0.5', family: 4 }])) as unknown as typeof dns.lookup
  syncBuiltinESMExports()
  const t = openTarget({ endpoint: 'https://s3.example.com', region: 'x', bucket: 'bbb', folder: '' }, { accessKeyId: 'a', secretAccessKey: 'b' })
  try {
    await assert.rejects(t.tryOut('x', 'y'), (e: { problem?: string }) => e.problem === 'blocked')
  } finally {
    t.close()
    dns.lookup = real
    syncBuiltinESMExports()
  }
})

const endpoint = process.env.TEST_S3_ENDPOINT
const skip = !endpoint && 'set TEST_S3_ENDPOINT'
const credentials = { accessKeyId: 'test', secretAccessKey: 'testsecret' }
const KEYS = { accessKeyId: 'test', secretAccessKey: 'testsecret' }

describe('moving out', { skip }, () => {
  const s3 = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials })
  after(() => s3.destroy())

  async function world(store: BlobStore = memoryStore()) {
    const t = await setup<BlobStore>({ partSize: 1024 * 1024, exportsAllowLocal: true }, store)
    await t.app.listen({ port: 0, host: '127.0.0.1' })
    const base = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`
    const api = apiClient({ base, person: 'leaver' })
    const s = (await api.scopes())[0]!.id
    const bucket = `leave-${randomUUID().slice(0, 8)}`
    await s3.send(new CreateBucketCommand({ Bucket: bucket }))
    const meter = new Meter(t.db)
    const errors: unknown[] = []
    return {
      ...t, api, s, bucket, meter, base, errors,
      ama: t.as('leaver'),
      work: (over: object = {}) =>
        runExports({ db: t.db, store: t.store, sealer: sealerFor(''), meter, allowLocal: true, onError: (e) => errors.push(e), ...over }),
      put: async (name: string, body: Uint8Array | string, parentId: string | null = null) =>
        api.item(s, (await api.upload(s, new Blob([body as BlobPart]), { name, parentId })).fileId),
      start: (over: object = {}) => t.as('leaver').post(`/v1/scopes/${s}/exports`, { endpoint, bucket, ...KEYS, ...over }),
      read: async (id: string) => (await t.as('leaver').get(`/v1/scopes/${s}/exports/${id}`)).json(),
      job: async () => (await t.db.query<Record<string, any>>(`SELECT * FROM export_job WHERE scope_id = $1 ORDER BY created_at DESC LIMIT 1`, [s])).rows[0]!,
      objects: async () => {
        const out = new Map<string, Buffer>()
        for (const o of (await s3.send(new ListObjectsV2Command({ Bucket: bucket }))).Contents ?? []) {
          const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: o.Key }))
          out.set(o.Key!, Buffer.from(await r.Body!.transformToByteArray()))
        }
        return out
      },
    }
  }

  test('everything arrives with folders, old versions, records and matching checksums, and the keys are gone', async () => {
    const t = await world()
    const big = randomBytes(20 * 1024 * 1024)
    const folder = await t.api.createFolder(t.s, 'Été 📷', null)
    const doc = await t.put('notes.txt', 'one', folder.id)
    await t.api.upload(t.s, new Blob(['two']), { replace: doc })
    await t.put('big.bin', big)
    await t.put('empty.txt', '')
    const deep = 'x'.repeat(250)
    let parent: string | null = null
    for (let i = 0; i < 4; i++) parent = (await t.api.createFolder(t.s, deep, parent)).id
    await t.put('deep.txt', 'deep', parent)
    const trashed = await t.put('old.txt', 'old')
    await t.api.trash(t.s, trashed)

    const r = await t.start({ trash: true, prefix: 'my backups/../2026' })
    assert.equal(r.statusCode, 201, r.body)
    const started = r.json()
    assert.deepEqual([started.state, started.versions, started.files, started.folders], ['running', 6, 5, 5])
    assert.ok(!r.body.includes('testsecret'))
    const during = await t.job()
    assert.ok(during.keys && !Buffer.from(during.keys).includes('testsecret'))
    // The database holds the secret nowhere else either.
    const receipts = await t.db.query<{ r: string }>(`SELECT response::text AS r FROM command_receipt`)
    assert.ok(!JSON.stringify(receipts.rows).includes('testsecret'))
    assert.equal((await t.start()).json().code, 'export_active')

    await t.work()
    assert.deepEqual(t.errors, [])
    const done = await t.read(started.id)
    assert.deepEqual([done.state, done.copied, done.failed, done.skipped, done.problems], ['done', 6, 0, 0, []])
    const row = await t.job()
    assert.deepEqual([row.keys, row.key_id, row.keys_at], [null, null, null])

    const all = await t.objects()
    const f = done.target.folder as string
    assert.match(f, /^my backups\/2026\/DonLoft \d{4}-\d\d-\d\d [0-9a-f]{8}\/$/)
    assert.ok([...all.keys()].every((k) => k.startsWith(f)))
    const at = (p: string) => all.get(f + p)!
    assert.equal(at('Files/Été 📷/notes.txt').toString(), 'two')
    assert.equal(at('Versions/v1/Files/Été 📷/notes.txt').toString(), 'one')
    assert.ok(at('Files/big.bin').equals(big))
    assert.equal(at('Files/empty.txt').length, 0)
    assert.equal(at(`Trash/old.txt (${trashed.id.slice(0, 8)})`).toString(), 'old')
    assert.equal([...all].find(([k]) => k.startsWith(f + 'Long paths/'))![1].toString(), 'deep')

    // The checksum list matches the bytes that are there.
    const sums = at('manifests/checksums.sha256').toString().trimEnd().split('\n')
    assert.equal(sums.length, 6)
    for (const line of sums) assert.equal(sha(at(line.slice(66))), line.slice(0, 64), line)
    const read = (name: string) => JSON.parse(at(`manifests/${name}.json`).toString())
    for (const name of ['metadata', 'permissions', 'publications', 'external-references', 'comments', 'audit-export']) assert.equal(read(name).workspaceId, t.s)
    assert.equal(read('folders').folders.length, 5)
    assert.equal(read('files').files.find((x: { name: string }) => x.name === 'notes.txt').versions, 2)
    assert.equal(read('versions').versions.length, 6)
    assert.equal(read('permissions').members[0].role, 'owner')
    const report = read('report')
    assert.deepEqual([report.copied, report.notCopied], [6, []])
    for (const [path, digest] of Object.entries(report.records)) assert.equal(sha(at(path)), digest, path)
    assert.match(at('README.txt').toString(), /copied and checked: 6 of 6/)
    // What left is counted, and the files are still in DonLoft.
    await t.meter.flush()
    const sent = await t.db.query<{ bytes: number }>(`SELECT bytes FROM usage_transfer WHERE scope_id = $1 AND kind = 'export'`, [t.s])
    assert.equal(sent.rows[0]!.bytes, big.length + 13)
    assert.equal((await t.api.list(t.s, {})).length > 0, true)
    // Counts outlive the list behind them.
    await t.db.query(`UPDATE export_job SET finished_at = now() - interval '31 days'`)
    await pruneExports(t.db)
    assert.equal((await t.db.query('SELECT 1 FROM export_item')).rowCount, 0)
    assert.equal((await t.read(started.id)).copied, 6)
    await t.close()
  })

  test('the records hold access and links, but no secret addresses', async () => {
    const t = await world()
    const file = await t.put('plan.pdf', 'plan')
    await t.as('kofi').scope()
    const token = randomBytes(18).toString('base64url')
    const me = (await t.db.query<{ id: string }>(`SELECT id FROM principal WHERE person_ref = 'dev:leaver'`)).rows[0]!.id
    const kofi = (await t.db.query<{ id: string }>(`SELECT id FROM principal WHERE person_ref = 'dev:kofi'`)).rows[0]!.id
    await t.db.query(`INSERT INTO access_grant (scope_id, file_id, version_id, principal_id, role, created_by) VALUES ($1, $2, $3, $4, 'viewer', $5)`, [t.s, file.id, file.versionId, kofi, me])
    await t.db.query(
      `INSERT INTO file_link (scope_id, file_id, kind, token, mode, name, created_by, expires_at) VALUES ($1, $2, 'review', $3, 'latest', 'plan.pdf', $4, now() + interval '1 day')`,
      [t.s, file.id, token, me],
    )
    const id = (await t.start()).json().id
    await t.work()
    assert.equal((await t.read(id)).state, 'done')
    const all = await t.objects()
    const get = (n: string) => JSON.parse([...all].find(([k]) => k.endsWith(`manifests/${n}.json`))![1].toString())
    assert.deepEqual([get('permissions').people[0].name, get('permissions').people[0].role], ['kofi', 'viewer'])
    assert.equal(get('publications').links[0].kind, 'review')
    for (const [k, b] of all) assert.ok(!b.includes(token), k)
    await t.close()
  })

  test('only chosen folders and kinds, and only current versions', async () => {
    const t = await world()
    const a = await t.api.createFolder(t.s, 'A', null)
    const inA = await t.api.createFolder(t.s, 'Inner', a.id)
    // A name alone does not make it an image: the first bytes do.
    await t.put('pic.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]), inA.id)
    const n = await t.put('note.txt', 'v1', a.id)
    await t.api.upload(t.s, new Blob(['v2']), { replace: n })
    await t.put('outside.jpg', 'outside')
    const run = async (over: object) => {
      const r = await t.start(over)
      assert.equal(r.statusCode, 201, r.body)
      await t.work()
      const j = await t.read(r.json().id)
      assert.equal(j.state, 'done')
      return [...(await t.objects()).keys()].filter((k) => k.startsWith(j.target.folder) && !/manifests|README/.test(k)).map((k) => k.slice(j.target.folder.length)).sort()
    }
    assert.deepEqual(await run({ folderIds: [a.id] }), ['Files/A/Inner/pic.jpg', 'Files/A/note.txt', 'Versions/v1/Files/A/note.txt'])
    assert.deepEqual(await run({ folderIds: [a.id], versions: 'current', kinds: ['images'] }), ['Files/A/Inner/pic.jpg'])
    assert.equal((await t.start({ kinds: ['video'] })).json().code, 'nothing_to_copy')
    assert.equal((await t.db.query(`SELECT 1 FROM export_job WHERE state = 'running'`)).rowCount, 0)
    await t.close()
  })

  test('earlier versions the owner deleted are not copied', async () => {
    const t = await world()
    const doc = await t.put('notes.txt', 'one')
    await t.api.upload(t.s, new Blob(['two']), { replace: doc })
    await t.api.removeVersions(t.s, doc.id, 1)
    const r = await t.start()
    assert.equal(r.statusCode, 201, r.body)
    assert.equal(r.json().versions, 1)
    await t.close()
  })

  test('wrong keys, a wrong bucket and a silent address are told apart before anything is saved', async () => {
    const t = await world()
    await t.put('a.txt', 'a')
    const code = async (over: object) => {
      const r = await t.start(over)
      assert.equal(r.statusCode, 422, r.body)
      return r.json().code
    }
    assert.equal(await code({ secretAccessKey: 'wrong' }), 'target_refused')
    assert.equal(await code({ bucket: 'no-such-bucket-here' }), 'target_bucket')
    assert.equal(await code({ endpoint: 'http://127.0.0.1:9' }), 'target_unreachable')
    assert.equal((await t.db.query('SELECT 1 FROM export_job')).rowCount, 0)
    // Someone who is not the owner learns nothing.
    assert.equal((await t.as('kofi').post(`/v1/scopes/${t.s}/exports`, { endpoint, bucket: t.bucket, ...KEYS })).statusCode, 404)
    assert.equal((await t.as('kofi').get(`/v1/scopes/${t.s}/exports`)).statusCode, 404)
    await t.close()
  })

  test('damaged, missing and deleted files are reported and the rest still arrives; failed ones can be tried again', async () => {
    const store = memoryStore()
    const t = await world(store)
    const bad = await t.put('bad.txt', 'right')
    const gone = await t.put('gone.txt', 'gone')
    const deleted = await t.put('deleted.txt', 'bye')
    await t.put('good.txt', 'good')
    const waiting = await t.put('waiting.txt', 'waiting')
    const unsafe = await t.put('unsafe.txt', 'unsafe')
    const mark = (file: string, safety: string) =>
      t.db.query(`UPDATE content SET safety = $2 WHERE id IN (SELECT content_id FROM file_version WHERE file_id = $1)`, [file, safety])
    await mark(waiting.id, 'pending')
    await mark(unsafe.id, 'blocked')
    const locator = async (id: string) =>
      (await t.db.query<{ locator: string }>(`SELECT p.locator FROM placement p JOIN file_version v ON v.content_id = p.content_id WHERE v.file_id = $1`, [id])).rows[0]!.locator
    await store.put(await locator(bad.id), Buffer.from('wrong'))
    await store.remove(await locator(gone.id))
    const id = (await t.start()).json().id
    await t.api.trash(t.s, deleted)
    await t.api.purge(t.s, (await t.api.list(t.s, { view: 'trash' }))[0]!)
    await t.work()
    const j = await t.read(id)
    assert.deepEqual([j.state, j.copied, j.failed, j.skipped], ['done', 1, 3, 2])
    assert.deepEqual(j.problems, [
      { path: 'Files/bad.txt', state: 'failed', reason: 'damaged' },
      { path: 'Files/deleted.txt', state: 'skipped', reason: 'deleted' },
      { path: 'Files/gone.txt', state: 'failed', reason: 'unreadable' },
      { path: 'Files/unsafe.txt', state: 'skipped', reason: 'file_blocked' },
      { path: 'Files/waiting.txt', state: 'failed', reason: 'being_checked' },
    ])
    await mark(waiting.id, 'clean')
    // Repaired from a copy: only the failed ones go again, with new keys.
    await store.put(await locator(bad.id), Buffer.from('right'))
    await store.put(await locator(gone.id), Buffer.from('gone'))
    const again = await t.ama.post(`/v1/scopes/${t.s}/exports/${id}/resume`, KEYS)
    assert.equal(again.statusCode, 200, again.body)
    await t.work()
    const k = await t.read(id)
    assert.deepEqual([k.state, k.copied, k.failed, k.skipped], ['done', 4, 0, 2])
    assert.equal((await t.ama.post(`/v1/scopes/${t.s}/exports/${id}/resume`, KEYS)).json().code, 'nothing_to_resume')
    await t.close()
  })

  test('storage that changes what it is given never counts as copied', async () => {
    // Passes everything on, and spoils what is read back.
    const real = new URL(endpoint!)
    const proxy = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c)).on('end', async () => {
        const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !['connection', 'content-length', 'transfer-encoding', 'expect'].includes(k))) as Record<string, string>
        const { request } = await import('node:http')
        const out = request({ host: real.hostname, port: real.port, path: req.url, method: req.method, headers: { ...headers, 'content-length': String(Buffer.concat(chunks).length) } }, (r) => {
          const got: Buffer[] = []
          r.on('data', (c) => got.push(c)).on('end', () => {
            const body = Buffer.concat(got)
            if (req.method === 'GET' && req.url!.includes('spoil.txt')) body[0]! ^= 1
            res.writeHead(r.statusCode!, r.headers).end(body)
          })
        })
        out.end(Buffer.concat(chunks))
      })
    })
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r))
    const t = await world()
    await t.put('spoil.txt', 'hello')
    await t.put('fine.txt', 'fine')
    const r = await t.start({ endpoint: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}` })
    assert.equal(r.statusCode, 201, r.body)
    await t.work()
    const j = await t.read(r.json().id)
    assert.deepEqual([j.copied, j.failed, j.problems[0].reason], [1, 1, 'mismatch'])
    const sums = [...(await t.objects())].find(([k]) => k.endsWith('checksums.sha256'))![1].toString()
    assert.ok(!sums.includes('spoil.txt'))
    await t.close()
    proxy.closeAllConnections()
    proxy.close()
  })

  test('stopping deletes the keys at once and ends work under way', async () => {
    let t: Awaited<ReturnType<typeof world>>
    const real = memoryStore()
    let cancel = async () => {}
    t = await world({ ...real, read: async (k, r) => (await cancel(), real.read(k, r)) })
    for (let i = 0; i < 8; i++) await t.put(`${i}.txt`, `file ${i}`)
    const id = (await t.start()).json().id
    cancel = async () => {
      cancel = async () => {}
      const r = await t.ama.post(`/v1/scopes/${t.s}/exports/${id}/cancel`, undefined, {})
      assert.equal(r.json().state, 'cancelled')
    }
    await t.work({ sliceMs: 1 })
    const j = await t.job()
    assert.deepEqual([j.state, j.keys], ['cancelled', null])
    await t.work()
    assert.equal((await t.read(id)).state, 'cancelled')
    await t.close()
  })

  test('a job pauses and asks for keys when they stop working, are too old, or were sealed by an earlier start', async () => {
    const t = await world()
    await t.put('a.txt', 'a')
    const id = (await t.start()).json().id
    // Another key: this start cannot open them, and gives the other a few minutes.
    const other = makeSealer('')
    await t.work({ sealer: other })
    assert.equal((await t.job()).state, 'running')
    await t.db.query(`UPDATE export_job SET next_attempt_at = now() - interval '6 minutes'`)
    await t.work({ sealer: other })
    let j = await t.job()
    assert.deepEqual([j.state, j.reason, j.keys], ['paused', 'keys_gone', null])
    await t.ama.post(`/v1/scopes/${t.s}/exports/${id}/resume`, KEYS)
    await t.db.query(`UPDATE export_job SET keys_at = now() - interval '8 days'`)
    await t.work()
    assert.equal((await t.job()).reason, 'keys_gone')
    await t.ama.post(`/v1/scopes/${t.s}/exports/${id}/resume`, KEYS)
    // The bucket goes away meanwhile.
    await t.db.query(`UPDATE export_job SET target = jsonb_set(target, '{bucket}', '"no-longer-there"')`)
    await t.work()
    j = await t.job()
    assert.deepEqual([j.state, j.reason, j.keys], ['paused', 'bucket', null])
    await t.db.query(`UPDATE export_job SET target = jsonb_set(target, '{bucket}', to_jsonb($1::text))`, [t.bucket])
    await t.ama.post(`/v1/scopes/${t.s}/exports/${id}/resume`, KEYS)
    // It stops answering: wait and try again, and only then ask.
    await t.db.query(`UPDATE export_job SET target = jsonb_set(target, '{endpoint}', '"http://127.0.0.1:9"')`)
    await t.work()
    j = await t.job()
    assert.deepEqual([j.state, j.attempts, !!j.keys], ['running', 1, true])
    await t.db.query(`UPDATE export_job SET next_attempt_at = now(), attempts = 9`)
    await t.work()
    assert.deepEqual([(await t.job()).state, (await t.job()).reason], ['paused', 'unreachable'])
    await t.close()
  })

  test('it stops when the person no longer owns the workspace', async () => {
    const t = await world()
    await t.put('a.txt', 'a')
    await t.start()
    await t.db.query(`UPDATE scope_binding SET role = 'editor' WHERE scope_id = $1`, [t.s])
    await t.work()
    const j = await t.job()
    assert.deepEqual([j.state, j.reason, j.keys], ['cancelled', 'no_access', null])
    await t.close()
  })

  test('the owner of a suspended workspace can still leave with everything', async () => {
    const t = await world()
    await t.put('mine.txt', 'mine')
    await t.db.query(`UPDATE storage_scope SET state = 'suspended' WHERE id = $1`, [t.s])
    const r = await t.start()
    assert.equal(r.statusCode, 201, r.body)
    await t.work()
    assert.equal((await t.read(r.json().id)).state, 'done')
    await t.close()
  })

  test('our own storage failing never pauses the job or blames the customer', async () => {
    const real = memoryStore()
    let down = false
    const t = await world({ ...real, size: async (k) => (down ? Promise.reject(new Error('down')) : real.size(k)) })
    await t.put('a.txt', 'a')
    const id = (await t.start()).json().id
    down = true
    await t.db.query(`UPDATE export_job SET attempts = 50`)
    await t.work()
    assert.equal((await t.job()).state, 'running')
    assert.equal(t.errors.length, 1)
    down = false
    await t.db.query(`UPDATE export_job SET next_attempt_at = now()`)
    await t.work()
    assert.equal((await t.read(id)).state, 'done')
    await t.close()
  })

  test('a job cut off half way goes on from where it was', async () => {
    const t = await world()
    for (let i = 0; i < 40; i++) await t.put(`${i}.txt`, `file ${i}`)
    const id = (await t.start()).json().id
    // Taken by a copy of the API that then stopped, with some files done.
    await t.db.query(`UPDATE export_item SET state = 'copied' WHERE ref IN (SELECT ref FROM export_item ORDER BY ref LIMIT 10)`)
    await t.db.query(`UPDATE export_job SET lease_token = gen_random_uuid(), lease_until = now() + interval '1 minute'`)
    await t.work()
    assert.equal((await t.read(id)).copied, 10, 'held by the other copy')
    await t.db.query(`UPDATE export_job SET lease_until = now() - interval '1 second'`)
    await t.work({ sliceMs: 1 })
    assert.equal((await t.read(id)).copied, 40)
    assert.equal([...(await t.objects()).keys()].filter((k) => /Files/.test(k)).length, 30, 'only the rest was sent')
    await t.close()
  })
})
