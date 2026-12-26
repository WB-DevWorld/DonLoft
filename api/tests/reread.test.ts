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
import { damagedCopies, removeDamaged, rereadFiles } from '../src/reread.ts'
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
const text = async (s: BlobStore, key: string) => {
  const chunks = []
  for await (const c of await s.read(key)) chunks.push(c as Buffer)
  return Buffer.concat(chunks).toString()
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

  test('a copy that is gone or cut short is noted, and not counted as read', async () => {
    const t = await stored()
    const [gone, cut] = [await t.save('gone'), await t.save('cut')]
    await t.pass(2)
    await t.main.remove(gone)
    await t.main.put(cut, Buffer.from('c'))
    assert.deepEqual(counts(await t.read()), [0, 0, 0])
    assert.deepEqual(new Set((await t.found()).map((x) => x[2])), new Set(['missing', 'size']))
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
    // The good copy is in use again, and nothing is written over the damaged one, whatever the rules say.
    await t.db.exec(`UPDATE storage_setting SET next_look_at = now()`)
    assert.equal((await followRules(t.db, t.store)).moved, 0)
    assert.equal(await text(t.b, f), 'jello')
    const now = await t.db.query<{ account_id: string }>(`SELECT account_id FROM placement WHERE preferred AND locator = $1`, [f])
    assert.deepEqual([now.rows[0]!.account_id, (await t.found()).length], ['main', 1])
    await t.pass(KEEP_OLD_DAYS + 1)
    await retireOldCopies(t.db, t.store)
    await removeRetired(t.db, t.store)
    assert.ok(t.b.keys().includes(f), 'a copy called damaged is never deleted by itself')
  })
})

