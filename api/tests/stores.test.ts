// Several stores at once: rules, moves, second copies and health (docs/ops/storage.md).
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { afterEach, describe, test } from 'node:test'
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3'
import sharp from 'sharp'
import { copyToCurrent } from '../src/copy-storage.ts'
import { takeInventory } from '../src/inventory.ts'
import { processMediaJobs, removeOrphanRenditions } from '../src/renditions.ts'
import { removeRetired } from '../src/routes/lifecycle.ts'
import { s3Store, storeFromEnv } from '../src/s3.ts'
import { memoryStore, readObject, type BlobStore } from '../src/storage.ts'
import { checkStores } from '../src/store-health.ts'
import { followRules, planMoves, retireOldCopies } from '../src/store-moves.ts'
import { setup } from './helpers.ts'

let cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const f of cleanup.reverse()) await f()
  cleanup = []
})
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

/** A store that can be switched off, as a provider that does not answer. */
function flaky(inner: BlobStore) {
  const state = { down: false }
  const guard =
    <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A) => {
      if (state.down) throw new Error('connect ECONNREFUSED')
      return f(...a)
    }
  const s: BlobStore = { ...inner, put: guard(inner.put), read: guard(inner.read), size: guard(inner.size), remove: guard(inner.remove) }
  return { s, state }
}

const NONE = {
  secondCopy: null, what: 'files', workspaceId: null, workspaceKind: null, planId: null,
  media: null, minBytes: null, state: null, publicOnly: false, minAgeDays: null,
}

async function several(given: { main?: BlobStore; b?: BlobStore; c?: BlobStore; older?: BlobStore[] } = {}) {
  const [mainKeys, bKeys, cKeys] = [memoryStore('main'), memoryStore('b'), memoryStore('c')]
  const store: BlobStore = {
    ...(given.main ?? mainKeys),
    more: [given.b ?? bKeys, given.c ?? cKeys],
    ...(given.older ? { older: given.older } : {}),
  }
  const t = await setup<BlobStore>({ operators: ['jane'] }, store)
  cleanup.push(t.close)
  const ama = t.as('ama')
  const s = await ama.scope()
  const send = async (method: 'PUT' | 'POST' | 'DELETE', url: string, payload?: object, headers = {}, person = 'ama') => {
    const r = await t.app.inject({
      method, url, ...(payload ? { payload } : {}),
      headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...headers },
    })
    assert.ok(r.statusCode < 300, `${method} ${url}: ${r.statusCode} ${r.body}`)
    return r
  }
  const upload = async (intent: object, body: Buffer) => {
    const u = (await send('POST', `/v1/scopes/${s}/uploads`, { ...intent, bytes: body.length })).json()
    const parts = []
    for (let index = 1; index <= u.partCount; index++) {
      const part = body.subarray((index - 1) * u.partSize, index * u.partSize)
      await send('PUT', `/v1/scopes/${s}/uploads/${u.id}/parts/${index}`, part, { 'x-part-sha256': sha(part), 'content-type': 'application/octet-stream' })
      parts.push({ index, bytes: part.length, sha256: sha(part) })
    }
    const { versionId } = (await send('POST', `/v1/scopes/${s}/uploads/${u.id}/complete`, { parts })).json()
    return { id: u.fileId as string, versionId: versionId as string, url: `/v1/scopes/${s}/items/${u.fileId}/versions/${versionId}` }
  }
  const revision = async (id: string) => (await t.db.query<{ revision: number }>('SELECT revision FROM entry WHERE id = $1', [id])).rows[0]!.revision
  const onItem = async (method: 'POST' | 'DELETE', id: string, path: string) =>
    send(method, `/v1/scopes/${s}/items/${id}${path}`, undefined, { 'if-match': `"${await revision(id)}"` })
  const rulesNow = async () => (await t.as('jane').get('/v1/operator/storage')).json()
  return {
    ...t, store, ama, s, send, rulesNow, main: mainKeys, b: bKeys, c: cKeys,
    save: (name: string, body: Buffer | string, parentId: string | null = null) => upload({ name, parentId }, Buffer.from(body)),
    update: async (id: string, body: string) => upload({ fileId: id, expectedRevision: await revision(id) }, Buffer.from(body)),
    trash: (id: string) => onItem('POST', id, '/trash'),
    purge: (id: string) => onItem('DELETE', id, ''),
    rules: async (...rules: object[]) =>
      (
        await send('PUT', '/v1/operator/storage/rules', {
          revision: (await rulesNow()).revision,
          rules: rules.map((r, i) => ({ ...NONE, id: randomUUID(), name: `Rule ${i + 1}`, ...r })),
        }, {}, 'jane')
      ).json(),
    moving: async (moving: boolean) =>
      (await send('PUT', '/v1/operator/storage/moving', { revision: (await rulesNow()).revision, moving }, {}, 'jane')).json(),
    text: async (f: { url: string }) => (await ama.get(`${f.url}/content`)).body,
    /** Where a version's contents are: account to "main" (read from), "second" or "left". */
    where: async (f: { versionId: string }) =>
      Object.fromEntries(
        (
          await t.db.query<{ account_id: string; what: string }>(
            `SELECT p.account_id, CASE WHEN p.preferred THEN 'main' WHEN p.retire_after IS NOT NULL THEN 'left' ELSE 'second' END AS what
             FROM placement p JOIN file_version v ON v.scope_id = p.scope_id AND v.content_id = p.content_id
             WHERE v.id = $1 AND p.status = 'verified'`,
            [f.versionId],
          )
        ).rows.map((x) => [x.account_id, x.what]),
      ),
    /** Pretend the time old copies are kept has passed. */
    later: () =>
      t.db.exec(`UPDATE placement SET retire_after = now() WHERE retire_after IS NOT NULL; UPDATE preview_old_copy SET retire_after = now()`),
    lookNow: () => t.db.exec(`UPDATE storage_setting SET next_look_at = now(); UPDATE storage_problem SET next_attempt_at = now()`),
  }
}

