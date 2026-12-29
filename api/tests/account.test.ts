import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import { CLOSING_DAYS } from '../../app/legal/details.ts'
import { closeDueAccounts, startClosing } from '../src/account.ts'
import { ACCOUNT_CLOSING_DAYS } from '../src/config.ts'
import { relayEmails, type Mail } from '../src/email.ts'
import { placeHold, releaseHold } from '../src/holds.ts'
import { removeWithdrawnPublic } from '../src/media-addresses.ts'
import { expireUploads } from '../src/routes/uploads.ts'
import { setup, type MemoryStore } from './helpers.ts'

let s: Awaited<ReturnType<typeof setup>>
before(async () => {
  s = await setup({ operators: ['jane'], devTeams: [{ id: 'org-1', name: 'Harbour', members: { olu: 'owner', tola: 'administrator' } }] })
})
after(() => s.close())

type Method = 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE'
const send = (person: string, method: Method, url: string, payload?: object, headers: Record<string, string> = {}) =>
  s.app.inject({
    method,
    url: '/v1' + url,
    headers: { 'x-dev-person': person, ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}), ...headers },
    ...(payload ? { payload } : {}),
  })
const visit = (url: string) => s.app.inject({ method: 'GET', url: '/v1/links/' + url })
const idOf = async (person: string) => (await send(person, 'GET', '/me')).json().principalId as string

