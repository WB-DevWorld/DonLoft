import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createServer, type Socket } from 'node:net'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import { loadConfig, type EmailConfig } from '../src/config.ts'
import { compose, normalizeEmail, relayEmails, senderName, smtpSender, type Mail } from '../src/email.ts'
import { setup } from './helpers.ts'

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
const smtp: EmailConfig = { host: 'smtp.test', port: 587, tls: 'starttls', user: '', password: '', from: 'DonLoft <hello@donloft.test>' }
type T = Awaited<ReturnType<typeof setup>>
type Row = Record<string, any>

function person(t: T, name: string) {
  let scope = ''
  const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, extra: Record<string, string> = {}) =>
    t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': name, 'idempotency-key': randomUUID(), ...extra } })
  const p = {
    req,
    scope: async () => (scope ||= ((await req('GET', '/v1/scopes')).json() as Row[])[0]!.id as string),
    id: async () => (await req('GET', '/v1/me')).json().principalId as string,
    at: async (id: string, path = '') => `/v1/scopes/${await p.scope()}/items/${id}${path}`,
    item: async (id: string) => (await req('GET', await p.at(id))).json() as Row,
    folder: async (title: string) => (await req('POST', `/v1/scopes/${await p.scope()}/folders`, { name: title, parentId: null })).json() as Row,
    async file(title: string, text: string, parentId: string | null = null): Promise<Row> {
      const s = await p.scope()
      const data = Buffer.from(text)
      const up = (await req('POST', `/v1/scopes/${s}/uploads`, { name: title, parentId, bytes: data.length })).json()
      await req('PUT', `/v1/scopes/${s}/uploads/${up.id}/parts/1`, data, { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) })
      const done = (await req('POST', `/v1/scopes/${s}/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sha(data) }] })).json()
      return p.item(done.fileId)
    },
    share: async (f: Row, principalId: string) =>
      (await req('POST', await p.at(f.id, '/grants'), { principalId, versionId: f.versionId, role: 'downloader' }, { 'if-match': `"${f.revision}"` })).json() as Row,
    move: async (id: string, verb: 'trash' | 'restore') => {
      const url = await p.at(id)
      const revision = (await t.db.query<{ revision: number }>('SELECT revision FROM entry WHERE id = $1', [id])).rows[0]!.revision
      const r = await req('POST', `${url}/${verb}`, undefined, { 'if-match': `"${revision}"` })
      assert.equal(r.statusCode, 200, r.body)
      return r.json() as Row
    },
    shared: async () => ((await req('GET', '/v1/shared')).json().items as Row[]).map((x) => x.name),
    ended: async (id: string) => (await req('GET', await p.at(id, '/ended-sharing'))).json().items as Row[],
  }
  return p
}

let t: T
before(async () => {
  t = await setup({ partSize: 1024 })
})
after(() => t.close())

describe('restoring from Trash', () => {
  test('a restored file belongs to its owner only, and lists what it was shared as', async () => {
    const ama = person(t, 'ama')
    const kofi = person(t, 'kofi')
    const folder = await ama.folder('Campaign')
    const file = await ama.file('poster.txt', 'poster', folder.id)
    const access = await ama.share(file, await kofi.id())
    const invite = (await ama.req('POST', await ama.at(file.id, '/invites'), { versionId: file.versionId, email: 'efua@example.com' })).json()
    const review = (await ama.req('PUT', await ama.at(file.id, '/review-link'), { mode: 'latest', days: 7 })).json()
    const page = (await ama.req('PUT', await ama.at(file.id, '/publication'), { versionId: file.versionId })).json()
    const s = await ama.scope()
    const pins = [{ itemId: file.id, versionId: file.versionId, name: 'poster.txt' }]
    const gallery = (await ama.req('PUT', `/v1/scopes/${s}/collections/${randomUUID()}`, { published: { title: 'Lookbook', pins } })).json()
    const request = (
      await ama.req('PUT', `/v1/scopes/${s}/requests/${randomUUID()}`, {
        title: 'Photos',
        folderId: folder.id,
        expiresAt: new Date(Date.now() + 86400_000).toISOString(),
      })
    ).json()

    await ama.move(folder.id, 'trash')
    await ama.move(folder.id, 'restore')

    assert.deepEqual(await kofi.shared(), [])
    assert.equal((await kofi.req('GET', `/v1/shared/${access.id}/content`)).statusCode, 404)
    assert.equal((await person(t, 'efua').req('POST', '/v1/invites/claim', { token: invite.token })).statusCode, 404)
    for (const link of [review.token, page.id, `gallery/${gallery.published.token}`, `drop/${request.token}`])
      assert.equal((await t.app.inject({ url: `/v1/links/${link}` })).statusCode, 404, link)
    const c = (await ama.req('GET', `/v1/scopes/${s}/collections`)).json().items[0]
    assert.deepEqual([c.published, c.draft], [undefined, { title: 'Lookbook', description: '', pins: [] }])
    assert.equal((await ama.item(file.id)).sharedWith, undefined)

    const ended = await ama.ended(folder.id)
    assert.deepEqual(
      ended.map((x) => [x.fileName, x.kind, x.label]),
      [
        ['Campaign', 'request', 'Photos'],
        ['poster.txt', 'collection', 'Lookbook'],
        ['poster.txt', 'invite', 'efua@example.com'],
        ['poster.txt', 'person', 'kofi'],
        ['poster.txt', 'public', 'poster.txt'],
        ['poster.txt', 'review', 'poster.txt'],
      ],
    )
    // Sharing again is a choice, and takes that person off the list.
    const was = ended.find((x) => x.kind === 'person')!
    await ama.share({ ...(await ama.item(file.id)), versionId: was.versionId }, was.principalId)
    assert.deepEqual(await kofi.shared(), ['poster.txt'])
    assert.equal((await ama.ended(file.id)).some((x) => x.kind === 'person'), false)

    assert.equal((await kofi.req('GET', await ama.at(file.id, '/ended-sharing'))).statusCode, 404, 'only its own workspace')
    assert.equal((await ama.req('DELETE', await ama.at(folder.id, '/ended-sharing'))).statusCode, 204)
    assert.deepEqual(await ama.ended(folder.id), [])
  })

  test('a gallery keeps its other files, and a request can be closed after its folder is gone', async () => {
    const ama = person(t, 'ama2')
    const [a, b] = [await ama.file('a.txt', 'a'), await ama.file('b.txt', 'b')]
    const s = await ama.scope()
    const pin = (f: Row) => ({ itemId: f.id, versionId: f.versionId, name: f.name })
    const g = (await ama.req('PUT', `/v1/scopes/${s}/collections/${randomUUID()}`, { published: { title: 'Two', pins: [pin(a), pin(b)] } })).json()
    await ama.move(a.id, 'trash')
    await ama.move(a.id, 'restore')
    const shown = (await t.app.inject({ url: `/v1/links/gallery/${g.published.token}` })).json()
    assert.deepEqual(shown.files.map((f: Row) => f.name), ['b.txt'])

    const folder = await ama.folder('Inbox')
    const body = { title: 'Inbox', folderId: folder.id, expiresAt: new Date(Date.now() + 86400_000).toISOString() }
    const id = randomUUID()
    await ama.req('PUT', `/v1/scopes/${s}/requests/${id}`, body)
    await ama.move(folder.id, 'trash')
    const closed = await ama.req('PUT', `/v1/scopes/${s}/requests/${id}`, { ...body, open: false })
    assert.equal(closed.statusCode, 200, closed.body)
    assert.equal(closed.json().token, undefined)
  })
})

describe('invitations for one email address', () => {
  test('only the person with that verified address can use it', async () => {
    const ama = person(t, 'ama3')
    const file = await ama.file('brief.txt', 'brief')
    const url = await ama.at(file.id, '/invites')
    const make = (body: object) => ama.req('POST', url, { versionId: file.versionId, ...body })
    for (const [body, code] of [
      [{}, 'recipient_required'],
      [{ label: 'Efua' }, 'recipient_required'],
      [{ email: 'Efua <efua@example.com>' }, 'invalid_email'],
      [{ email: 'a@example.com, b@example.com' }, 'invalid_email'],
      [{ email: 'efua@example.com', anyone: true }, 'invalid_request'],
    ] as const) {
      const r = await make(body)
      assert.deepEqual([r.statusCode, r.json().code], [400, code], JSON.stringify(body))
    }
    const made = (await make({ email: ' Efua3@Example.com ' })).json()
    assert.deepEqual([made.email, made.label, made.emailed], ['efua3@example.com', 'efua3@example.com', undefined])
    const claim = (who: string) => person(t, who).req('POST', '/v1/invites/claim', { token: made.token })
    const wrong = await claim('kwame3')
    assert.deepEqual([wrong.statusCode, wrong.json().code], [403, 'wrong_recipient'])
    assert.doesNotMatch(wrong.body, /efua/i, 'the answer does not say who it is for')
    assert.equal((await claim('efua3')).statusCode, 200, 'a wrong person did not use it up')
    assert.deepEqual(await person(t, 'efua3').shared(), ['brief.txt'])
  })

  test('plain addresses only', () => {
    assert.equal(normalizeEmail(' Ama.K+x@Mail.Example.COM '), 'ama.k+x@mail.example.com')
    for (const bad of ['', 'ama', 'ama@host', '"a b"@example.com', 'a@example.com\nBcc: b@example.com', 'a@@example.com', '.a@example.com', 1, null])
      assert.equal(normalizeEmail(bad), null, String(bad))
  })
})

describe('withdrawal', () => {
  test('waits for every browser that opened the file, and completes when the last confirms', async () => {
    const ama = person(t, 'ama4')
    const kofi = person(t, 'kofi4')
    const file = await ama.file('plan.txt', 'plan')
    const access = await ama.share(file, await kofi.id())
    const [phone, laptop] = [randomUUID(), randomUUID()]
    const open = (d: string) => kofi.req('GET', `/v1/shared/${access.id}/content`, undefined, { 'x-device-id': d })
    const ended = async (d: string) => (await kofi.req('GET', `/v1/shared/ended?deviceId=${d}`)).json().items
    const cleared = (d: string, accessIds?: string[], who = kofi) => who.req('POST', '/v1/shared/cleared', { deviceId: d, ...(accessIds ? { accessIds } : {}) })
    for (const d of [phone, phone, laptop]) assert.equal((await open(d)).body, 'plan')
    assert.equal((await open('not-a-uuid')).statusCode, 400)
    assert.deepEqual(await ended(phone), [], 'still shared')

    const w = (await ama.req('DELETE', await ama.at(file.id, `/access/${access.id}`))).json()
    assert.deepEqual([w.state, w.outstanding.length], ['pending', 2])
    const waiting = async () => (await ama.req('GET', await ama.at(file.id, '/access'))).json().items[0].waitingDevices
    const stored = async () => (await t.db.query<{ state: string }>('SELECT state FROM withdrawal WHERE id = $1', [w.id])).rows[0]!.state
    assert.equal(await waiting(), 2)
    assert.equal((await open(phone)).statusCode, 404)

    assert.deepEqual(await ended(phone), [access.id])
    // Nobody else can answer for that browser.
    await cleared(phone, [access.id], person(t, 'stranger4'))
    assert.equal(await waiting(), 2)
    assert.equal((await cleared(phone, [access.id])).statusCode, 204)
    assert.deepEqual([await waiting(), await stored(), await ended(phone)], [1, 'pending', []])
    await cleared(laptop)
    assert.deepEqual([await waiting(), await stored()], [0, 'complete'])
    // The owner keeps a record: when it ended, and how many browsers had it.
    const [past] = (await ama.req('GET', await ama.at(file.id, '/access'))).json().items
    assert.equal(past.openedDevices, 2)
    assert.ok(Math.abs(Date.now() - Date.parse(past.endedAt)) < 60_000)
  })

  test('moving to Trash asks the same browsers to remove their copies', async () => {
    const ama = person(t, 'ama5')
    const kofi = person(t, 'kofi5')
    const file = await ama.file('x.txt', 'x')
    const access = await ama.share(file, await kofi.id())
    const device = randomUUID()
    await kofi.req('GET', `/v1/shared/${access.id}/content`, undefined, { 'x-device-id': device })
    await ama.move(file.id, 'trash')
    assert.deepEqual((await kofi.req('GET', `/v1/shared/ended?deviceId=${device}`)).json().items, [access.id])
  })
})

describe('email', () => {
  test('is off without settings, and settings that cannot work are refused', () => {
    const dev = { DONLOFT_AUTH_MODE: 'dev' }
    assert.equal(loadConfig(dev).email, null)
    const on = { ...dev, DONLOFT_SMTP_HOST: 'smtp.example.com', DONLOFT_EMAIL_FROM: 'DonLoft <a@example.com>', DONLOFT_SITE_URL: 'https://x.example/' }
    assert.deepEqual([loadConfig(on).email!.port, loadConfig(on).email!.tls, loadConfig(on).siteUrl], [587, 'starttls', 'https://x.example'])
    assert.equal(loadConfig({ ...on, DONLOFT_SMTP_PORT: '465' }).email!.tls, 'implicit')
    assert.throws(() => loadConfig({ ...on, DONLOFT_EMAIL_FROM: '' }), /DONLOFT_EMAIL_FROM/)
    assert.throws(() => loadConfig({ ...on, DONLOFT_SITE_URL: '' }), /DONLOFT_SITE_URL/)
    assert.throws(() => loadConfig({ ...on, DONLOFT_SMTP_TLS: 'none', NODE_ENV: 'production', DONLOFT_ALLOW_DEV_AUTH: '1' }), /encrypted/)
  })

  test('an invitation is emailed once, retried while the service is down, and dropped when withdrawn', async () => {
    const m = await setup({ partSize: 1024, email: smtp, siteUrl: 'https://donloft.test' })
    try {
      const ama = person(m, 'ama')
      const file = await ama.file('brief.txt', 'brief')
      const url = await ama.at(file.id, '/invites')
      const invite = async (email: string) => (await ama.req('POST', url, { versionId: file.versionId, email })).json() as Row
      const state = async (id: string) => ((await ama.req('GET', url)).json().items as Row[]).find((x) => x.id === id)!.emailed
      const box: Mail[] = []
      const relay = (send = async (x: Mail) => void box.push(x)) => relayEmails(m.db, send, 'https://donloft.test')

      const one = await invite('kofi@example.com')
      assert.equal(one.emailed, 'waiting')
      const down = async () => Promise.reject(Object.assign(new Error('down'), { code: 'ECONNECTION' }))
      assert.deepEqual(await relay(down), { sent: 0, failed: 1 })
      assert.deepEqual(await relay(), { sent: 0, failed: 0 }, 'waits before trying again')
      await m.db.query(`UPDATE email_message SET next_attempt_at = now()`)
      assert.deepEqual(await relay(), { sent: 1, failed: 0 })
      assert.deepEqual(await relay(), { sent: 0, failed: 0 })
      assert.equal(box[0]!.to, 'kofi@example.com')
      assert.match(box[0]!.text, new RegExp(`https://donloft.test/#invite/${one.token}\\n`))
      assert.match(box[0]!.text, /only for kofi@example.com/)
      assert.equal(await state(one.id), 'sent')
      const kept = await m.db.query<{ data: object }>('SELECT data FROM email_message')
      assert.deepEqual(kept.rows[0]!.data, {}, 'the link is not kept')

      const two = await invite('efua@example.com')
      await ama.req('DELETE', `${url}/${two.id}`)
      assert.deepEqual(await relay(), { sent: 0, failed: 0 })
      const three = await invite('gone@example.com')
      await relay(async () => Promise.reject(Object.assign(new Error('no such user'), { code: 'EENVELOPE', responseCode: 550 })))
      assert.equal(await state(three.id), 'failed')
      // A link for anyone has no address to send to.
      assert.equal((await ama.req('POST', url, { versionId: file.versionId, anyone: true, label: 'Team' })).json().emailed, undefined)
      // Past the daily limit the invitation still works; its owner sends the link.
      await m.db.query(
        `INSERT INTO email_message (scope_id, kind, ref_id, to_address, data) SELECT $1, 'invite', gen_random_uuid(), 'x' || n || '@example.com', '{}' FROM generate_series(1, 50) n`,
        [await ama.scope()],
      )
      const over = await invite('late@example.com')
      assert.ok(over.token)
      assert.equal(over.emailed, undefined)
    } finally {
      await m.close()
    }
  })

  test('files that arrive together through a request make one message to its owner', async () => {
    const m = await setup({ email: smtp, siteUrl: 'https://donloft.test' })
    try {
      const ama = person(m, 'ama')
      const folder = await ama.folder('Photos')
      const url = `/v1/scopes/${await ama.scope()}/requests/${randomUUID()}`
      const body = { title: 'Photos', folderId: folder.id, expiresAt: new Date(Date.now() + 86400_000).toISOString() }
      const r = (await ama.req('PUT', url, { ...body, notify: true })).json()
      assert.equal(r.notify, true)
      const drop = (name: string) =>
        m.app.inject({ method: 'POST', url: `/v1/links/drop/${r.token}/files`, payload: Buffer.from(name), headers: { 'content-type': 'application/octet-stream', 'x-file-name': name } })
      for (const n of ['a.txt', 'b.txt']) assert.equal((await drop(n)).statusCode, 201)
      const box: Mail[] = []
      const relay = () => relayEmails(m.db, async (x) => void box.push(x), 'https://donloft.test')
      await relay()
      assert.equal(box.length, 0, 'waits for more')
      await m.db.query(`UPDATE email_message SET next_attempt_at = now()`)
      await relay()
      assert.deepEqual([box.length, box[0]!.to, box[0]!.subject], [1, 'ama@example.com', '2 files received through "Photos"'])
      assert.equal((await ama.req('PUT', url, body)).json().notify, true, 'kept when not mentioned')
      assert.equal((await ama.req('PUT', url, { ...body, notify: false })).json().notify, false)
      await drop('c.txt')
      assert.equal((await m.db.query(`SELECT 1 FROM email_message WHERE state = 'pending'`)).rowCount, 0)
    } finally {
      await m.close()
    }
  })

  test('names cannot add headers, lines or web links', () => {
    assert.equal(senderName('Ama Mensah'), 'Ama Mensah')
    assert.equal(senderName('Ama K. Mensah'), 'Ama K. Mensah')
    for (const bad of ['', 'Win at evil.example', 'https://evil', 'www.evil']) assert.equal(senderName(bad), 'Someone', bad)
    const m = compose('invite', { from: 'A\r\nBcc: x', fileName: 'a\nb', token: 't', expiresAt: '2027-01-06T00:00:00Z' }, 'k@example.com', 'https://d.test')
    assert.equal(m.subject, 'A Bcc: x shared a file with you on DonLoft')
    assert.match(m.text, /shared "a b" with you/)
    assert.match(m.text, /until 6 January 2027/)
  })

  test('speaks SMTP, and refuses to send without encryption', async () => {
    const got: string[] = []
    const server = createServer((c: Socket) => {
      let data = false
      c.write('220 test\r\n')
      c.on('error', () => {})
      c.on('data', (b) => {
        for (const line of b.toString().split('\r\n').slice(0, -1)) {
          got.push(line)
          if (data) {
            if (line === '.') {
              data = false
              c.write('250 ok\r\n')
            }
          } else if (line === 'DATA') {
            data = true
            c.write('354 go\r\n')
          } else if (line === 'QUIT') c.end('221 bye\r\n')
          else if (line === 'STARTTLS') c.write('502 not here\r\n')
          else c.write('250 ok\r\n')
        }
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const port = (server.address() as AddressInfo).port
    const mail = { id: randomUUID(), to: 'kofi@example.com', subject: 'Hi', text: 'Body here' }
    try {
      await assert.rejects(smtpSender({ ...smtp, host: '127.0.0.1', port })(mail))
      assert.equal(got.some((l) => l.startsWith('MAIL FROM')), false)
      await smtpSender({ ...smtp, host: '127.0.0.1', port, tls: 'none' })(mail)
      const all = got.join('\n')
      for (const want of ['MAIL FROM:<hello@donloft.test>', 'RCPT TO:<kofi@example.com>', `<${mail.id}@donloft.test>`, 'Subject: Hi', 'Body here', 'Auto-Submitted: auto-generated'])
        assert.ok(all.includes(want), want)
    } finally {
      server.close()
    }
  })
})