describe('rules for new files', () => {
  test('the first rule that fits decides, and a file that fits none goes to the main storage', async () => {
    const t = await several()
    await t.rules({ media: 'video', storage: 'b' }, { minBytes: 10, storage: 'c' }, { state: 'old', storage: 'b' })
    const [video, big, small] = [await t.save('v.mp4', 'a long enough video'), await t.save('b.txt', 'more than ten'), await t.save('s.txt', 'small')]
    assert.deepEqual([await t.where(video), await t.where(big), await t.where(small)], [{ b: 'main' }, { c: 'main' }, { main: 'main' }])
    assert.deepEqual([t.main.keys().length, t.b.keys().length, t.c.keys().length], [1, 1, 1], 'and nothing is left of the parts')
    for (const [f, body] of [[video, 'a long enough video'], [big, 'more than ten'], [small, 'small']] as const) assert.equal(await t.text(f), body)
    assert.equal((await t.rulesNow()).toDo.move.files, 0)
  })

  test('a rule can name one workspace, a kind of workspace or a plan', async () => {
    const t = await several()
    await t.rules({ workspaceId: t.s, storage: 'b' })
    assert.deepEqual(await t.where(await t.save('1.txt', 'one')), { b: 'main' })
    await t.rules({ workspaceKind: 'organization', storage: 'b' }, { workspaceKind: 'personal', storage: 'c' })
    assert.deepEqual(await t.where(await t.save('2.txt', 'two')), { c: 'main' })
    const plan = randomUUID()
    await t.send('PUT', `/v1/operator/plans/${plan}`, { name: 'Archive', storageBytes: 1e6, maxUploadBytes: null }, {}, 'jane')
    await t.rules({ planId: plan, storage: 'b' })
    const gone = await t.app.inject({ method: 'DELETE', url: `/v1/operator/plans/${plan}`, headers: { 'x-dev-person': 'jane' } })
    assert.deepEqual([gone.statusCode, gone.json().code], [409, 'plan_in_use'])
    assert.deepEqual(await t.where(await t.save('3.txt', 'three')), { main: 'main' })
    await t.send('PUT', `/v1/operator/workspaces/${t.s}/plan`, { planId: plan }, {}, 'jane')
    assert.deepEqual(await t.where(await t.save('4.txt', 'four')), { b: 'main' })
  })

  test('photo previews follow their own rules, and files sent to a file request follow the file rules', async () => {
    const t = await several()
    await t.rules({ what: 'previews', storage: 'c' }, { media: 'image', storage: 'b' })
    const photo = await sharp(randomBytes(500 * 300 * 3), { raw: { width: 500, height: 300, channels: 3 } }).jpeg().toBuffer()
    const f = await t.save('p.jpg', photo)
    await processMediaJobs(t.db, t.store)
    assert.deepEqual(await t.where(f), { b: 'main' })
    assert.equal(t.c.keys().filter((k) => k.startsWith('renditions/')).length, 2)
    assert.equal((await t.ama.get(`${f.url}/renditions/w360`)).statusCode, 200)

    const folderId = (await t.send('POST', `/v1/scopes/${t.s}/folders`, { name: 'Photos', parentId: null })).json().id
    const expiresAt = new Date(Date.now() + 86400_000).toISOString()
    const { token } = (await t.send('PUT', `/v1/scopes/${t.s}/requests/${randomUUID()}`, { title: 'Photos', folderId, expiresAt })).json()
    await t.send('POST', `/v1/links/drop/${token}/files`, photo, { 'x-file-name': 'sent.jpg', 'content-type': 'application/octet-stream' })
    assert.equal(t.b.keys().length, 2)
  })

  test('a rule whose storage is no longer set up is passed over', async () => {
    const t = await several()
    await t.rules({ storage: 'b' })
    await t.db.query(`UPDATE storage_rule SET account_id = 'gone'`)
    assert.deepEqual(await t.where(await t.save('a.txt', 'a')), { main: 'main' })
    assert.equal((await t.rulesNow()).rules[0].storage, 'gone')
  })
})

