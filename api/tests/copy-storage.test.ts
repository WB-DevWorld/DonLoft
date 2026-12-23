// Moving files saved on the server's disk into the bucket (src/copy-storage.ts, docs/ops/storage.md).
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3'
import sharp from 'sharp'
import { copyToCurrent } from '../src/copy-storage.ts'
import { processMediaJobs, removeOrphanRenditions } from '../src/renditions.ts'
import { removeRetired } from '../src/routes/lifecycle.ts'
import { s3Store } from '../src/s3.ts'
import { diskStore, memoryStore, type BlobStore } from '../src/storage.ts'
import { setup } from './helpers.ts'

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const NOTHING_LEFT = { files: 0, sizes: 0, openUploads: 0 }

let cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const f of cleanup.reverse()) await f()
  cleanup = []
})

/** An API that has always saved to disk, and the same store list after a bucket was set up. */
async function onDisk(bucket: BlobStore = memoryStore('bucket')) {
  const dir = await mkdtemp(join(tmpdir(), 'donloft-copy-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  const disk = diskStore(dir)
  // The API reads through one list; `current` changes when the switch is made.
  let current: BlobStore = disk
  const live = new Proxy({} as BlobStore, {
    get: (_, k) => Reflect.get(current, k),
    has: (_, k) => Reflect.has(current, k),
    ownKeys: () => Reflect.ownKeys(current),
    getOwnPropertyDescriptor: (_, k) => ({ ...Reflect.getOwnPropertyDescriptor(current, k), configurable: true }),
  })
  const t = await setup<BlobStore>({}, live)
  cleanup.push(t.close)
  const after: BlobStore = { ...bucket, older: [disk] }
  const ama = t.as('ama')
  const s = await ama.scope()
  const start = async (name: string, body: Buffer) => {
    const u = (await ama.post(`/v1/scopes/${s}/uploads`, { name, parentId: null, bytes: body.length })).json() as {
      id: string
      fileId: string
      partSize: number
      partCount: number
    }
    const parts: { index: number; bytes: number; sha256: string }[] = []
    for (let index = 1; index <= u.partCount; index++) {
      const part = body.subarray((index - 1) * u.partSize, index * u.partSize)
      const r = await t.app.inject({
        method: 'PUT',
        url: `/v1/scopes/${s}/uploads/${u.id}/parts/${index}`,
        headers: { 'x-dev-person': 'ama', 'x-part-sha256': sha(part), 'content-type': 'application/octet-stream' },
        payload: part,
      })
      assert.equal(r.statusCode, 200)
      parts.push({ index, bytes: part.length, sha256: sha(part) })
    }
    return async () => {
      const r = await ama.post(`/v1/scopes/${s}/uploads/${u.id}/complete`, { parts })
      assert.equal(r.statusCode, 202, r.body)
      const { versionId } = r.json() as { versionId: string }
      return { id: u.fileId, url: `/v1/scopes/${s}/items/${u.fileId}/versions/${versionId}` }
    }
  }
  return {
    ...t,
    dir,
    disk,
    bucket,
    after,
    ama,
    s,
    start,
    save: async (name: string, body: Buffer) => (await start(name, body))(),
    turnOn: () => (current = after),
    placements: async () =>
      (
        await t.db.query<{ account_id: string; status: string; preferred: boolean; locator: string }>(
          `SELECT account_id, status, preferred, locator FROM placement ORDER BY account_id, locator`,
        )
      ).rows,
    /** Trash the file, then delete it for good. */
    async destroy(id: string) {
      const act = async (method: 'POST' | 'DELETE', path: string) => {
        const e = await t.db.query<{ revision: number }>('SELECT revision FROM entry WHERE id = $1', [id])
        const r = await t.app.inject({
          method,
          url: `/v1/scopes/${s}/items/${id}${path}`,
          headers: { 'x-dev-person': 'ama', 'idempotency-key': randomUUID(), 'if-match': `"${e.rows[0]!.revision}"` },
        })
        assert.ok(r.statusCode < 300, r.body)
      }
      await act('POST', '/trash')
      await act('DELETE', '')
    },
  }
}
const photo = () => sharp(randomBytes(500 * 300 * 3), { raw: { width: 500, height: 300, channels: 3 } }).jpeg().toBuffer()

describe('copying files to the bucket', () => {
  test('files, empty files and photo sizes move, stay readable without the disk, and repeating does nothing', async () => {
    const t = await onDisk()
    const image = await photo()
    const saved = [
      [await t.save('a.txt', Buffer.from('hello')), Buffer.from('hello')],
      [await t.save('empty.txt', Buffer.alloc(0)), Buffer.alloc(0)],
      [await t.save('p.jpg', image), image],
    ] as const
    await processMediaJobs(t.db, t.disk)
    t.turnOn()
    // Two at a time, so paging is covered.
    const r = await copyToCurrent(t.db, t.after, { page: 2 })
    assert.deepEqual([r.files, r.sizes, r.problems, r.left], [3, 2, [], NOTHING_LEFT])

    const again = await copyToCurrent(t.db, t.after)
    assert.deepEqual([again.files, again.sizes, again.left], [0, 0, NOTHING_LEFT])

    await rm(t.dir, { recursive: true, force: true })
    for (const [f, body] of saved) {
      const got = await t.ama.get(`${f.url}/content`)
      assert.equal(got.statusCode, 200)
      assert.deepEqual(got.rawPayload, body)
    }
    const size = await t.ama.get(`${saved[2][0].url}/renditions/w360`)
    assert.equal(size.statusCode, 200)
    assert.equal((await sharp(size.rawPayload).metadata()).width, 360)
  })

  test('deleting a copied file for good removes it and its sizes from the bucket and the disk', async () => {
    const t = await onDisk()
    const f = await t.save('p.jpg', await photo())
    await processMediaJobs(t.db, t.disk)
    t.turnOn()
    await copyToCurrent(t.db, t.after)
    const files = async () =>
      (await readdir(t.dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).length
    assert.equal(await files(), 3, 'the old copies are kept')
    await t.destroy(f.id)
    await removeOrphanRenditions(t.db, t.after)
    assert.equal(await files(), 0)
    assert.deepEqual((t.bucket as ReturnType<typeof memoryStore>).keys(), [])
    assert.deepEqual(await t.placements(), [])
  })

  test('a file damaged or missing on disk is reported, keeps its record, and does not stop the others', async () => {
    const t = await onDisk()
    await t.save('bad.txt', Buffer.from('hello'))
    await t.save('gone.txt', Buffer.from('gone!'))
    const [bad, gone] = await t.placements()
    await t.save('good.txt', Buffer.from('fine'))
    await writeFile(join(t.dir, bad!.locator), 'jello')
    await rm(join(t.dir, gone!.locator))
    t.turnOn()
    const r = await copyToCurrent(t.db, t.after)
    assert.equal(r.files, 1)
    assert.equal(r.stopped, false)
    assert.deepEqual(r.left, { files: 2, sizes: 0, openUploads: 0 })
    assert.deepEqual(
      [...r.problems].sort(),
      [`${bad!.locator}: damaged in the old storage: its SHA-256 differs`, `${gone!.locator}: missing from the old storage`].sort(),
    )
    const left = await t.placements()
    assert.deepEqual(
      left.filter((p) => [bad!.locator, gone!.locator].includes(p.locator)),
      [bad, gone],
      'reads stay where they were and no copy is recorded',
    )
    assert.equal((t.bucket as ReturnType<typeof memoryStore>).keys().length, 1, 'the bad copy is removed')
  })

  test('a copy the bucket stored wrongly is never read from; the next run repairs it', async () => {
    const real = memoryStore('bucket')
    let corrupt = true
    const t = await onDisk({ ...real, put: (key, body) => real.put(key, corrupt ? Buffer.from('xxxxx') : body) })
    const f = await t.save('a.txt', Buffer.from('hello'))
    t.turnOn()
    const r = await copyToCurrent(t.db, t.after)
    assert.match(r.problems[0]!, /the copy does not match/)
    assert.equal((await t.ama.get(`${f.url}/content`)).body, 'hello')
    corrupt = false
    assert.deepEqual((await copyToCurrent(t.db, t.after)).left, NOTHING_LEFT)
    assert.equal((await t.ama.get(`${f.url}/content`)).body, 'hello')
  })

  test('an unreachable bucket stops the run early and a later run finishes the work', async () => {
    const real = memoryStore('bucket')
    let puts = 0
    let down = true
    const t = await onDisk({
      ...real,
      async put(key, body) {
        puts++
        if (down) throw new Error('unreachable')
        await real.put(key, body)
      },
    })
    for (let i = 0; i < 5; i++) await t.save(`${i}.txt`, Buffer.from(`file ${i}`))
    t.turnOn()
    const r = await copyToCurrent(t.db, t.after)
    assert.equal(r.stopped, true)
    assert.equal(puts, 3)
    assert.equal(r.left.files, 5)
    down = false
    const next = await copyToCurrent(t.db, t.after)
    assert.deepEqual([next.files, next.left], [5, NOTHING_LEFT])
  })

  test('a file deleted for good while it is being copied leaves nothing behind', async () => {
    const real = memoryStore('bucket')
    let during = async () => {}
    const t = await onDisk({
      ...real,
      async put(key, body) {
        await during()
        await real.put(key, body)
      },
    })
    const f = await t.save('a.txt', Buffer.from('hello'))
    const image = await t.save('p.jpg', await photo())
    await processMediaJobs(t.db, t.disk)
    t.turnOn()
    during = async () => {
      during = async () => {}
      await t.destroy(f.id)
      await t.destroy(image.id)
      await removeRetired(t.db, t.after)
      await removeOrphanRenditions(t.db, t.after)
    }
    const r = await copyToCurrent(t.db, t.after)
    assert.deepEqual([r.files, r.sizes, r.left], [0, 0, NOTHING_LEFT])
    assert.deepEqual(real.keys(), [])
    assert.deepEqual(await t.placements(), [])
  })

  test('an upload begun before the switch is counted, and its file moves on the next run', async () => {
    const t = await onDisk()
    const finish = await t.start('late.txt', Buffer.from('late'))
    t.turnOn()
    assert.deepEqual((await copyToCurrent(t.db, t.after)).left, { files: 0, sizes: 0, openUploads: 1 })
    const f = await finish()
    const r = await copyToCurrent(t.db, t.after)
    assert.deepEqual([r.files, r.left], [1, NOTHING_LEFT])
    assert.equal((await t.ama.get(`${f.url}/content`)).body, 'late')
  })

  test('two runs at once both end with every file in the bucket', async () => {
    const t = await onDisk()
    const files = []
    for (let i = 0; i < 6; i++) files.push(await t.save(`${i}.txt`, Buffer.from(`file ${i}`)))
    t.turnOn()
    const [a, b] = await Promise.all([copyToCurrent(t.db, t.after), copyToCurrent(t.another(), t.after)])
    assert.equal(a.files + b.files, 6)
    assert.deepEqual([...a.problems, ...b.problems], [])
    for (const [i, f] of files.entries()) assert.equal((await t.ama.get(`${f.url}/content`)).body, `file ${i}`)
  })

  const endpoint = process.env.TEST_S3_ENDPOINT
  const skip = !(endpoint && process.env.TEST_DATABASE_URL) && 'set TEST_S3_ENDPOINT and TEST_DATABASE_URL'
  test('the command moves files into a real S3 bucket', { skip }, async () => {
    const bucket = `donloft-copy-${randomUUID().slice(0, 8)}`
    const credentials = { accessKeyId: 'test', secretAccessKey: 'testsecret' }
    await new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials }).send(
      new CreateBucketCommand({ Bucket: bucket }),
    )
    const t = await onDisk(
      s3Store({ account: 's3-primary', bucket, region: 'us-east-1', endpoint, forcePathStyle: true, prefix: 'staging', ...credentials }),
    )
    // Larger than one 16 MiB part, and an empty file.
    const big = randomBytes(17 * 1024 * 1024)
    const saved = [
      [await t.save('big.bin', big), big],
      [await t.save('empty.txt', Buffer.alloc(0)), Buffer.alloc(0)],
    ] as const
    const run = () =>
      new Promise<{ code: number; out: string }>((done) =>
        execFile(
          process.execPath,
          ['--import', 'tsx', new URL('../src/storage-cli.ts', import.meta.url).pathname, 'copy'],
          {
            env: {
              ...process.env,
              DATABASE_URL: t.url,
              DONLOFT_STORAGE_DIR: t.dir,
              DONLOFT_S3_BUCKET: bucket,
              DONLOFT_S3_ENDPOINT: endpoint,
              DONLOFT_S3_REGION: 'us-east-1',
              DONLOFT_S3_ACCESS_KEY_ID: 'test',
              DONLOFT_S3_SECRET_ACCESS_KEY: 'testsecret',
              DONLOFT_S3_PREFIX: 'staging',
              DONLOFT_S3_PATH_STYLE: '1',
            },
          },
          (e, stdout, stderr) => done({ code: e ? 1 : 0, out: stdout + stderr }),
        ),
      )
    const finish = await t.start('late.txt', Buffer.from('late'))
    const first = await run()
    assert.equal(first.code, 1, first.out)
    assert.match(first.out, /Copied and checked 2 files .*\n.*1 unfinished uploads\. Run this again\./)
    await finish()
    const second = await run()
    assert.equal(second.code, 0, second.out)
    assert.match(second.out, /Copied and checked 1 files .*\nEvery file is in the bucket\./)
    t.turnOn()
    await rm(t.dir, { recursive: true, force: true })
    for (const [f, body] of saved) assert.deepEqual((await t.ama.get(`${f.url}/content`)).rawPayload, body)
  })
})