async function addFile(person: string, text: string, scope?: string) {
  scope ??= await s.as(person).scope()
  const body = Buffer.from(text)
  const u = (await send(person, 'POST', `/scopes/${scope}/uploads`, { name: `${text}.txt`, parentId: null, bytes: body.length })).json()
  const sha256 = createHash('sha256').update(body).digest('hex')
  await s.app.inject({
    method: 'PUT',
    url: `/v1/scopes/${scope}/uploads/${u.id}/parts/1`,
    headers: { 'x-dev-person': person, 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' },
    payload: body,
  })
  const done = await send(person, 'POST', `/scopes/${scope}/uploads/${u.id}/complete`, { parts: [{ index: 1, bytes: body.length, sha256 }] })
  assert.equal(done.json().stage, 'ready', done.body)
  return { scope, id: u.fileId as string, version: done.json().versionId as string, item: `/scopes/${scope}/items/${u.fileId}` }
}
const read = (person: string, f: { item: string; version: string }) => send(person, 'GET', `${f.item}/versions/${f.version}/content`)
const publish = async (person: string, f: { item: string; version: string }) =>
  (await send(person, 'PUT', `${f.item}/publication`, { versionId: f.version })).json().id as string
const share = async (person: string, f: { item: string; version: string }, to: string) => {
  const { revision } = (await send(person, 'GET', f.item)).json()
  const r = await send(person, 'POST', `${f.item}/grants`, { principalId: await idOf(to), versionId: f.version, role: 'downloader' }, { 'if-match': `"${revision}"` })
  assert.ok(r.statusCode < 300, r.body)
}
const sharedWith = async (person: string) => (await send(person, 'GET', '/shared')).json().items.length as number
const close = async (person: string) => {
  const r = await send(person, 'PUT', '/account/closing')
  assert.equal(r.statusCode, 200, r.body)
  return r.json()
}
const timePasses = (id: string) => s.db.query(`UPDATE account_closing SET closes_at = now() - interval '1 minute' WHERE principal_id = $1`, [id])
/** Every row of every table, as text. */
async function everything() {
  const tables = await s.db.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`)
  const out: string[] = []
  for (const { t } of tables.rows)
    for (const r of (await s.db.query<{ x: string }>(`SELECT x::text FROM ${t} x`)).rows) out.push(`${t}: ${r.x}`)
  return out
}

test('closing waits 30 days: the owner can read and leave, nobody else gets in, and nothing changes', async () => {
  const f = await addFile('ama', 'letter')
  const token = await publish('ama', f)
  await share('ama', f, 'kofi')
  assert.deepEqual([(await visit(token)).statusCode, await sharedWith('kofi')], [200, 1])

  const before = (await send('ama', 'GET', '/account')).json()
  assert.deepEqual([before.waitDays, before.files, before.closing], [30, 1, undefined])
  const c = await close('ama')
  assert.equal(Math.round((Date.parse(c.closing.closesAt) - Date.parse(c.closing.requestedAt)) / 86400_000), 30)
  assert.deepEqual((await close('ama')).closing, c.closing, 'asking again keeps the date')

  assert.equal((await read('ama', f)).body, 'letter')
  assert.equal((await send('ama', 'GET', '/scopes')).json()[0].closesAt, c.closing.closesAt)
  for (const r of [
    await send('ama', 'POST', `/scopes/${f.scope}/folders`, { name: 'New', parentId: null }),
    await send('ama', 'POST', `${f.item}/trash`, undefined, { 'if-match': '"1"' }),
    await send('ama', 'POST', '/apps', { name: 'Late', accessLobbyId: randomUUID() }),
  ])
    assert.ok(['account_closing', 'apps_closed'].includes(r.json().code), r.body)
  assert.deepEqual([(await visit(token)).statusCode, await sharedWith('kofi')], [404, 0])

  // Not due: the timed work leaves it alone.
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 0)

  const kept = await send('ama', 'DELETE', '/account/closing')
  assert.equal(kept.json().closing, undefined)
  assert.deepEqual([(await visit(token)).statusCode, await sharedWith('kofi')], [200, 1], 'sharing is back')
  assert.equal((await send('ama', 'POST', `/scopes/${f.scope}/folders`, { name: 'New', parentId: null })).statusCode, 201)
  assert.equal((await send('ama', 'DELETE', '/account/closing')).statusCode, 200, 'keeping twice is harmless')
})

test('one person cannot see or change another one’s closing', async () => {
  await close('efua')
  assert.equal((await send('yaw', 'GET', '/account')).json().closing, undefined)
  await send('yaw', 'DELETE', '/account/closing')
  assert.ok((await send('efua', 'GET', '/account')).json().closing)
  assert.equal((await s.app.inject({ method: 'PUT', url: '/v1/account/closing' })).statusCode, 401)
  await send('efua', 'DELETE', '/account/closing')
})

test('when the time is over the files, the names and the access are gone, and team files stay', async () => {
  await send('olu', 'POST', '/team/workspace')
  await send('tola', 'GET', '/team')
  const team = (await send('tola', 'GET', '/scopes')).json().find((x: { kind: string }) => x.kind === 'organization').id as string
  const teamFile = await addFile('tola', 'team-report', team)
  const f = await addFile('tola', 'private-diary')
  const other = await addFile('kofi', 'from-kofi')
  await share('kofi', other, 'tola')
  await share('tola', f, 'kofi')
  const token = await publish('tola', f)
  await s.db.query(`INSERT INTO public_page (token, scope_id, title) VALUES ($1, $2, 'My-page-title')`, [token, f.scope])
  assert.equal((await send('tola', 'POST', `${f.item}/invites`, { email: 'nana@example.com', versionId: f.version })).statusCode, 201)
  await send('tola', 'POST', `/scopes/${f.scope}/folders`, { name: 'Secret-plans', parentId: null })
  const sent = (await send('tola', 'POST', `/scopes/${f.scope}/deliveries`, { items: [{ itemId: f.id }], days: 7 })).json().id as string
  const page = await send('tola', 'POST', `/scopes/${f.scope}/client-pages`, { name: 'Client-name', sender: 'Sender-name', days: 90, items: [{ kind: 'delivery', id: sent }] })
  assert.equal(page.statusCode, 201, page.body)
  const client = 'client/' + (page.json().token as string)
  await send('tola', 'POST', `/scopes/${f.scope}/uploads`, { name: 'half-sent', parentId: null, bytes: 5 })
  await s.db.query(`UPDATE principal SET display_name = 'Tola Unique' WHERE id = $1`, [await idOf('tola')])
  await s.db.query(`INSERT INTO identity_link (principal_id, issuer, subject) VALUES ($1, 'i', 'tola-subject')`, [await idOf('tola')])
  const id = await idOf('tola')
  const digest = createHash('sha256').update('private-diary').digest('hex')
  const bytesBefore = (s.store as MemoryStore).keys().length
  const tracesIn = (all: string[]) =>
    all.filter((l) => /private-diary|My-page-title|Tola Unique|dev:tola|tola-subject|nana@|Secret-plans|Client-name|Sender-name|half-sent/.test(l) || l.includes(digest))
  assert.ok(tracesIn(await everything()).length > 8, 'there is something to delete')

  assert.equal((await visit(client)).statusCode, 200)
  const c = await close('tola')
  assert.equal((await visit(client)).statusCode, 404, 'the client page closes at once')
  assert.deepEqual(c.teams, [{ name: 'Harbour' }])
  assert.equal((await read('tola', teamFile)).statusCode, 200, 'the team stays open until the day')
  await timePasses(id)
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 0, 'the unfinished upload has to go first')
  await expireUploads(s.db, s.store)
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 1)
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 0, 'and it is done once')

  assert.deepEqual(tracesIn(await everything()), [])
  assert.equal((s.store as MemoryStore).keys().length, bytesBefore - 1)
  assert.equal(await sharedWith('kofi'), 1, 'only what ama shared is left')

  // The team keeps the file, without the name.
  assert.equal((await read('olu', teamFile)).body, 'team-report')
  assert.equal((await send('olu', 'GET', teamFile.item)).json().addedBy?.name, '')
  assert.equal((await send('olu', 'GET', `/scopes/${team}/team`)).json().members.length, 1)

  // Signing in again is a new, empty account.
  assert.notEqual(await idOf('tola'), id)
  assert.equal((await send('tola', 'GET', '/account')).json().files, 0)
  assert.equal(await sharedWith('tola'), 0)
})

test('a file that must be kept stays closed to everyone until that ends', async () => {
  const held = await addFile('esi', 'evidence')
  const reported = await addFile('esi', 'reported')
  const free = await addFile('esi', 'free')
  const token = await publish('esi', reported)
  await s.app.inject({ method: 'POST', url: `/v1/links/${token}/report`, payload: { reason: 'scam' } })
  const id = await idOf('esi')
  const staff = await idOf('jane')
  const hold = await s.db.tx((q) => placeHold(q, { scopeId: held.scope, fileId: held.id, kind: 'legal_hold', reason: 'Case 7', actorId: staff }))
  await close('esi')
  await timePasses(id)
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 0)
  const states = async () =>
    Object.fromEntries((await s.db.query<{ id: string; state: string }>('SELECT id, state FROM entry WHERE scope_id = $1', [held.scope])).rows.map((e) => [e.id, e.state]))
  assert.deepEqual(await states(), { [held.id]: 'active', [reported.id]: 'active', [free.id]: 'purged' })
  assert.deepEqual([(await visit(token)).statusCode, (await read('esi', held)).statusCode], [404, 404])

  await s.db.tx((q) => releaseHold(q, held.scope, hold.id, staff, 'Case closed'))
  await s.db.query(`UPDATE abuse_report SET state = 'closed', outcome = 'no_action', closed_at = now()`)
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 1)
  assert.deepEqual(Object.values(await states()), ['purged', 'purged', 'purged'])
})

test('staff suspending and lifting does not undo a closing, and keeping does not undo a suspension', async () => {
  const f = await addFile('abena', 'x')
  const state = async () => (await s.db.query<{ state: string }>('SELECT state FROM storage_scope WHERE id = $1', [f.scope])).rows[0]!.state
  const block = async () =>
    (await send('jane', 'POST', '/operator/takedowns', { kind: 'workspace', workspaceId: f.scope, targetId: f.scope, reason: 'scam', message: 'Scam.' })).json().id
  await close('abena')
  const first = await block()
  await send('jane', 'POST', `/operator/takedowns/${first}/lift`, {})
  assert.equal(await state(), 'closing')
  const second = await block()
  await send('abena', 'DELETE', '/account/closing')
  assert.equal(await state(), 'suspended')

  // Closed while suspended: the files wait for the staff's decision.
  await close('abena')
  await timePasses(await idOf('abena'))
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 0)
  assert.deepEqual([await state(), (await s.db.query(`SELECT 1 FROM entry WHERE scope_id = $1 AND state = 'active'`, [f.scope])).rowCount], ['closed', 1])
  await send('jane', 'POST', `/operator/takedowns/${second}/lift`, {})
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 1)
  assert.equal(await state(), 'closed')
})

test('an account comes back closed when a backup brings it back', async () => {
  const f = await addFile('kojo', 'old-secret')
  const id = await idOf('kojo')
  // What a restore leaves: the rows of before, and the person disabled (deploy/backup/backup.sh).
  await s.db.query(`UPDATE principal SET status = 'disabled' WHERE id = $1`, [id])
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 1)
  assert.deepEqual((await everything()).filter((l) => /old-secret|dev:kojo/.test(l)), [])
  assert.notEqual(await idOf('kojo'), id)
  assert.equal((await read('kojo', f)).statusCode, 404)
})

test('a copy to the person’s own storage finishes before the account closes', async () => {
  const f = await addFile('akua', 'takeaway')
  const id = await idOf('akua')
  await close('akua')
  await timePasses(id)
  await s.db.query(`INSERT INTO export_job (scope_id, created_by, selection, target) VALUES ($1, $2, '{}', '{}')`, [f.scope, id])
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 0)
  assert.equal((await read('akua', f)).statusCode, 200)
  await s.db.query(`UPDATE export_job SET state = 'done' WHERE scope_id = $1`, [f.scope])
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 1)
})

test('an app must be off first; then its storage goes with the account', async () => {
  const dev = await setup({ appDevelopers: '*' })
  try {
    const go = (method: Method, url: string, payload?: object) =>
      dev.app.inject({ method, url: '/v1' + url, headers: { 'x-dev-person': 'dede' }, ...(payload ? { payload } : {}) })
    const accessLobbyId = randomUUID()
    const app = (await go('POST', '/apps', { name: 'Tools-app', accessLobbyId })).json()
    const refused = await go('PUT', '/account/closing')
    assert.deepEqual([refused.statusCode, refused.json().code], [409, 'apps_on'])
    await go('PATCH', `/apps/${app.id}`, { state: 'off' })
    const appScope = (await dev.db.query<{ id: string }>(`SELECT id FROM storage_scope WHERE label = 'Tools-app'`)).rows[0]!.id
    await dev.db.query(`INSERT INTO media_key (kid, app_scope) VALUES ('app.' || $1::text || '.1', $1::uuid)`, [appScope])
    await dev.db.query(`INSERT INTO media_profile (name, kind, owner_scope) VALUES ('tools', 'clip', $1)`, [appScope])
    assert.equal((await go('PUT', '/account/closing')).json().apps[0].name, 'Tools-app')
    assert.equal((await go('POST', '/apps', { name: 'More', accessLobbyId: randomUUID() })).json().code, 'account_closing')
    assert.equal((await go('PATCH', `/apps/${app.id}`, { state: 'on' })).json().code, 'account_closing')
    await dev.db.query(`UPDATE account_closing SET closes_at = now()`)
    assert.equal(await closeDueAccounts(dev.db, dev.store, dev.config), 1)
    assert.equal((await dev.db.query(`SELECT 1 FROM storage_scope WHERE label = 'Tools-app' OR state <> 'closed'`)).rowCount, 0)
    assert.equal((await dev.db.query(`SELECT 1 FROM media_key WHERE revoked_at IS NULL`)).rowCount, 0)
    assert.equal((await dev.db.query(`SELECT 1 FROM media_profile WHERE name = 'tools'`)).rowCount, 0)
    // The new account may connect the same app.
    assert.equal((await go('POST', '/apps', { name: 'Again', accessLobbyId })).statusCode, 201)
  } finally {
    await dev.close()
  }
})

test('media addresses stop at once, come back unless they were public, and leave nothing behind', async () => {
  const f = await addFile('adwoa', 'photo')
  const id = await idOf('adwoa')
  const name = randomUUID()
  await s.db.query(
    `INSERT INTO media_public (name, scope_id, file_id, rendition_id, variant, media_type, ext, byte_length, sha256, account_id, locator)
     SELECT $1, $2, $3, gen_random_uuid(), 'w360', 'image/webp', 'webp', 4, '\\x00', id, 'public/x.webp' FROM provider_account LIMIT 1`,
    [name, f.scope, f.id],
  )
  const refused = async () =>
    (await s.db.query<{ key: string }>('SELECT key FROM media_withdrawal WHERE key = ANY($1) ORDER BY key', [[`w:${f.scope}`, `w:p/${name}`]])).rows.map((r) => r.key)
  await close('adwoa')
  assert.equal((await refused()).length, 2)
  await send('adwoa', 'DELETE', '/account/closing')
  assert.deepEqual(await refused(), [`w:p/${name}`])

  await close('adwoa')
  // Staff blocking and letting go in between does not open the addresses again.
  const block = (await send('jane', 'POST', '/operator/takedowns', { kind: 'workspace', workspaceId: f.scope, targetId: f.scope, reason: 'scam', message: 'Scam.' })).json().id
  await send('jane', 'POST', `/operator/takedowns/${block}/lift`, {})
  assert.equal((await refused()).length, 2)
  await timePasses(id)
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 0, 'the public copy goes first')
  await removeWithdrawnPublic(s.db, s.store)
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 1)
  assert.equal((await s.db.query('SELECT 1 FROM media_public WHERE scope_id = $1', [f.scope])).rowCount, 0)
})

test('a shared folder closes with the account, for editors too, and requests for access go', async () => {
  const scope = await s.as('adjoa').scope()
  const folder = (await send('adjoa', 'POST', `/scopes/${scope}/folders`, { name: 'Together', parentId: null })).json()
  const at = `/scopes/${scope}/items/${folder.id}`
  const g = await send('adjoa', 'POST', `${at}/grants`, { principalId: await idOf('yaw'), role: 'editor' }, { 'if-match': `"${folder.revision}"` })
  assert.ok(g.statusCode < 300, g.body)
  const shared = `/shared/${g.json().id}`
  assert.equal((await send('yaw', 'POST', `${shared}/folders`, { name: 'From yaw', parentId: null })).statusCode, 201)
  // One person asked for something here, and the owner asked somewhere else.
  const other = await addFile('kofi', 'kofi-file')
  for (const [asker, where, item] of [
    ['yaw', scope, folder.id],
    ['adjoa', other.scope, other.id],
  ])
    await s.db.query(`INSERT INTO access_request (scope_id, item_id, principal_id, email, role, message) VALUES ($1, $2, $3, 'ask@example.com', 'viewer', 'Please')`, [
      where,
      item,
      await idOf(asker!),
    ])
  await s.db.query('INSERT INTO share_cut (scope_id, grant_id, entry_id) VALUES ($1, $2, $3)', [scope, g.json().id, folder.id])

  await close('adjoa')
  assert.equal((await send('yaw', 'GET', `${shared}/items`)).statusCode, 404)
  assert.equal((await send('yaw', 'POST', `${shared}/folders`, { name: 'Late', parentId: null })).statusCode, 404)
  await send('adjoa', 'DELETE', '/account/closing')
  assert.equal((await send('yaw', 'GET', `${shared}/items`)).json().items.length, 1, 'back when the account is kept')

  await close('adjoa')
  await timePasses(await idOf('adjoa'))
  assert.equal(await closeDueAccounts(s.db, s.store, s.config), 1)
  assert.deepEqual((await everything()).filter((l) => /ask@example|Together|From yaw|^share_cut/.test(l)), [])
})

test('with email on, the person is told when it starts and when it is over, and the address goes with the last message', async () => {
  const m = await setup({ email: { host: 'smtp.test', port: 587, tls: 'starttls', user: '', password: '', from: 'DonLoft <a@donloft.test>' }, siteUrl: 'https://donloft.test' })
  try {
    const go = async (person: string, method: Method, url: string) => (await m.app.inject({ method, url: '/v1' + url, headers: { 'x-dev-person': person } })).json()
    const box: Mail[] = []
    const relay = async (send = async (x: Mail) => void box.push(x)) => {
      await m.db.query('UPDATE email_message SET next_attempt_at = now()')
      return relayEmails(m.db, send, 'https://donloft.test')
    }
    const rows = async () => (await m.db.query(`SELECT 1 FROM email_message UNION ALL SELECT 1 FROM account_closing WHERE email IS NOT NULL`)).rowCount
    const due = async () => {
      await m.db.query(`UPDATE account_closing SET closes_at = now() - interval '1 minute'`)
      return closeDueAccounts(m.db, m.store, m.config)
    }

    const { closing } = await go('ama', 'PUT', '/account/closing')
    await go('ama', 'PUT', '/account/closing')
    assert.deepEqual(await relay(), { sent: 1, failed: 0 }, 'asking twice sends one message')
    const day = new Date(closing.closesAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    assert.deepEqual([box[0]!.to, box[0]!.subject], ['ama@example.com', `Your DonLoft account closes on ${day}`])
    assert.match(box[0]!.text, /Keep my account[^]*https:\/\/donloft\.test\/#home/)

    // Kept before the message left: nothing is sent, and nothing at the end.
    await go('kofi', 'PUT', '/account/closing')
    await go('kofi', 'DELETE', '/account/closing')
    assert.deepEqual(await relay(), { sent: 0, failed: 0 })

    const { principalId } = await go('ama', 'GET', '/me')
    assert.equal(await due(), 1)
    const down = async () => Promise.reject(Object.assign(new Error('down'), { code: 'ECONNECTION' }))
    assert.deepEqual(await relay(down), { sent: 0, failed: 1 })
    await closeDueAccounts(m.db, m.store, m.config)
    assert.deepEqual(await relay(), { sent: 1, failed: 0 }, 'the last message outlives the account until it is sent')
    assert.deepEqual([box.length, box[1]!.to, box[1]!.subject], [2, 'ama@example.com', 'Your DonLoft account has closed'])
    await m.db.query(`DELETE FROM email_message WHERE state = 'cancelled'`)
    assert.equal(await rows(), 0, 'no address is left')

    // A backup from the waiting time brings the row back; they were told already.
    await m.db.query(`UPDATE account_closing SET closed_at = NULL, finished_at = NULL, email = 'ama@example.com' WHERE principal_id = $1`, [principalId])
    assert.equal(await due(), 1)
    assert.deepEqual([(await relay()).sent, await rows()], [0, 0])

    // Staff close it for someone: the address of their newest session.
    const efua = (await go('efua', 'GET', '/me')).principalId as string
    await m.db.query(
      `INSERT INTO browser_session (token_digest, principal_id, issuer, subject, csrf_token, expires_at, verified_email) VALUES (decode(repeat('01', 32), 'hex'), $1, 'i', 's', 'c', now(), 'efua@home.example')`,
      [efua],
    )
    await m.db.tx((q) => startClosing(q, m.config, efua, { actorId: null }))
    await relay()
    assert.equal(box[2]!.to, 'efua@home.example')
  } finally {
    await m.close()
  }
})

test('with email off no address is kept', async () => {
  await close('araba')
  const r = await s.db.query<{ email: string | null }>('SELECT email FROM account_closing WHERE principal_id = $1', [await idOf('araba')])
  assert.deepEqual(r.rows, [{ email: null }])
  assert.equal((await s.db.query(`SELECT 1 FROM email_message WHERE kind LIKE 'account_%'`)).rowCount, 0)
  await send('araba', 'DELETE', '/account/closing')
})

/** Tables that closing an account leaves alone, and why. */
const STAYS: Record<string, string> = {
  comment_message: 'gone with the thread; on team files it belongs to the team, and the name is gone',
  content_text: 'words go with the file (src/routes/lifecycle.ts), and within ten minutes in any case (src/text-index.ts)',
  event_feed: 'a number',
  file_hold: 'why a file was kept has to stay explainable',
  outbox: 'IDs only, deleted after 30 days',
  processing_job: 'IDs only',
  rendition: 'deleted with its file by the job remove-orphan-renditions',
  running_cost: 'bills of the operators',
  scan_job: 'IDs only',
  share_reach: 'a view',
  storage_damage: 'IDs only, gone with the stored copy',
  storage_problem: 'IDs only',
  storage_repair: 'IDs only, so that repairs stay explainable',
  storage_rule: 'written by the operators',
  usage_processing: 'amounts, for the bills',
  usage_transfer: 'amounts, for the bills',
  webhook_delivery: 'gone with the webhook',
  withdrawal: 'IDs only',
}

test('the draft terms name the same number of days as the server', () => {
  assert.equal(CLOSING_DAYS, ACCOUNT_CLOSING_DAYS)
})

test('every table that belongs to a person or a workspace is known to closing an account', async () => {
  const r = await s.db.query<{ t: string }>(
    `SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE table_schema = current_schema()
       AND (column_name ~ '(scope_id|_scope|principal_id|actor_id|created_by|added_by|owner_id|_by)$') ORDER BY 1`,
  )
  const code = (await Promise.all(['account', 'teams', 'routes/lifecycle', 'routes/uploads', 'cleanup'].map((f) => readFile(new URL(`../src/${f}.ts`, import.meta.url), 'utf8')))).join('\n')
  const unknown = r.rows.map((x) => x.t).filter((t) => !new RegExp(`\\b${t}\\b`).test(code) && !(t in STAYS))
  assert.deepEqual(unknown, [], 'clear it in src/account.ts, or say here why it can stay')
})