describe('moving stored files', () => {
  test('nothing moves until it is switched on; then IDs, links and contents stay and the old copy goes later', async () => {
    const t = await several()
    const f = await t.save('v.mp4', 'video')
    const other = await t.save('a.txt', 'text')
    const { token } = (await t.send('PUT', `/v1/scopes/${t.s}/items/${f.id}/review-link`, { mode: 'pinned', days: 7 })).json()
    const saved = await t.rules({ media: 'video', storage: 'b' })
    assert.deepEqual([saved.moving, saved.toDo.move], [false, { files: 1, bytes: 5 }])
    assert.equal((await followRules(t.db, t.store)).moved, 0)
    assert.deepEqual(await t.where(f), { main: 'main' })

    await t.moving(true)
    const before = t.main.keys()
    const r = await followRules(t.db, t.store)
    assert.deepEqual([r.moved, r.problems, r.finished], [1, 0, true])
    assert.deepEqual(await t.where(f), { b: 'main', main: 'left' })
    assert.deepEqual(await t.where(other), { main: 'main' })
    assert.ok(before.includes(t.b.keys()[0]!), 'the name in storage is the same')
    assert.equal(await t.text(f), 'video')
    assert.equal((await t.app.inject({ method: 'GET', url: `/v1/links/${token}/content` })).body, 'video')
    const now = await t.rulesNow()
    assert.deepEqual([now.toDo.move.files, now.leftBehind], [0, { files: 1, bytes: 5 }])

    await retireOldCopies(t.db, t.store)
    assert.deepEqual(await t.where(f), { b: 'main', main: 'left' }, 'not before its time')
    await t.later()
    await retireOldCopies(t.db, t.store)
    await removeRetired(t.db, t.store)
    assert.deepEqual(await t.where(f), { b: 'main' })
    assert.equal(t.main.keys().length, 1)
    assert.equal(await t.text(f), 'video')
    assert.ok((await takeInventory(t.db, t.store)).every((i) => i.missing === 0 && i.wrongSize === 0))
  })

  test('earlier versions, Trash with folders, public files and age each decide', async () => {
    const t = await several()
    const folder = (await t.send('POST', `/v1/scopes/${t.s}/folders`, { name: 'Old', parentId: null })).json().id
    const doc = await t.save('doc.txt', 'first')
    const doc2 = await t.update(doc.id, 'second')
    const inTrash = await t.save('binned.txt', 'binned', folder)
    const shown = await t.save('page.txt', 'public')
    await t.send('PUT', `/v1/scopes/${t.s}/items/${shown.id}/publication`, { versionId: shown.versionId })
    await t.trash(folder)
    await t.rules({ state: 'trash', storage: 'c' }, { state: 'old', storage: 'b' }, { publicOnly: true, storage: 'b' })
    await t.moving(true)
    assert.equal((await followRules(t.db, t.store)).moved, 3)
    assert.equal((await t.where(doc)).b, 'main')
    assert.equal((await t.where(doc2)).main, 'main')
    assert.equal((await t.where(inTrash)).c, 'main')
    assert.equal((await t.where(shown)).b, 'main')

    await t.rules({ minAgeDays: 30, storage: 'c' })
    assert.equal((await planMoves(t.db, t.store)).move.files, 3, 'back to the main storage, as nothing is old')
    await t.db.query(`UPDATE content SET verified_at = now() - interval '31 days'`)
    // Trash counts from when it was put there.
    assert.equal((await planMoves(t.db, t.store)).move.files, 4)
  })

  test('a file can move back while its old copy is still there', async () => {
    const t = await several()
    const f = await t.save('a.txt', 'hello')
    await t.rules({ storage: 'b' })
    await t.moving(true)
    await followRules(t.db, t.store)
    await t.rules()
    await t.moving(true)
    assert.equal((await followRules(t.db, t.store)).moved, 1)
    assert.deepEqual(await t.where(f), { main: 'main', b: 'left' })
    await t.later()
    await retireOldCopies(t.db, t.store)
    await removeRetired(t.db, t.store)
    assert.deepEqual([await t.where(f), t.b.keys(), await t.text(f)], [{ main: 'main' }, [], 'hello'])
  })

  test('previews move with their name, and their old copy goes later', async () => {
    const t = await several()
    const photo = await sharp(randomBytes(500 * 300 * 3), { raw: { width: 500, height: 300, channels: 3 } }).jpeg().toBuffer()
    const f = await t.save('p.jpg', photo)
    await processMediaJobs(t.db, t.store)
    await t.rules({ what: 'previews', storage: 'c' })
    await t.moving(true)
    assert.equal((await followRules(t.db, t.store)).previews, 2)
    assert.equal(t.main.keys().length, 3)
    await t.later()
    await retireOldCopies(t.db, t.store)
    assert.deepEqual([t.main.keys().length, t.c.keys().length], [1, 2])
    assert.equal((await t.ama.get(`${f.url}/renditions/w360`)).statusCode, 200)
    await t.trash(f.id)
    await t.purge(f.id)
    await removeOrphanRenditions(t.db, t.store)
    assert.deepEqual([t.main.keys(), t.c.keys()], [[], []])
  })

  test('a storage that does not answer stops the run, changes nothing for readers and is tried again later', async () => {
    const b = flaky(memoryStore('b'))
    const t = await several({ b: b.s })
    const files = []
    for (let i = 0; i < 5; i++) files.push(await t.save(`${i}.txt`, `file ${i}`))
    await t.rules({ storage: 'b' })
    await t.moving(true)
    b.state.down = true
    const r = await followRules(t.db, t.store, { atOnce: 1 })
    assert.deepEqual([r.moved, r.problems, r.finished], [0, 3, false])
    assert.deepEqual((await t.rulesNow()).problems, [{ reason: 'connect ECONNREFUSED', count: 3 }])
    for (const [i, f] of files.entries()) assert.equal(await t.text(f), `file ${i}`)
    b.state.down = false
    assert.equal((await followRules(t.db, t.store)).moved, 2, 'the three that failed wait')
    await t.lookNow()
    assert.equal((await followRules(t.db, t.store)).moved, 3)
    assert.deepEqual((await t.rulesNow()).problems, [])
  })

  test('a damaged file is reported, stays where it is, and is not read over and over', async () => {
    const t = await several()
    const bad = await t.save('bad.txt', 'hello')
    await t.main.put(t.main.keys()[0]!, Buffer.from('jello'))
    const good = await t.save('good.txt', 'fine')
    await t.rules({ storage: 'b' })
    await t.moving(true)
    const r = await followRules(t.db, t.store)
    assert.deepEqual([r.moved, r.problems], [1, 1])
    assert.deepEqual([await t.where(bad), (await t.where(good)).b], [{ main: 'main' }, 'main'])
    assert.equal(t.b.keys().length, 1)
    assert.match((await t.rulesNow()).problems[0].reason, /damaged/)
    await t.db.exec(`UPDATE storage_setting SET next_look_at = now()`)
    assert.equal((await followRules(t.db, t.store)).problems, 0)
  })

  test('a file deleted for good while it moves leaves nothing behind', async () => {
    const inner = memoryStore('b')
    let during = async () => {}
    const t = await several({ b: { ...inner, put: async (k, body) => { await during(); await inner.put(k, body) } } })
    const f = await t.save('a.txt', 'hello')
    await t.rules({ storage: 'b' })
    await t.moving(true)
    during = async () => {
      await t.trash(f.id)
      await t.purge(f.id)
      await removeRetired(t.db, t.store)
    }
    assert.equal((await followRules(t.db, t.store)).moved, 0)
    assert.deepEqual([inner.keys(), t.main.keys()], [[], []])
  })

  test('switching off stops before the next file', async () => {
    const inner = memoryStore('b')
    let during = async () => {}
    const t = await several({ b: { ...inner, put: async (k, body) => { await inner.put(k, body); await during() } } })
    for (let i = 0; i < 3; i++) await t.save(`${i}.txt`, `file ${i}`)
    await t.rules({ storage: 'b' })
    await t.moving(true)
    during = async () => void (await t.moving(false))
    assert.equal((await followRules(t.db, t.store, { atOnce: 1 })).moved, 1)
  })

  test('the old copy stays while the new storage does not answer', async () => {
    const b = flaky(memoryStore('b'))
    const t = await several({ b: b.s })
    const f = await t.save('a.txt', 'hello')
    await t.rules({ storage: 'b' })
    await t.moving(true)
    await followRules(t.db, t.store)
    await t.later()
    b.state.down = true
    await retireOldCopies(t.db, t.store)
    await removeRetired(t.db, t.store)
    assert.equal((await t.where(f)).main, 'left')
    assert.equal(await t.text(f), 'hello', 'and answers instead')
  })

  test('files in a storage used before are left to the copy command, which leaves the others alone', async () => {
    const disk = memoryStore('disk')
    const t = await several({ older: [disk] })
    const [a, b] = [await t.save('a.txt', 'one'), await t.save('v.mp4', 'two')]
    await disk.put(t.main.keys()[0]!, Buffer.from('one'))
    await t.db.query(`INSERT INTO provider_account (id, adapter) VALUES ('disk', 'memory')`)
    await t.db.query(`UPDATE placement SET account_id = 'disk' WHERE content_id = (SELECT content_id FROM file_version WHERE id = $1)`, [a.versionId])
    await t.rules({ media: 'video', storage: 'b' })
    await t.moving(true)
    assert.equal((await followRules(t.db, t.store)).moved, 1)
    assert.deepEqual(await t.where(a), { disk: 'main' })
    const r = await copyToCurrent(t.db, t.store)
    assert.deepEqual([r.files, r.left], [1, { files: 0, sizes: 0, openUploads: 0 }])
    assert.equal((await t.where(b)).b, 'main')
  })
})

