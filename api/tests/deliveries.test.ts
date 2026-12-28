// Several files, or a folder, in one link that opens without an account (docs/35-deliveries.md).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { after, before, describe, test } from 'node:test'
import { zip, zipSize } from '../src/zip.ts'
import { setup } from './helpers.ts'

const ORG = '7b0f2c11-5a55-4d0c-8f0e-2f6f7f5b1a02'
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
let t: Awaited<ReturnType<typeof setup>>
before(async () => {
  t = await setup({
    rateLimitPerIp: 0,
    rateLimitPerPerson: 0,
    operators: ['staff'],
    devTeams: [{ id: ORG, name: 'Harbour', members: { boss: 'owner', clerk: 'member', other: 'member' } }],
  })
})
after(() => t.close())

const call = (person: string, method: Method, url: string, payload?: unknown, extra: Record<string, string> = {}) =>
  t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const revision = async (id: string) => (await t.db.query<{ revision: number }>('SELECT revision FROM entry WHERE id = $1', [id])).rows[0]!.revision
const match = async (id: string) => ({ 'if-match': `"${await revision(id)}"` })

/** What one person does in one workspace. */
function at(person: string, S: string) {
  const ok = async (method: Method, path: string, body?: unknown, extra: Record<string, string> = {}) => {
    const r = await call(person, method, S + path, body, extra)
    assert.ok(r.statusCode < 300, `${method} ${path}: ${r.statusCode} ${r.body}`)
    return r.body ? r.json() : undefined
  }
  const upload = async (body: object, text: string) => {
    const data = Buffer.from(text)
    const up = await ok('POST', '/uploads', { ...body, bytes: data.length })
    await ok('PUT', `/uploads/${up.id}/parts/1`, data, { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) })
    await ok('POST', `/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sha(data) }] })
    return (await ok('GET', `/items/${up.fileId}`)) as { id: string; versionId: string; name: string }
  }
  return {
    S,
    ok,
    call: (method: Method, path: string, body?: unknown, extra = {}) => call(person, method, S + path, body, extra),
    folder: async (name: string, parentId: string | null = null) => (await ok('POST', '/folders', { name, parentId })).id as string,
    file: (name: string, parentId: string | null = null, text = name) => upload({ name, parentId }, text),
    replace: async (id: string, text: string) => upload({ fileId: id, expectedRevision: await revision(id) }, text),
    trash: async (id: string) => ok('POST', `/items/${id}/trash`, undefined, await match(id)),
    send: async (items: string[], more: object = {}) => ok('POST', '/deliveries', { items: items.map((itemId) => ({ itemId })), days: 7, ...more }),
  }
}
const personal = async (name: string) => at(name, `/v1/scopes/${await t.as(name).scope()}`)

/** A visitor's browser, without an account. */
function visitor(ip = '10.1.0.1') {
  const jar = new Map<string, string>()
  const go = async (method: Method, token: string, path = '', payload?: object, extra = {}) => {
    const r = await t.app.inject({
      method,
      url: `/v1/links/delivery/${token}${path}`,
      payload,
      remoteAddress: ip,
      headers: { ...(jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...extra },
    })
    for (const c of [r.headers['set-cookie'] ?? []].flat()) {
      assert.ok(c.includes(`Path=/v1/links/delivery/${token};`) && c.includes('HttpOnly; SameSite=Lax'), c)
      const [k, v] = c.split(';')[0]!.split('=')
      jar.set(k!, v!)
    }
    return r
  }
  return {
    go,
    see: (token: string) => go('GET', token),
    names: async (token: string) => {
      const r = await go('GET', token)
      return r.statusCode === 200 ? r.json().files.map((f: { name: string; folder: string }) => (f.folder ? f.folder + '/' : '') + f.name) : r.statusCode
    },
  }
}
const code = (r: { statusCode: number; json: () => { code: string } }) => [r.statusCode, r.json().code]

/** Unpack with an ordinary program: [path, contents] of each file. */
function unpack(data: Buffer) {
  const dir = mkdtempSync(join(tmpdir(), 'zip-'))
  try {
    writeFileSync(join(dir, 'a.zip'), data)
    const script =
      'import sys,zipfile,json\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(json.dumps([[i.filename,z.read(i).decode("latin1")] for i in z.infolist()]))'
    return JSON.parse(execFileSync('python3', ['-I', '-c', script, join(dir, 'a.zip')], { encoding: 'utf8', maxBuffer: 64 << 20 })) as [string, string][]
  } finally {
    rmSync(dir, { recursive: true })
  }
}

describe('sending', () => {
  test('several files and a folder, with folders kept and the versions fixed', async () => {
    const me = await personal('ama')
    const album = await me.folder('Album')
    const day = await me.folder('Day 1', album)
    const a = await me.file('a.txt', album, 'first')
    await me.file('b.txt', day, 'bee')
    const loose = await me.file('plan.txt', null, 'the plan')
    const other = await me.file('plan.txt', day, 'another plan')
    const sent = await me.send([loose.id, album, a.id, other.id], { message: 'All of it' })
    assert.equal(sent.title, 'plan.txt and 3 more')
    assert.deepEqual([sent.state, sent.fileCount, sent.leftOut, sent.hasPassword], ['live', 4, [], false])

    const v = visitor()
    const seen = (await v.see(sent.token)).json()
    assert.deepEqual([seen.title, seen.message], ['plan.txt and 3 more', 'All of it'])
    assert.ok(!JSON.stringify(seen).includes('ama') && !JSON.stringify(seen).includes(loose.id), 'nothing about the owner')
    assert.deepEqual(await v.names(sent.token), ['plan.txt', 'Album/a.txt', 'Album/Day 1/b.txt', 'Album/Day 1/plan.txt'])

    // Everything that changes later stays out of it.
    await me.replace(a.id, 'second')
    await me.ok('PATCH', `/items/${a.id}`, { name: 'renamed.txt' }, await match(a.id))
    await me.file('late.txt', album)
    assert.deepEqual(await v.names(sent.token), ['plan.txt', 'Album/a.txt', 'Album/Day 1/b.txt', 'Album/Day 1/plan.txt'])
    const file = await v.go('GET', sent.token, `/files/${a.versionId}`)
    assert.equal(file.body, 'first')
    assert.match(String(file.headers['content-disposition']), /a\.txt/)

    const all = await v.go('GET', sent.token, '/zip')
    assert.equal(Number(all.headers['content-length']), all.rawPayload.length)
    assert.equal(seen.zipBytes, all.rawPayload.length)
    assert.deepEqual(unpack(all.rawPayload), [
      ['plan.txt', 'the plan'],
      ['Album/a.txt', 'first'],
      ['Album/Day 1/b.txt', 'bee'],
      ['Album/Day 1/plan.txt', 'another plan'],
    ])
  })

  test('an earlier version, and two files with one name', async () => {
    const me = await personal('efua')
    const f = await me.file('x.txt', null, 'old')
    await me.replace(f.id, 'new')
    const g = await me.file('X.txt', await me.folder('Else'), 'other')
    const sent = await me.ok('POST', '/deliveries', { items: [{ itemId: f.id, versionId: f.versionId }, { itemId: g.id }], days: 1, title: 'Two' })
    const v = visitor()
    assert.deepEqual(await v.names(sent.token), ['x.txt', 'X (1).txt'])
    assert.equal((await v.go('GET', sent.token, `/files/${f.versionId}`)).body, 'old')
    // The version in use is not removed while the link lives.
    const shown = await me.ok('GET', '/cleanup')
    assert.equal(shown.earlierVersions.versions, 0)
    await me.ok('DELETE', `/deliveries/${sent.id}`)
    assert.equal((await me.ok('GET', '/cleanup')).earlierVersions.versions, 1)
  })

  test('a repeated request sends once, and nothing keeps a password', async () => {
    const me = await personal('kojo')
    const f = await me.file('one.txt')
    const key = { 'idempotency-key': 'same' }
    const body = { items: [{ itemId: f.id }], days: 7, password: 'open sesame' }
    const [a, b] = [await me.ok('POST', '/deliveries', body, key), await me.ok('POST', '/deliveries', body, key)]
    assert.equal(a.token, b.token)
    assert.equal((await me.ok('GET', '/deliveries')).items.length, 1)
    assert.equal((await t.app.inject({ method: 'POST', url: `${me.S}/deliveries`, payload: body, headers: { 'x-dev-person': 'kojo' } })).statusCode, 400)
    const rows = await t.db.query('SELECT d.password_hash, r.response FROM delivery d, command_receipt r WHERE r.scope_id = d.scope_id')
    assert.ok(!JSON.stringify(rows.rows).includes('sesame'))
  })

  test('nothing to send, too much to send, and what is not theirs', async () => {
    const me = await personal('yaw')
    const empty = await me.folder('Empty')
    assert.deepEqual(code(await me.call('POST', '/deliveries', { items: [{ itemId: empty }], days: 7 })), [400, 'nothing_to_send'])
    const theirs = await (await personal('stranger')).file('s.txt')
    assert.equal((await me.call('POST', '/deliveries', { items: [{ itemId: theirs.id }], days: 7 })).statusCode, 404)
    const f = await me.file('f.txt', empty)
    await t.db.query(
      `WITH e AS (INSERT INTO entry (scope_id, kind, parent_id, display_name, normalized_name, created_by)
         SELECT scope_id, 'file', parent_id, 'n' || n, 'n' || n, created_by FROM entry, generate_series(1, 200) n WHERE id = $1 RETURNING scope_id, id, created_by),
       v AS (INSERT INTO file_version (scope_id, file_id, sequence, content_id, created_by)
         SELECT e.scope_id, e.id, 1, (SELECT content_id FROM file_version WHERE id = $2), e.created_by FROM e RETURNING file_id) SELECT count(*) FROM v`,
      [f.id, f.versionId],
    )
    await t.db.query(`UPDATE entry e SET current_version_id = v.id FROM file_version v WHERE v.file_id = e.id AND e.current_version_id IS NULL AND e.parent_id = $1`, [empty])
    assert.deepEqual(code(await me.call('POST', '/deliveries', { items: [{ itemId: empty }], days: 7 })), [400, 'too_many_files'])
  })

  test('someone else can neither list, read, change nor end it', async () => {
    const me = await personal('adwoa')
    const f = await me.file('mine.txt')
    const d = await me.send([f.id])
    for (const [method, path, body] of [['GET', ''], ['GET', `/${d.id}`], ['PATCH', `/${d.id}`, { title: 'x' }], ['DELETE', `/${d.id}`], ['POST', '', { items: [{ itemId: f.id }], days: 7 }]] as [Method, string, object?][])
      assert.equal((await call('stranger', method, `${me.S}/deliveries${path}`, body)).statusCode, 404, method + path)
    // Nor through their own workspace.
    const own = await personal('stranger')
    assert.equal((await own.call('DELETE', `/deliveries/${d.id}`)).statusCode, 404)
    assert.equal((await visitor().see(d.token)).statusCode, 200)
  })
})

describe('the link', () => {
  test('a password stands in front of everything, and a new one asks again', async () => {
    const me = await personal('locked')
    const f = await me.file('secret plan.txt')
    const d = await me.send([f.id], { password: 'open sesame' })
    const v = visitor('10.1.0.2')
    const ways = () => Promise.all([v.see(d.token), v.go('GET', d.token, `/files/${f.versionId}`), v.go('GET', d.token, '/zip'), v.go('GET', d.token, `/files/${f.versionId}?width=100`)])
    for (const r of await ways()) {
      assert.deepEqual(code(r), [403, 'password_required'])
      assert.ok(!r.body.includes('plan'))
    }
    assert.deepEqual(code(await v.go('POST', d.token, '/report', { reason: 'scam' })), [403, 'password_required'])
    assert.deepEqual(code(await v.go('POST', d.token, '/unlock', { password: 'wrong' })), [403, 'password_wrong'])
    assert.equal((await v.go('POST', d.token, '/unlock', { password: 'open sesame' })).statusCode, 204)
    for (const r of (await ways()).slice(0, 3)) assert.equal(r.statusCode, 200)
    await me.ok('PATCH', `/deliveries/${d.id}`, { password: 'another one' })
    assert.deepEqual(code(await v.see(d.token)), [403, 'password_required'])
    await me.ok('PATCH', `/deliveries/${d.id}`, { password: null })
    assert.equal((await v.see(d.token)).statusCode, 200)
    for (let i = 0; i < 9; i++) await v.go('POST', d.token, '/unlock', { password: 'x' })
    await me.ok('PATCH', `/deliveries/${d.id}`, { password: 'third time' })
    const tries = []
    for (let i = 0; i < 10; i++) tries.push((await visitor('10.1.0.3').go('POST', d.token, '/unlock', { password: 'x' })).statusCode)
    assert.deepEqual(tries, Array(10).fill(403))
    assert.equal((await visitor('10.1.0.3').go('POST', d.token, '/unlock', { password: 'third time' })).statusCode, 429)
  })

  test('a limit counts visitors, not files', async () => {
    const me = await personal('limits')
    const [a, b] = [await me.file('a.txt'), await me.file('b.txt')]
    const d = await me.send([a.id, b.id], { maxDownloads: 1 })
    const [first, second] = [visitor(), visitor()]
    assert.equal((await second.see(d.token)).json().limited, true)
    assert.equal((await first.go('HEAD', d.token, '/zip')).statusCode, 200)
    for (const path of [`/files/${a.versionId}`, `/files/${b.versionId}`, '/zip']) assert.equal((await first.go('GET', d.token, path)).statusCode, 200, path)
    for (const path of ['', `/files/${b.versionId}`, '/zip']) assert.deepEqual(code(await second.go('GET', d.token, path)), [403, 'download_limit'])
    assert.equal((await second.go('HEAD', d.token, '/zip')).statusCode, 403)
    assert.equal((await first.see(d.token)).statusCode, 200)
    const now = await me.ok('GET', `/deliveries/${d.id}`)
    assert.equal(now.downloads, 1)
    assert.ok(now.lastDownloadAt)
    await me.ok('PATCH', `/deliveries/${d.id}`, { maxDownloads: null })
    assert.equal((await second.go('GET', d.token, '/zip')).statusCode, 200)
  })

  test('its files only, and in parts', async () => {
    const me = await personal('parts')
    const [a, b] = [await me.file('a.txt', null, '0123456789'), await me.file('b.txt')]
    const d = await me.send([a.id])
    const v = visitor()
    assert.equal((await v.go('GET', d.token, `/files/${b.versionId}`)).statusCode, 404)
    const part = await v.go('GET', d.token, `/files/${a.versionId}`, undefined, { range: 'bytes=2-4' })
    assert.deepEqual([part.statusCode, part.body], [206, '234'])
    assert.equal((await v.see('a'.repeat(24))).statusCode, 404)
    assert.equal((await v.see('short')).statusCode, 404)
  })

  test('ends when it is ended and when its time is over, and can be given more time only before that', async () => {
    const me = await personal('ends')
    const f = await me.file('f.txt')
    const [a, b] = [await me.send([f.id], { title: 'A' }), await me.send([f.id], { title: 'B', days: 1 })]
    assert.equal((await me.call('DELETE', `/deliveries/${a.id}`)).statusCode, 204)
    assert.equal((await me.call('DELETE', `/deliveries/${a.id}`)).statusCode, 204)
    const longer = await me.ok('PATCH', `/deliveries/${b.id}`, { days: 30, title: 'C', message: 'Hi' })
    assert.ok(new Date(longer.expiresAt).getTime() > Date.now() + 29 * 86_400_000)
    await t.db.query(`UPDATE delivery SET expires_at = now() - interval '1 second' WHERE id = $1`, [b.id])
    const v = visitor()
    for (const d of [a, b]) {
      for (const path of ['', '/zip', `/files/${f.versionId}`]) assert.equal((await v.go('GET', d.token, path)).statusCode, 404)
      assert.deepEqual(code(await me.call('PATCH', `/deliveries/${d.id}`, { days: 7 })), [409, 'link_ended'])
    }
    assert.deepEqual((await me.ok('GET', '/deliveries')).items, [])
    const one = await me.ok('GET', '/deliveries?state=all&limit=1')
    const two = await me.ok('GET', `/deliveries?state=all&limit=1&after=${one.nextAfter}`)
    assert.deepEqual([one.items[0], two.items[0]].map((d) => [d.title, d.state, d.token]), [['C', 'expired', undefined], ['A', 'ended', undefined]])
    assert.equal(two.nextAfter, undefined)
    const said = (await me.ok('GET', '/activity')).items.map((x: { action: string }) => x.action)
    assert.equal(said.filter((x: string) => x === 'delivery.sent').length, 2)
    assert.equal(said.filter((x: string) => x === 'delivery.ended').length, 1)
  })

  test('a plan can leave out the invitation to send files too', async () => {
    const ama = await personal('plan-ama')
    const { token } = await ama.send([(await ama.file('a.txt')).id])
    const invites = async () => (await visitor().go('GET', token)).json().invitation
    assert.equal(await invites(), true)
    const id = randomUUID()
    const save = async (more: object) =>
      (await call('staff', 'PUT', `/v1/operator/plans/${id}`, { name: 'Starter', storageBytes: 9000, maxUploadBytes: null, ...more })).json().hideInvitation
    assert.equal(await save({}), false)
    await t.db.query('UPDATE quota SET plan_id = $1 WHERE scope_id = $2', [id, ama.S.split('/')[3]])
    assert.equal(await invites(), true)
    assert.equal(await save({ hideInvitation: true }), true)
    assert.equal(await save({}), true, 'left out: unchanged')
    assert.equal(await invites(), false)
  })
  test('counts against the daily ceiling for links', async () => {
    const small = await setup({ publicDailyBytes: 1 })
    try {
      const s = await small.as('p').scope()
      await small.db.query(`INSERT INTO usage_transfer (scope_id, day, kind, bytes) VALUES ($1, (now() AT TIME ZONE 'UTC')::date, 'links', 5)`, [s])
      const p = await small.db.query<{ id: string }>('SELECT principal_id AS id FROM scope_binding WHERE scope_id = $1', [s])
      const c = randomUUID(), f = randomUUID(), v = randomUUID(), d = randomUUID()
      await small.db.query(`INSERT INTO provider_account (id, adapter) VALUES ('memory', 'memory') ON CONFLICT DO NOTHING`)
      await small.db.query(`INSERT INTO entry (scope_id, id, kind, display_name, normalized_name, created_by) VALUES ($1, $2, 'file', 'a', 'a', $3)`, [s, f, p.rows[0]!.id])
      await small.db.query(`INSERT INTO content (scope_id, id, byte_length, sha256, verified_at) VALUES ($1, $2, 1, sha256('x'), now())`, [s, c])
      await small.db.query(`INSERT INTO placement (scope_id, content_id, account_id, locator, status, preferred, verified_at) VALUES ($1, $2, 'memory', 'content/x', 'verified', true, now())`, [s, c])
      await small.db.query(`INSERT INTO file_version (scope_id, id, file_id, sequence, content_id, created_by) VALUES ($1, $2, $3, 1, $4, $5)`, [s, v, f, c, p.rows[0]!.id])
      await small.db.query(`INSERT INTO delivery (scope_id, id, token, title, created_by, expires_at) VALUES ($1, $2, 'token-token-token-1', 'x', $3, now() + interval '1 day')`, [s, d, p.rows[0]!.id])
      await small.db.query(`INSERT INTO delivery_item (scope_id, delivery_id, position, file_id, version_id, name) VALUES ($1, $2, 0, $3, $4, 'a')`, [s, d, f, v])
      const get = (path: string) => small.app.inject({ method: 'GET', url: '/v1/links/delivery/token-token-token-1' + path })
      assert.equal((await get('')).statusCode, 200)
      for (const path of ['/zip', `/files/${v}`]) assert.deepEqual(code(await get(path)), [429, 'public_limit'])
    } finally {
      await small.close()
    }
  })
})

describe('files that may no longer be seen', () => {
  test('Trash takes a file out for good, and the last one ends the link', async () => {
    const me = await personal('bin')
    const folder = await me.folder('Box')
    const [a, b] = [await me.file('a.txt', folder), await me.file('b.txt')]
    const d = await me.send([folder, b.id])
    await me.trash(folder)
    const v = visitor()
    assert.deepEqual(await v.names(d.token), ['b.txt'])
    assert.equal((await v.go('GET', d.token, `/files/${a.versionId}`)).statusCode, 404)
    assert.deepEqual(unpack((await v.go('GET', d.token, '/zip')).rawPayload).map(([n]) => n), ['b.txt'])
    await me.ok('POST', `/items/${folder}/restore`, {}, await match(folder))
    assert.deepEqual(await v.names(d.token), ['b.txt'], 'a restore gives nothing back')
    const now = await me.ok('GET', `/deliveries/${d.id}`)
    assert.deepEqual([now.fileCount, now.files.map((f: { removedAt?: string }) => !!f.removedAt)], [1, [true, false]])
    await me.trash(b.id)
    assert.equal((await v.see(d.token)).statusCode, 404)
    assert.equal((await me.ok('GET', `/deliveries/${d.id}`)).state, 'ended')
  })

  test('the owner sees which files are out, and can take one out of everything', async () => {
    const ama = await personal('out-ama')
    const [a, b] = [await ama.file('a.txt'), await ama.file('b.txt')]
    const both = await ama.send([a.id, b.id])
    const alone = await ama.send([a.id])
    const other = await ama.send([b.id])
    assert.equal((await ama.ok('GET', `/items/${a.id}`)).deliveries, 2)
    const listed = async (id: string) => (await ama.ok('GET', `/deliveries?itemId=${id}`)).items.map((d: { id: string }) => d.id)
    assert.deepEqual(await listed(a.id), [alone.id, both.id])
    assert.equal((await call('out-kofi', 'DELETE', `${ama.S}/items/${a.id}/deliveries`)).statusCode, 404)
    await ama.ok('DELETE', `/items/${a.id}/deliveries`)
    assert.equal((await ama.ok('GET', `/items/${a.id}`)).deliveries, undefined)
    assert.deepEqual(await listed(a.id), [])
    assert.deepEqual(await listed(b.id), [other.id, both.id])
    assert.equal((await visitor().go('GET', alone.token)).statusCode, 404)
    const left = (await visitor().go('GET', both.token)).json()
    assert.deepEqual(left.files.map((f: { name: string }) => f.name), ['b.txt'])
  })
  test('sensitive files are never sent, and leave when they are marked', async () => {
    const me = await personal('private')
    const folder = await me.folder('Papers')
    const [pass, note] = [await me.file('passport.txt', folder), await me.file('note.txt', folder)]
    const early = await me.send([folder])
    const mark = async (id: string, kind: string | null) => me.ok('PUT', `/items/${id}/sensitivity`, { kind }, await match(id))
    await mark(pass.id, 'identity')
    const v = visitor()
    assert.deepEqual(await v.names(early.token), ['Papers/note.txt'])
    const mixed = await me.send([note.id, pass.id])
    assert.deepEqual([mixed.fileCount, mixed.leftOut], [1, [{ name: pass.name, reason: 'sensitive' }]])
    assert.deepEqual(code(await me.call('POST', '/deliveries', { items: [{ itemId: pass.id }], days: 7 })), [403, 'sensitive_item'])
    const sent = await me.send([folder])
    assert.deepEqual(sent.leftOut, [{ name: 'passport.txt', reason: 'sensitive' }])
    assert.deepEqual(await v.names(sent.token), ['Papers/note.txt'])
    await mark(pass.id, null)
    assert.deepEqual(await v.names(early.token), ['Papers/note.txt'], 'taking the mark off gives nothing back')
    await mark(folder, 'legal')
    assert.equal((await v.see(sent.token)).statusCode, 404)
    assert.deepEqual(code(await me.call('POST', '/deliveries', { items: [{ itemId: folder }], days: 7 })), [403, 'sensitive_item'])
    // This holds if marking had missed one.
    await t.db.query('UPDATE delivery SET revoked_at = NULL WHERE id = $1', [sent.id])
    await t.db.query('UPDATE delivery_item SET removed_at = NULL WHERE delivery_id = $1', [sent.id])
    assert.equal((await v.see(sent.token)).statusCode, 404)
    assert.equal((await v.go('GET', sent.token, `/files/${note.versionId}`)).statusCode, 404)
  })

  test('a file that waits for its virus check or failed it does not open', async () => {
    const me = await personal('checks')
    const folder = await me.folder('In')
    const [a, b] = [await me.file('a.txt', folder), await me.file('b.txt', folder)]
    const d = await me.send([folder])
    const safety = (id: string, s: string) =>
      t.db.query(`UPDATE content SET safety = $2, safety_reason = CASE WHEN $2 = 'blocked' THEN 'malware' END WHERE id = (SELECT content_id FROM file_version WHERE id = $1)`, [id, s])
    await safety(a.versionId, 'blocked')
    const v = visitor()
    assert.deepEqual(await v.names(d.token), ['In/b.txt'])
    assert.deepEqual((await me.send([folder])).leftOut, [{ name: 'a.txt', reason: 'blocked' }])
    await safety(b.versionId, 'pending')
    assert.equal((await v.see(d.token)).statusCode, 404)
    assert.deepEqual(code(await me.call('POST', '/deliveries', { items: [{ itemId: b.id }], days: 7 })), [409, 'being_checked'])
    assert.deepEqual(code(await me.call('POST', '/deliveries', { items: [{ itemId: folder }], days: 7 })), [400, 'nothing_to_send'])
  })

  test('staff can block one file or the whole, from a report, and lift it', async () => {
    const me = await personal('reported')
    const [a, b] = [await me.file('a.txt', null, 'bad thing'), await me.file('b.txt')]
    const d = await me.send([a.id, b.id], { title: 'Free money' })
    const v = visitor('10.1.0.9')
    assert.equal((await v.go('POST', d.token, '/report', { reason: 'scam' })).statusCode, 201)
    assert.equal((await v.go('POST', d.token, '/report', { reason: 'malware', versionId: a.versionId, allowOpen: true })).statusCode, 201)
    assert.equal((await v.go('POST', d.token, '/report', { reason: 'scam', versionId: randomUUID() })).statusCode, 404)
    const reports = (await call('staff', 'GET', '/v1/operator/reports')).json().items as { id: string; kind: string; via: string; workspaceId: string }[]
    const mine = reports.filter((r) => me.S.endsWith(r.workspaceId))
    assert.deepEqual(mine.map((r) => [r.kind, r.via]).sort(), [['delivery', 'delivery'], ['file', 'delivery']])
    const about = async (kind: string) => (await call('staff', 'GET', `/v1/operator/reports/${mine.find((r) => r.kind === kind)!.id}`)).json()
    assert.equal((await about('delivery')).link, undefined, 'a private link only when the reporter passed it on')
    assert.equal((await about('file')).link, `delivery/${d.token}`)
    const block = async (kind: string, targetId: string) => {
      const r = await call('staff', 'POST', '/v1/operator/takedowns', { kind, workspaceId: mine[0]!.workspaceId, targetId, reason: 'scam', message: 'No' })
      assert.equal(r.statusCode, 201, r.body)
      return () => call('staff', 'POST', `/v1/operator/takedowns/${r.json().id}/lift`, {})
    }
    await block('file', a.id)
    assert.deepEqual(await v.names(d.token), ['b.txt'])
    assert.deepEqual(code(await me.call('POST', '/deliveries', { items: [{ itemId: a.id }], days: 7 })), [403, 'taken_down'])
    const lift = await block('delivery', d.id)
    for (const path of ['', '/zip', `/files/${b.versionId}`]) assert.equal((await v.go('GET', d.token, path)).statusCode, 404)
    assert.equal((await me.ok('GET', `/deliveries/${d.id}`)).takenDown.message, 'No')
    assert.deepEqual(code(await me.call('PATCH', `/deliveries/${d.id}`, { title: 'x' })), [403, 'taken_down'])
    assert.equal((await call('staff', 'GET', `/v1/operator/lookup?id=${d.token}`)).json().place.kind, 'delivery')
    assert.equal((await lift()).statusCode, 204)
    assert.deepEqual(await v.names(d.token), ['b.txt'])
    await t.db.query(`UPDATE storage_scope SET state = 'suspended' WHERE id = $1`, [mine[0]!.workspaceId])
    assert.equal((await v.see(d.token)).statusCode, 404)
  })
})

test('in a team: its rule on sharing, its departments, and people who leave', async () => {
  const boss = at('boss', `/v1/scopes/${(await call('boss', 'POST', '/v1/team/workspace')).json().workspace.scopeId}`)
  const ids: Record<string, string> = {}
  for (const p of ['clerk', 'other']) {
    ids[p] = (await call(p, 'GET', '/v1/me')).json().principalId
    await call(p, 'GET', '/v1/team')
    await boss.ok('PUT', `/team/members/${ids[p]}`, { access: 'editor' })
  }
  const [clerk, other] = [at('clerk', boss.S), at('other', boss.S)]
  const f = await clerk.file('open.txt')
  await boss.ok('PATCH', '/team', { outsideSharing: 'managers' })
  assert.deepEqual(code(await clerk.call('POST', '/deliveries', { items: [{ itemId: f.id }], days: 7 })), [403, 'sharing_restricted'])
  const byBoss = await boss.send([f.id])
  assert.equal((await clerk.call('PATCH', `/deliveries/${byBoss.id}`, { days: 30 })).statusCode, 403)
  await boss.ok('PATCH', '/team', { outsideSharing: 'editors' })

  // A department: its files, and what was sent of them, are not there for a colleague outside it.
  const dep = (await boss.ok('POST', '/departments', { name: 'Finance', members: [{ id: ids.clerk, access: 'editor' }] })).folderId as string
  const pay = await clerk.file('pay.txt', dep)
  assert.equal((await other.call('POST', '/deliveries', { items: [{ itemId: pay.id }], days: 7 })).statusCode, 404)
  const secret = await clerk.send([pay.id, f.id], { title: 'Salaries' })
  assert.ok(!(await other.call('GET', '/deliveries')).body.includes('Salaries'))
  for (const [method, body] of [['GET'], ['PATCH', { title: 'x' }], ['DELETE']] as [Method, object?][])
    assert.equal((await other.call(method, `/deliveries/${secret.id}`, body)).statusCode, 404)

  // Moving a file into the department closes it to who is outside, and to what they sent.
  const loose = await other.file('loose.txt')
  const theirs = await other.send([loose.id, f.id])
  await boss.ok('PATCH', `/items/${loose.id}`, { parentId: dep }, await match(loose.id))
  const v = visitor()
  assert.deepEqual(await v.names(theirs.token), ['open.txt'])
  assert.deepEqual(await v.names(secret.token), ['pay.txt', 'open.txt'])

  // A viewer changes nothing.
  await boss.ok('PUT', `/team/members/${ids.other}`, { access: 'viewer' })
  assert.equal((await other.call('DELETE', `/deliveries/${byBoss.id}`)).statusCode, 404)
  await boss.ok('PUT', `/team/members/${ids.clerk}`, { access: 'none' })
  assert.equal(await v.names(secret.token), 404)
  assert.deepEqual(await v.names(byBoss.token), ['open.txt'])
})

describe('the ZIP', () => {
  const pack = async (files: { path: string; data: Buffer }[], pieces = 1000) => {
    const list = files.map((f) => ({ path: f.path, bytes: f.data.length, modified: new Date('2026-12-28T10:20:30Z') }))
    const cut = (b: Buffer) => Readable.from((function* () { for (let i = 0; i < b.length; i += pieces) yield b.subarray(i, i + pieces) })())
    const out: Buffer[] = []
    for await (const b of zip(list, async (i) => cut(files[i]!.data))) out.push(b)
    const all = Buffer.concat(out)
    assert.equal(all.length, zipSize(list))
    return all
  }
  test('opens in ordinary programs, whatever the sizes and names', async () => {
    const data = (n: number) => Buffer.from(Uint8Array.from({ length: n }, (_, i) => (i * 7) % 251))
    const files = [0, 1, 65534, 65535, 65536, 131070, 200_000].map((n) => ({ path: `Kofi’s Ɛ/${n}.bin`, data: data(n) }))
    assert.deepEqual(unpack(await pack(files, 4096)), files.map((f) => [f.path, f.data.toString('latin1')]))
    assert.deepEqual(unpack(await pack(files, 65_535)).length, files.length)
  })
  test('breaks off rather than give a file that is not what was recorded', async () => {
    for (const real of [3, 5]) {
      const all = async () => {
        for await (const _ of zip([{ path: 'a', bytes: 4, modified: new Date() }], async () => Readable.from([Buffer.alloc(real)]))) void _
      }
      await assert.rejects(all, /longer|shorter/)
    }
  })
  test('counts right past 4 GB', () => {
    const big = 5 * 1024 ** 3
    const one = zipSize([{ path: 'a', bytes: big, modified: new Date() }])
    assert.equal(one, 30 + 1 + 20 + big + 5 * Math.ceil(big / 65535) + 24 + (46 + 1 + 20) + 76 + 22)
  })
})
