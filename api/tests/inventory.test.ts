// The report that compares storage with DonLoft's records (src/inventory.ts). It must never delete.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { CreateBucketCommand, PutBucketVersioningCommand, S3Client } from '@aws-sdk/client-s3'
import sharp from 'sharp'
import { recordInventory, SETTLED_MS, takeInventory } from '../src/inventory.ts'
import { processMediaJobs } from '../src/renditions.ts'
import { s3Store } from '../src/s3.ts'
import { diskStore, memoryStore, type BlobStore } from '../src/storage.ts'
import { setup } from './helpers.ts'

let cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const f of cleanup.reverse()) await f()
  cleanup = []
})

async function withFiles(store: BlobStore) {
  const t = await setup<BlobStore>({}, store)
  cleanup.push(t.close)
  const ama = t.as('ama')
  const s = await ama.scope()
  const start = async (name: string, body: Buffer) => {
    const u = (await ama.post(`/v1/scopes/${s}/uploads`, { name, parentId: null, bytes: body.length })).json() as { id: string; fileId: string }
    const sha256 = createHash('sha256').update(body).digest('hex')
    const r = await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${s}/uploads/${u.id}/parts/1`,
      headers: { 'x-dev-person': 'ama', 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' },
      payload: body,
    })
    assert.equal(r.statusCode, 200)
    return { u, finish: () => ama.post(`/v1/scopes/${s}/uploads/${u.id}/complete`, { parts: [{ index: 1, bytes: body.length, sha256 }] }) }
  }
  const save = async (name: string, body: Buffer) => assert.equal((await (await start(name, body)).finish()).statusCode, 202)
  const locators = async () =>
    (await t.db.query<{ locator: string }>(`SELECT locator FROM placement UNION ALL SELECT locator FROM rendition`)).rows.map((x) => x.locator)
  return { ...t, scope: s, start, save, locators }
}
const later = () => Date.now() + SETTLED_MS + 1000
const NONE = { leftovers: 0, leftoverBytes: 0, recent: 0, hidden: 0, hiddenBytes: 0, unfinished: 0, missing: 0, wrongSize: 0 }

describe('storage report', () => {
  test('files, versions, photo sizes and open uploads are accounted for; everything else is named', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'donloft-inventory-'))
    cleanup.push(() => rm(dir, { recursive: true, force: true }))
    const disk = diskStore(dir)
    const t = await withFiles(disk)
    await t.save('a.txt', Buffer.from('hello'))
    await t.save('p.png', await sharp({ create: { width: 800, height: 600, channels: 3, background: 'red' } }).png().toBuffer())
    await processMediaJobs(t.db, disk)
    const open = await t.start('open.txt', Buffer.from('open'))
    const stored = (await t.locators()).length
    assert.ok(stored > 3, 'the photo has sizes')

    let [r] = await takeInventory(t.db, disk, undefined, later())
    const { account, objects, bytes: _, ...counts } = r!
    assert.deepEqual({ account, objects, counts }, { account: 'local-disk', objects: stored + 1, counts: NONE })

    const put = async (key: string, body: string, age = 0) => {
      await mkdir(dirname(join(dir, key)), { recursive: true })
      await writeFile(join(dir, key), body)
      if (age) await utimes(join(dir, key), new Date(Date.now() - age), new Date(Date.now() - age))
    }
    const old = SETTLED_MS + 60_000
    const lost = [`content/${t.scope}/${randomUUID()}`, `staging/${t.scope}/${randomUUID()}/1-x`, `renditions/${t.scope}/${randomUUID()}.webp`]
    for (const k of lost) await put(k, 'lost', old)
    await put(`content/${t.scope}/.tmp-${randomUUID()}`, 'half', old)
    await put(`content/${t.scope}/${randomUUID()}`, 'new')
    // One file's bytes disappear and another's are cut short.
    const [gone, cut] = await t.locators()
    await rm(join(dir, gone!))
    await put(cut!, 'x')

    const seen: string[] = []
    ;[r] = await takeInventory(t.db, disk, (what, key) => seen.push(`${what} ${key}`))
    assert.deepEqual({ ...r, account: 0, objects: 0, bytes: 0 }, {
      ...NONE, account: 0, objects: 0, bytes: 0, leftovers: 3, leftoverBytes: 12, recent: 1, unfinished: 1, missing: 1, wrongSize: 1,
    })
    for (const k of lost) assert.ok(seen.includes(`leftover ${k}`))
    assert.ok(seen.includes(`missing ${gone}`) && seen.includes(`wrong-size ${cut}`))
    for (const k of lost) assert.equal(await disk.size(k), 4, 'nothing was deleted')

    // Once its upload has ended, a staged part is a leftover too.
    await t.db.query(`UPDATE upload SET stage = 'expired' WHERE id = $1`, [open.u.id])
    ;[r] = await takeInventory(t.db, disk, undefined, later())
    assert.equal(r!.leftovers, 5)

    // The daily run keeps its counts, one row for each store.
    await recordInventory(t.db, disk)
    await recordInventory(t.db, disk)
    const kept = await t.db.query<{ counts: { leftovers: number } }>(`SELECT counts FROM storage_report`)
    assert.deepEqual(kept.rows.map((x) => x.counts.leftovers), [3])

    if (!t.url) return
    await t.db.query(`INSERT INTO storage_damage (scope_id, placement_id, found) SELECT scope_id, id, 'contents' FROM placement LIMIT 1`)
    const cli = await new Promise<{ code: unknown; out: string }>((done) =>
      execFile(process.execPath, ['--import', 'tsx', 'src/storage-cli.ts', 'report', '--list'],
        { env: { ...process.env, DONLOFT_S3_BUCKET: '', DATABASE_URL: t.url, DONLOFT_STORAGE_DIR: dir } },
        (e, out, err) => done({ code: e?.code ?? 0, out: out + err })),
    )
    assert.equal(cli.code, 1, cli.out)
    assert.match(cli.out, /without a record: 3 \(12 bytes\), and 2 too new to say/)
    assert.match(cli.out, /missing: 1, or has another size: 1\nCopies that did not read back as what was saved: 1\n  contents local-disk \S+, the only copy\nNothing was changed or deleted/)
  })

  test('sizes left in the old store after a move belong to their record there', async () => {
    const old = memoryStore('old')
    const t = await withFiles(old)
    await t.save('a.txt', Buffer.from('hello'))
    await t.save('p.png', await sharp({ create: { width: 300, height: 200, channels: 3, background: 'red' } }).png().toBuffer())
    await processMediaJobs(t.db, old)
    const now: BlobStore = { ...memoryStore('new'), older: [old] }
    const { copyToCurrent } = await import('../src/copy-storage.ts')
    assert.deepEqual((await copyToCurrent(t.db, now)).problems, [])
    for (const r of await takeInventory(t.db, now, undefined, later())) assert.deepEqual({ ...r, ...NONE }, r)
  })

  test('a storage that cannot be listed is an error, never an empty report', async () => {
    const store = memoryStore()
    const t = await withFiles(store)
    // eslint-disable-next-line require-yield
    const broken: BlobStore = { ...store, async *list() { throw new Error('storage down') } }
    await assert.rejects(recordInventory(t.db, broken), /storage down/)
    assert.equal((await t.db.query(`SELECT 1 FROM storage_report`)).rowCount, 0)
  })

  test('a versioned bucket: earlier copies, deletion markers and unfinished uploads', { skip: !process.env.TEST_S3_ENDPOINT }, async () => {
    const endpoint = process.env.TEST_S3_ENDPOINT!
    const credentials = { accessKeyId: 'test', secretAccessKey: 'testsecret' }
    const Bucket = `inventory-${randomUUID().slice(0, 8)}`
    const client = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials })
    await client.send(new CreateBucketCommand({ Bucket }))
    await client.send(new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: 'Enabled' } }))
    const store = s3Store({ account: 'b', bucket: Bucket, region: 'us-east-1', endpoint, ...credentials, forcePathStyle: true, prefix: 'staging' })
    const t = await withFiles(store)
    await t.save('a.txt', Buffer.from('hello'))
    const key = `content/${t.scope}/${randomUUID()}`
    await store.put(key, Buffer.from('one'))
    await store.put(key, Buffer.from('three'))
    await store.multipart!.begin(`content/${t.scope}/${randomUUID()}`)
    const [r] = await takeInventory(t.db, store, undefined, later())
    assert.deepEqual(r, { ...NONE, account: 'b', objects: 2, bytes: 10, leftovers: 1, leftoverBytes: 5, hidden: 1, hiddenBytes: 3, unfinished: 1 })
  })

  test('files deleted by mistake come back with one command', { skip: !process.env.TEST_S3_ENDPOINT || !process.env.TEST_DATABASE_URL }, async () => {
    const endpoint = process.env.TEST_S3_ENDPOINT!
    const credentials = { accessKeyId: 'test', secretAccessKey: 'testsecret' }
    const Bucket = `back-${randomUUID().slice(0, 8)}`
    const client = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials })
    await client.send(new CreateBucketCommand({ Bucket }))
    await client.send(new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: 'Enabled' } }))
    const store = s3Store({ account: 's3-primary', bucket: Bucket, region: 'us-east-1', endpoint, ...credentials, forcePathStyle: true, keepDeleted: true })
    const t = await withFiles(store)
    await t.save('a.txt', Buffer.from('hello'))
    await t.save('b.txt', Buffer.from('other'))
    const files = await t.locators()
    for (const f of files) await store.remove(f)
    const unknown = `content/${t.scope}/${randomUUID()}`
    await store.put(unknown, Buffer.from('deleted by its owner'))
    await store.remove(unknown)
    const run = () =>
      new Promise<{ code: unknown; out: string }>((done) =>
        execFile(process.execPath, ['--import', 'tsx', 'src/storage-cli.ts', 'bring-back'],
          { env: { ...process.env, DATABASE_URL: t.url, DONLOFT_S3_BUCKET: Bucket, DONLOFT_S3_ENDPOINT: endpoint, DONLOFT_S3_REGION: 'us-east-1', DONLOFT_S3_PATH_STYLE: '1',
            DONLOFT_S3_ACCESS_KEY_ID: 'test', DONLOFT_S3_SECRET_ACCESS_KEY: 'testsecret', DONLOFT_S3_KEEP_DELETED: '1' } },
          (e, out, err) => done({ code: e?.code ?? 0, out: out + err })))
    assert.deepEqual(await run(), { code: 0, out: 'Brought back: 2. Run "report" now: it compares every size.\n' })
    for (const f of files) assert.equal(await store.size(f), 5)
    assert.equal(await store.size(unknown), null, 'what people deleted stays deleted')
    // An object the provider no longer has either is named, and the command says it failed.
    await store.destroy!(files[0]!)
    const second = await run()
    assert.equal(second.code, 1)
    assert.match(second.out, new RegExp(`No earlier copy: s3-primary ${files[0]}\\nBrought back: 0`))
  })
})