describe('second copies', () => {
  test('a second copy is made, answers when the first storage fails, and goes with the file', async () => {
    const main = flaky(memoryStore('main'))
    const t = await several({ main: main.s })
    const f = await t.save('a.txt', 'hello world')
    await t.save('empty.txt', '')
    assert.deepEqual((await t.rules({ storage: 'main', secondCopy: 'c' })).toDo.copy, { files: 2, bytes: 11 })
    await t.moving(true)
    assert.equal((await followRules(t.db, t.store)).copied, 2)
    assert.deepEqual(await t.where(f), { main: 'main', c: 'second' })
    assert.deepEqual((await t.rulesNow()).secondCopies, { files: 2, bytes: 11 })
    main.state.down = true
    const got = await t.ama.get(`${f.url}/content`, { range: 'bytes=6-' })
    assert.deepEqual([got.statusCode, got.body], [206, 'world'])
    main.state.down = false
    await t.trash(f.id)
    await t.purge(f.id)
    await removeRetired(t.db, t.store)
    assert.equal(t.c.keys().length, 1, 'only the empty file is left')
  })

  test('a move keeps the copy it leaves when that is the second one, and an unwanted copy goes later', async () => {
    const t = await several()
    const f = await t.save('a.txt', 'hello')
    await t.rules({ storage: 'b', secondCopy: 'main' })
    await t.moving(true)
    const r = await followRules(t.db, t.store)
    assert.deepEqual([r.moved, r.copied], [1, 0])
    assert.deepEqual(await t.where(f), { b: 'main', main: 'second' })
    await t.rules({ storage: 'b' })
    await t.moving(true)
    await followRules(t.db, t.store)
    assert.deepEqual(await t.where(f), { b: 'main', main: 'left' })
    await t.rules({ storage: 'b', secondCopy: 'main' })
    await t.moving(true)
    assert.equal((await followRules(t.db, t.store)).copied, 1)
    assert.deepEqual(await t.where(f), { b: 'main', main: 'second' })
  })

  test('a provider that is gone can be left: the second copy takes over', async () => {
    const t = await several()
    const f = await t.save('a.txt', 'hello')
    await t.rules({ storage: 'main', secondCopy: 'b' })
    await t.moving(true)
    await followRules(t.db, t.store)
    // The server is started again with b as its main storage and without the lost one.
    const next: BlobStore = { ...t.b, more: [t.c] }
    const chunks = []
    const p = (await t.db.query<{ account_id: string; locator: string; byte_length: number }>(
      `SELECT p.account_id, p.locator, 5 AS byte_length FROM placement p WHERE p.preferred`)).rows[0]!
    for await (const c of await readObject(next, p)) chunks.push(c)
    assert.equal(Buffer.concat(chunks).toString(), 'hello')
    await t.lookNow()
    assert.equal((await followRules(t.db, next)).moved, 1)
    assert.equal((await t.where(f)).b, 'main')
  })

  test('a storage that hangs is given up on when another has the file', async () => {
    const slow: BlobStore = { ...memoryStore('main'), read: () => new Promise(() => {}) }
    const b = memoryStore('b')
    await b.put('content/x', Buffer.from('hi'))
    const chunks = []
    for await (const c of await readObject({ ...slow, more: [b] }, { account_id: 'main', locator: 'content/x', byte_length: 2 }, undefined, 20)) chunks.push(c)
    assert.equal(Buffer.concat(chunks).toString(), 'hi')
  })
})