describe('serving the good copy', () => {
  /** One file with a second copy on b. */
  async function twice(change?: (main: BlobStore) => BlobStore) {
    const t = await stored(change)
    const key = await t.save('hello')
    await t.db.exec(`INSERT INTO storage_rule (id, position, name, account_id, second_account_id, what) VALUES (gen_random_uuid(), 1, 'both', 'main', 'b', 'files'); UPDATE storage_setting SET moving = true`)
    const follow = async () => {
      await t.db.exec(`UPDATE storage_setting SET next_look_at = now(); UPDATE storage_problem SET next_attempt_at = now()`)
      return followRules(t.db, t.store)
    }
    assert.equal((await follow()).copied, 1)
    await t.pass(2)
    const asJane = async (method: 'GET' | 'POST', path = '') => t.app.inject({ method, url: `/v1/operator/storage/damage${path}`, headers: { 'x-dev-person': 'jane', 'idempotency-key': 'x'.repeat(16) } })
    const list = async () => (await asJane('GET')).json().items
    const ask = async (person = 'jane') => {
      const [d] = await list()
      return t.app.inject({ method: 'POST', url: `/v1/operator/storage/damage/${d.workspaceId}/${d.copyId}/delete`, headers: { 'x-dev-person': person } })
    }
    const download = async () => {
      const ama = t.as('ama')
      const scope = await ama.scope()
      const [f] = (await ama.get(`/v1/scopes/${scope}/items`)).json().items
      return (await ama.get(`/v1/scopes/${scope}/items/${f.id}/versions/${f.versionId}/content`)).body
    }
    const repairs = async () => (await t.db.query<{ found: string; from_account: string; to_account: string; removed: boolean }>(
      `SELECT found, from_account, to_account, removed_at IS NOT NULL AS removed FROM storage_repair ORDER BY repaired_at`)).rows.map((r) => [r.found, r.from_account, r.to_account, r.removed])
    return { ...t, key, follow, list, ask, download, repairs }
  }

  test('people get the good copy, it is written down, and the damaged one stays until an operator decides', async () => {
    const t = await twice()
    await t.main.put(t.key, Buffer.from('jello'))
    assert.equal(await t.download(), 'jello')
    assert.equal((await t.read()).repaired, 1)
    assert.equal(await t.download(), 'hello')
    assert.deepEqual(await t.repairs(), [['contents', 'main', 'b', false]])
    // Weeks of moving, sweeping and reading later it is still there, untouched.
    for (let i = 0; i < 3; i++) {
      await t.pass(60)
      assert.deepEqual([(await t.follow()).moved, (await t.read()).repaired], [0, 0])
      await retireOldCopies(t.db, t.store)
      await removeRetired(t.db, t.store)
      assert.equal((await removeDamaged(t.db, t.store)).removed, 0)
    }
    assert.equal(await text(t.main, t.key), 'jello')
    const [d] = await t.list()
    assert.deepEqual([d.storage, d.found, d.served, d.others, d.deleting, !!d.repairedAt], ['main', 'contents', false, ['b'], false, true])

    assert.ok([403, 404].includes((await t.ask('ama')).statusCode), 'only operators')
    assert.equal((await t.ask()).json().items[0].deleting, true)
    assert.equal(await text(t.main, t.key), 'jello', 'not before the good one was read')
    assert.deepEqual(await removeDamaged(t.db, t.store), { removed: 1, kept: 0 })
    await removeRetired(t.db, t.store)
    assert.deepEqual([t.main.keys(), await t.list(), await t.repairs()], [[], [], [['contents', 'main', 'b', true]]])
    assert.equal(await t.download(), 'hello')
    // The rules then make the first storage whole again, from the good copy.
    assert.equal((await t.follow()).moved, 1)
    assert.deepEqual([await text(t.main, t.key), await text(t.b, t.key)], ['hello', 'hello'])
  })

  test('the only copy, or two damaged ones, are left as they are', async () => {
    const t = await twice()
    await t.main.put(t.key, Buffer.from('jello'))
    await t.b.put(t.key, Buffer.from('hullo'))
    const r = await rereadFiles(t.db, t.store)
    assert.deepEqual(r.map((x) => x.repaired), [0, 0])
    assert.equal((await t.list()).length, 2)
    assert.deepEqual([(await t.ask()).json().code, await t.repairs()], ['no_good_copy', []])
    assert.deepEqual([await text(t.main, t.key), await text(t.b, t.key)], ['jello', 'hullo'])
    // Once an operator has put the second copy right, the weekly look lets it take over.
    await t.b.put(t.key, Buffer.from('hello'))
    await t.pass(8)
    await rereadFiles(t.db, t.store)
    await t.pass(8)
    await rereadFiles(t.db, t.store)
    assert.equal(await t.download(), 'hello')
  })

  test('a good copy that went bad after the request saves the damaged one', async () => {
    const t = await twice()
    await t.main.put(t.key, Buffer.from('jello'))
    await t.read()
    assert.equal((await t.ask()).statusCode, 200)
    await t.b.put(t.key, Buffer.from('hullo'))
    assert.deepEqual(await removeDamaged(t.db, t.store), { removed: 0, kept: 1 })
    await removeRetired(t.db, t.store)
    assert.deepEqual([await text(t.main, t.key), (await t.list()).map((d: { deleting: boolean }) => d.deleting)], ['jello', [false, false]])
  })

  test('a copy that is gone, cut short or cannot be read is replaced by the good one too', async () => {
    for (const [what, break_] of [
      ['missing', (t: { main: BlobStore; key: string }) => t.main.remove(t.key)],
      ['size', (t: { main: BlobStore; key: string }) => t.main.put(t.key, Buffer.from('h'))],
    ] as const) {
      const t = await twice()
      await break_(t)
      await t.read()
      assert.deepEqual([await t.download(), await t.repairs()], ['hello', [[what, 'main', 'b', false]]])
      // Nothing is lost by writing where nothing is; a cut copy stays.
      assert.equal((await t.follow()).moved, what === 'missing' ? 1 : 0)
      assert.equal(await text(t.main, t.key), what === 'missing' ? 'hello' : 'h')
    }
    let broken = false
    const t = await twice((s) => ({ ...s, read: async (k) => { if (broken && k.startsWith('content/')) throw new Error('EIO'); return s.read(k) } }))
    broken = true
    await t.read()
    assert.deepEqual([await t.download(), await t.repairs()], ['hello', [['unreadable', 'main', 'b', false]]])
  })

  test('another copy that matches proves what the uploader said, and the damage', async () => {
    const t = await twice()
    await t.db.query(`UPDATE content SET digest_basis = 'parts'`)
    await t.main.put(t.key, Buffer.from('jello'))
    assert.equal((await t.read()).repaired, 1)
    assert.equal((await t.list())[0].found, 'contents')
    assert.equal((await t.db.query<{ digest_basis: string }>(`SELECT digest_basis FROM content`)).rows[0]!.digest_basis, 'whole')
  })

  test('damage met while moving is kept, not written over', async () => {
    const t = await twice()
    // A copy left behind on b goes bad unnoticed, and then the rules want the file there.
    await t.db.exec(`UPDATE storage_rule SET account_id = 'b', second_account_id = NULL; UPDATE placement SET retire_after = now() + interval '9 days' WHERE NOT preferred`)
    await t.b.put(t.key, Buffer.from('hullo'))
    const r = await t.follow()
    assert.deepEqual([r.moved, r.problems], [0, 1])
    assert.deepEqual([await text(t.b, t.key), await t.download()], ['hullo', 'hello'])
    assert.deepEqual((await t.list()).map((d: { storage: string; found: string }) => [d.storage, d.found]), [['b', 'contents']])
    assert.equal((await t.follow()).problems, 0, 'known now, and not tried again')
  })
})
