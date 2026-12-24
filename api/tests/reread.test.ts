// Reading stored files again to notice damage (src/reread.ts). It must never delete.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { afterEach, describe, test } from 'node:test'
import { BACKUP_DAYS } from '../../app/legal/details.ts'
import { OLD_COPY_DAYS } from '../../lib/oldCopies.ts'
import { buildApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { KEEP_OLD_DAYS } from '../src/copy-storage.ts'
import { damagedCopies, rereadFiles } from '../src/reread.ts'
import { removeRetired } from '../src/routes/lifecycle.ts'
import { memoryStore, type BlobStore } from '../src/storage.ts'
import { followRules, retireOldCopies } from '../src/store-moves.ts'
import { setup } from './helpers.ts'

let cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const f of cleanup.reverse()) await f()
  cleanup = []
})

async function stored(change: (main: BlobStore) => BlobStore = (s) => s) {
  const main = memoryStore('main')
  const b = memoryStore('b')
  const store: BlobStore = { ...change(main), more: [b] }
  const t = await setup<BlobStore>({ operators: ['jane'] }, store)
  cleanup.push(t.close)
  const ama = t.as('ama')
  const s = await ama.scope()
  /** Returns the file's name in storage. */
  const save = async (body: string) => {
    const bytes = Buffer.byteLength(body)
    const sha256 = createHash('sha256').update(body).digest('hex')
    const u = (await ama.post(`/v1/scopes/${s}/uploads`, { name: `${body}.txt`, parentId: null, bytes })).json()
    await t.app.inject({
      method: 'PUT', url: `/v1/scopes/${s}/uploads/${u.id}/parts/1`, payload: Buffer.from(body),
      headers: { 'x-dev-person': 'ama', 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' },
    })
    const r = await ama.post(`/v1/scopes/${s}/uploads/${u.id}/complete`, { parts: [{ index: 1, bytes, sha256 }] })
    assert.equal(r.statusCode, 202, r.body)
    return (
      await t.db.query<{ locator: string }>(`SELECT p.locator FROM placement p JOIN file_version v ON v.scope_id = p.scope_id AND v.content_id = p.content_id WHERE v.id = $1`, [
        r.json().versionId,
      ])
    ).rows[0]!.locator
  }
  const read = async (opts = {}) => (await rereadFiles(t.db, store, opts)).find((r) => r.account === 'main')!
  /** Pretend days have passed since files were saved and read. */
  const pass = (days: number) =>
    t.db.exec(`UPDATE placement SET verified_at = verified_at - interval '${days} days', checked_at = checked_at - interval '${days} days', retire_after = retire_after - interval '${days} days'`)
  const found = async () => (await damagedCopies(t.db)).map((d) => [d.account_id, d.locator, d.found, d.others])
  const overview = async () => (await t.as('jane').get('/v1/operator/overview')).json().accounts.find((a: { id: string }) => a.id === 'main')
  return { ...t, store, main, b, save, read, pass, found, overview }
}
const counts = (r: { copies: number; damaged: number; unproven: number }) => [r.copies, r.damaged, r.unproven]

test('old copies outlive every database backup, and people are told the same number of days', () => {
  assert.ok(KEEP_OLD_DAYS > BACKUP_DAYS, 'a restored backup must still find a file where it was')
  assert.equal(OLD_COPY_DAYS, KEEP_OLD_DAYS)
})

describe('reading stored files again', () => {
  test('damage of the same size is found, kept, shown, and gone once the copy is repaired', async () => {
    const t = await stored()
    const [bad, good] = [await t.save('hello'), await t.save('fine')]
    assert.equal((await t.read()).copies, 0, 'saved today')
    await t.pass(2)
    await t.main.put(bad, Buffer.from('jello'))
    assert.equal((await t.overview()).reread, undefined)
    assert.deepEqual(counts(await t.read()), [2, 1, 0])
    assert.deepEqual(await t.found(), [['main', bad, 'contents', []]])
    assert.deepEqual(t.main.keys().sort(), [bad, good].sort(), 'nothing was deleted')
    const shown = (await t.overview()).reread
    assert.deepEqual([shown.copies, shown.damaged, shown.unproven], [2, 1, 0])
    const watched = buildApp({ db: t.db, config: loadConfig({ DONLOFT_AUTH_MODE: 'dev', DONLOFT_METRICS: '1' }), store: t.store })
    const metrics = (await watched.inject({ method: 'GET', url: '/metrics' })).body
    await watched.close()
    assert.match(metrics, /donloft_storage_damaged\{account="main",found="damaged"\} 1/)

    assert.equal((await t.read()).copies, 0, 'not again the same day')
    await t.pass(8)
    assert.deepEqual(counts(await t.read()), [1, 0, 0], 'only the known one, which is not new')
    await t.main.put(bad, Buffer.from('hello'))
    await t.pass(8)
    await t.read()
    assert.deepEqual(await t.found(), [])
    await t.pass(31)
    assert.equal((await t.read()).copies, 2, 'everything comes round again')
  })

  test('a day has a limit, the longest unread go first, and a file over the limit is still read', async () => {
    const t = await stored()
    for (const x of ['one', 'two', 'three', 'four']) await t.save(x)
    await t.pass(2)
    assert.equal((await t.read({ minFiles: 3 })).copies, 3)
    assert.equal((await t.read({ minFiles: 3 })).copies, 1)
    await t.pass(31)
    assert.equal((await t.read({ minBytes: 1 })).copies, 1)
    assert.equal((await t.read({ runMs: 0 })).stopped, 'time is up')
  })

  test('a copy that is gone or cut short is left to the daily report', async () => {
    const t = await stored()
    const [gone, cut] = [await t.save('gone'), await t.save('cut')]
    await t.pass(2)
    await t.main.remove(gone)
    await t.main.put(cut, Buffer.from('c'))
    assert.deepEqual(counts(await t.read()), [0, 0, 0])
    assert.deepEqual(await t.found(), [])
  })

  test('a SHA-256 only the uploader worked out is not called damage until DonLoft has proved it once', async () => {
    const t = await stored()
    const key = await t.save('hello')
    await t.db.query(`UPDATE content SET digest_basis = 'parts'`)
    await t.main.put(key, Buffer.from('jello'))
    await t.pass(2)
    assert.deepEqual(counts(await t.read()), [1, 0, 1])
    await t.main.put(key, Buffer.from('hello'))
    await t.pass(8)
    await t.read()
    assert.deepEqual(await t.found(), [])
    await t.main.put(key, Buffer.from('jello'))
    await t.pass(31)
    assert.deepEqual(counts(await t.read()), [1, 1, 0])
  })

  test('one slip on the way is no damage; a file that cannot be read is; a storage that is down says nothing about files', async () => {
    let fail: (key: string) => 'error' | 'hang' | null = () => null
    let down = false
    const t = await stored((s) => ({
      ...s,
      put: async (k, body) => {
        if (down) throw new Error('down')
        await s.put(k, body)
      },
      read: async (k) => {
        const how = down ? 'error' : fail(k)
        if (how === 'hang') return new Readable({ read() {} })
        if (how) throw new Error('EIO')
        return s.read(k)
      },
    }))
    const [a, b] = [await t.save('aaa'), await t.save('bbb')]
    await t.pass(2)
    let slips = 1
    fail = (k) => (k === a && slips-- > 0 ? 'error' : null)
    down = true
    assert.equal((await t.read()).stopped, 'the storage does not work')
    assert.deepEqual(await t.found(), [])
    down = false
    assert.deepEqual(counts(await t.read()), [2, 0, 0])
    await t.pass(31)
    fail = (k) => (k === a ? 'error' : k === b ? 'hang' : null)
    assert.deepEqual(counts(await t.read({ quietMs: 20 })), [2, 2, 0])
    assert.deepEqual((await t.found()).map((x) => x[2]), ['unreadable', 'unreadable'])
  })

  test('after a move, neither copy goes while one of them is damaged', async () => {
    const t = await stored()
    const [f, g] = [await t.save('hello'), await t.save('other')]
    await t.db.exec(`INSERT INTO storage_rule (id, position, name, account_id, what) VALUES (gen_random_uuid(), 1, 'b', 'b', 'files'); UPDATE storage_setting SET moving = true`)
    assert.equal((await followRules(t.db, t.store)).moved, 2)
    await t.pass(KEEP_OLD_DAYS - 1)
    await retireOldCopies(t.db, t.store)
    await removeRetired(t.db, t.store)
    assert.equal(t.main.keys().length, 2, 'a backup may still need them')
    // The copy that is read now goes bad, with the same size.
    await t.b.put(f, Buffer.from('jello'))
    await rereadFiles(t.db, t.store)
    assert.deepEqual(await t.found(), [['b', f, 'contents', ['main']]])
    await t.pass(2)
    await retireOldCopies(t.db, t.store)
    await removeRetired(t.db, t.store)
    assert.deepEqual([t.main.keys(), t.b.keys().sort()], [[f], [f, g].sort()], 'the good old copy is kept')
    // Moving the file back leaves the good copy in use.
    await t.db.exec(`DELETE FROM storage_rule; UPDATE storage_setting SET moving = true, next_look_at = now()`)
    await followRules(t.db, t.store)
    const now = await t.db.query<{ account_id: string }>(`SELECT account_id FROM placement WHERE preferred AND locator = $1`, [f])
    assert.deepEqual([now.rows[0]!.account_id, (await t.found()).length], ['main', 1])
    await t.pass(KEEP_OLD_DAYS + 1)
    await retireOldCopies(t.db, t.store)
    await removeRetired(t.db, t.store)
    assert.ok(t.b.keys().includes(f), 'a copy called damaged is never deleted by itself')
  })
})