test('every storage is checked; a failing one is counted, shown to operators and recovers', async () => {
  const b = flaky(memoryStore('b'))
  const t = await several({ b: b.s })
  b.state.down = true
  await checkStores(t.db, t.store)
  await checkStores(t.db, t.store)
  const health = async () =>
    Object.fromEntries(((await t.as('jane').get('/v1/operator/overview')).json().accounts as { id: string; health: Record<string, unknown> }[]).map((a) => [a.id, a.health]))
  const h = await health()
  assert.deepEqual([h.main!.failures, h.b!.failures, h.b!.error], [0, 2, 'connect ECONNREFUSED'])
  assert.ok(h.b!.failingSince)
  b.state.down = false
  await checkStores(t.db, t.store)
  assert.deepEqual([(await health()).b!.failures, (await health()).b!.error], [0, undefined])
  assert.deepEqual([t.main.keys(), t.c.keys()], [[], []], 'the checks clean up')
  const hangs: BlobStore = { ...memoryStore('main'), put: () => new Promise(() => {}) }
  assert.deepEqual(await checkStores(t.db, hangs, 20), [{ account: 'main', ok: false }])
})

test('only operators see or change storage rules, and a wrong or outdated list is refused', async () => {
  const t = await several()
  const rule = { ...NONE, id: randomUUID(), name: 'A rule', storage: 'b' }
  const put = (payload: object, person = 'jane', url = '/v1/operator/storage/rules') =>
    t.app.inject({ method: 'PUT', url, payload, headers: { 'x-dev-person': person } })
  assert.equal((await t.ama.get('/v1/operator/storage')).statusCode, 403)
  assert.equal((await put({ revision: 1, rules: [] }, 'ama')).statusCode, 403)
  assert.equal((await put({ revision: 1, moving: true }, 'ama', '/v1/operator/storage/moving')).statusCode, 403)
  for (const [change, code] of [
    [{ storage: 'nowhere' }, 'unknown_storage'],
    [{ secondCopy: 'nowhere' }, 'unknown_storage'],
    [{ secondCopy: 'b' }, 'same_storage'],
    [{ what: 'previews', media: 'image' }, 'previews_only'],
    [{ workspaceId: randomUUID() }, 'unknown_workspace'],
    [{ planId: randomUUID() }, 'unknown_plan'],
  ] as const)
    assert.equal((await put({ revision: 1, rules: [{ ...rule, ...change }] })).json().code, code)
  assert.equal((await put({ revision: 1, rules: [rule, rule] })).json().code, 'same_rule')
  assert.equal((await put({ revision: 1, rules: [rule] })).statusCode, 200)
  assert.equal((await put({ revision: 1, rules: [] })).json().code, 'stale_revision')
  assert.equal((await put({ revision: 2, moving: true }, 'jane', '/v1/operator/storage/moving')).json().moving, true)
  assert.equal((await put({ revision: 3, rules: [rule] })).json().moving, false, 'new rules wait for a look first')
})

test('extra stores come from one setting, whose errors never repeat its keys', () => {
  const one = { account: 'r2-one', bucket: 'x', accessKeyId: 'id', secretAccessKey: 'very-secret' }
  const from = (extra: unknown, env = {}) => storeFromEnv({ DONLOFT_EXTRA_STORES: typeof extra === 'string' ? extra : JSON.stringify(extra), ...env })
  assert.deepEqual(from([one]).more!.map((s) => s.account), ['r2-one'])
  assert.equal(from('').more, undefined)
  for (const bad of ['{very-secret', [{ ...one, secret: 'very-secret' }], [{ ...one, bucket: '' }], [one, one], [{ ...one, account: 'local-disk' }]])
    assert.throws(
      () => from(bad),
      (e: Error) => !e.message.includes('very-secret') && /DONLOFT_EXTRA_STORES|its own name/.test(e.message),
    )
})

const endpoint = process.env.TEST_S3_ENDPOINT
test('files move between two real S3 buckets and back', { skip: !endpoint && 'set TEST_S3_ENDPOINT' }, async () => {
  const credentials = { accessKeyId: 'test', secretAccessKey: 'testsecret' }
  const client = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials })
  const bucket = async (account: string) => {
    const name = `donloft-${account}-${randomUUID().slice(0, 8)}`
    await client.send(new CreateBucketCommand({ Bucket: name }))
    return s3Store({ account, bucket: name, region: 'us-east-1', endpoint, forcePathStyle: true, ...credentials })
  }
  const [main, b] = [await bucket('main'), await bucket('b')]
  const t = await several({ main, b })
  // Two upload parts, and more than one 16 MiB part when it is copied.
  const big = randomBytes(17 * 1024 * 1024)
  const f = await t.save('big.bin', big)
  await t.rules({ storage: 'b', secondCopy: 'main' })
  await t.moving(true)
  assert.equal((await followRules(t.db, t.store)).moved, 1)
  assert.deepEqual(await t.where(f), { b: 'main', main: 'second' })
  assert.deepEqual((await t.ama.get(`${f.url}/content`)).rawPayload, big)
  const direct = await t.save('new.bin', big)
  assert.deepEqual(await t.where(direct), { b: 'main' })
  await t.rules()
  await t.moving(true)
  assert.equal((await followRules(t.db, t.store)).moved, 2)
  await t.later()
  await retireOldCopies(t.db, t.store)
  await removeRetired(t.db, t.store)
  assert.deepEqual([await t.where(f), await t.where(direct)], [{ main: 'main' }, { main: 'main' }])
  for await (const x of b.list()) assert.fail(`left behind: ${x.key}`)
  assert.deepEqual((await t.ama.get(`${direct.url}/content`)).rawPayload, big)
  assert.ok((await checkStores(t.db, { ...main, more: [b] })).every((x) => x.ok))
})
