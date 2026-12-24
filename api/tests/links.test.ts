import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { setup } from './helpers.ts'

let t: Awaited<ReturnType<typeof setup>>
before(async () => {
  t = await setup()
})
after(() => t.close())

/** An owner with one file, and the calls they make on its links. */
async function owner(name: string, text = 'contents', fileName = 'plan.txt') {
  const me = t.as(name)
  const s = await me.scope()
  const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, extra = {}) =>
    t.app.inject({ method, url: `/v1/scopes/${s}${path}`, payload, headers: { 'x-dev-person': name, ...extra } })
  async function upload(path: string, body: object, bytes: string) {
    const u = (await me.post(`/v1/scopes/${s}${path}`, { bytes: bytes.length, ...body })).json()
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${s}/uploads/${u.id}/parts/1`,
      payload: Buffer.from(bytes),
      headers: { 'x-dev-person': name, 'content-type': 'application/octet-stream', 'x-part-sha256': sha256 },
    })
    const r = await me.post(`/v1/scopes/${s}/uploads/${u.id}/complete`, { parts: [{ index: 1, bytes: bytes.length, sha256 }] })
    assert.ok(r.statusCode < 300, r.body)
    return u.fileId as string
  }
  const id = await upload('/uploads', { name: fileName, parentId: null }, text)
  const at = `/items/${id}`
  const add = async (body: object = {}) => {
    const r = await req('POST', at + '/review-links', { mode: 'pinned', days: 7, ...body })
    assert.equal(r.statusCode, 201, r.body)
    return r.json()
  }
  const list = async () => (await req('GET', at + '/review-links')).json().items
  return { s, id, at, req, add, list }
}

/** A visitor's browser: it keeps the cookies a link gives it. */
function visitor(ip = '10.0.0.1') {
  const jar = new Map<string, string>()
  const call = async (method: 'GET' | 'POST' | 'HEAD', url: string, payload?: object, extra = {}) => {
    const r = await t.app.inject({
      method,
      url,
      payload,
      remoteAddress: ip,
      headers: { ...(jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...extra },
    })
    for (const c of [r.headers['set-cookie'] ?? []].flat()) {
      const [k, v] = c.split(';')[0]!.split('=')
      jar.set(k!, v!)
      assert.match(c, /; Path=\/v1\/links\/[\w-]{16,}; HttpOnly; SameSite=Lax/)
    }
    return r
  }
  return {
    jar,
    call,
    info: (token: string) => call('GET', `/v1/links/${token}`),
    content: (token: string, extra = {}) => call('GET', `/v1/links/${token}/content`, undefined, extra),
    unlock: (token: string, password: string) => call('POST', `/v1/links/${token}/unlock`, { password }),
  }
}
const code = (r: { statusCode: number; json: () => { code: string } }) => [r.statusCode, r.json().code]

describe('several review links on one file', () => {
  test('each has its own address and note, and ending one leaves the others', async () => {
    const o = await owner('several')
    const a = await o.add({ label: 'Ama' })
    const b = await o.add({ mode: 'latest', days: 1 })
    assert.deepEqual((await o.list()).map((x: { label?: string }) => x.label), [undefined, 'Ama'])
    const v = visitor()
    assert.equal((await v.info(a.token)).statusCode, 200)
    assert.ok(!(await v.info(a.token)).body.includes('Ama'), 'visitors never see the note')
    assert.equal((await o.req('DELETE', `${o.at}/review-links/${a.id}`)).statusCode, 204)
    assert.equal((await v.info(a.token)).statusCode, 404)
    assert.equal((await v.info(b.token)).statusCode, 200)
    assert.equal((await o.req('DELETE', `${o.at}/review-link`)).statusCode, 204, 'the older form ends them all')
    assert.equal((await v.info(b.token)).statusCode, 404)
  })

  test('someone else can neither see, change nor end them', async () => {
    const o = await owner('mine')
    const link = await o.add()
    const path = `/v1/scopes/${o.s}${o.at}/review-links`
    for (const [method, url] of [['GET', path], ['PATCH', `${path}/${link.id}`], ['DELETE', `${path}/${link.id}`]] as const) {
      const r = await t.app.inject({ method, url, headers: { 'x-dev-person': 'stranger' }, ...(method === 'PATCH' ? { payload: {} } : {}) })
      assert.ok([403, 404].includes(r.statusCode), method + r.body)
    }
    // Nor through another of the owner's own files.
    const other = await owner('mine', 'more', 'other.txt')
    assert.equal((await other.req('PATCH', `${other.at}/review-links/${link.id}`, { label: 'x' })).statusCode, 404)
    await other.req('DELETE', `${other.at}/review-links/${link.id}`)
    assert.equal((await visitor().info(link.token)).statusCode, 200)
  })

  test('a file can go to Trash with several links, and every one ends', async () => {
    const o = await owner('trash')
    const links = [await o.add(), await o.add(), await o.add({ comments: true })]
    const { revision } = (await o.req('GET', o.at)).json()
    const r = await o.req('POST', o.at + '/trash', undefined, { 'if-match': `"${revision}"`, 'idempotency-key': randomUUID() })
    assert.ok(r.statusCode < 300, r.body)
    for (const l of links) assert.equal((await visitor().info(l.token)).statusCode, 404)
  })

  test('the owner can answer in every open discussion', async () => {
    const o = await owner('talks')
    const first = await o.add({ comments: true })
    const second = await o.add({ comments: true })
    await o.add()
    const entry = (await o.req('GET', o.at)).json()
    assert.equal(entry.review.token, second.token, 'the newest link with comments stands for the file')
    assert.deepEqual(new Set(entry.reviewRooms.map((x: { token: string }) => x.token)), new Set([first.token, second.token]))
    const threadId = randomUUID()
    const said = await visitor().call('POST', `/v1/links/${first.token}/threads`, { id: threadId, messageId: randomUUID(), text: 'Hello' })
    assert.equal(said.statusCode, 201, said.body)
    const back = await o.req('POST', `/threads/${threadId}/messages`, { id: randomUUID(), text: 'Thanks' })
    assert.equal(back.statusCode, 201, back.body)
  })
})

describe('a password', () => {
  test('stands in front of the details, the contents and the comments', async () => {
    const o = await owner('locked')
    const link = await o.add({ password: 'open sesame', comments: true })
    assert.equal(link.hasPassword, true)
    assert.ok(!JSON.stringify(await o.list()).includes('sesame'))
    const v = visitor()
    const thread = { id: randomUUID(), messageId: randomUUID(), text: 'Hi' }
    const all = () =>
      Promise.all([
        v.info(link.token),
        v.content(link.token),
        v.content(link.token, { range: 'bytes=0-1' }),
        v.call('GET', `/v1/links/${link.token}/content?address=1`),
        v.call('GET', `/v1/links/${link.token}/threads`),
        v.call('POST', `/v1/links/${link.token}/threads`, thread),
      ])
    for (const r of await all()) {
      assert.deepEqual(code(r), [403, 'password_required'])
      assert.ok(!r.body.includes('plan.txt'), 'not even the name')
    }
    assert.deepEqual(code(await v.unlock(link.token, 'open sesame!')), [403, 'password_wrong'])
    assert.equal(v.jar.size, 0)
    assert.equal((await v.unlock(link.token, 'open sesame')).statusCode, 204)
    for (const r of await all()) assert.ok(r.statusCode < 300, r.body)

    // One link's proof opens no other link, and a made-up one opens nothing.
    const twin = await o.add({ password: 'open sesame' })
    assert.deepEqual(code(await v.info(twin.token)), [403, 'password_required'])
    v.jar.set('donloft_link_open', `${Date.now() + 1e9}.${'A'.repeat(43)}`)
    assert.deepEqual(code(await v.info(link.token)), [403, 'password_required'])
  })

  test('changing it asks everyone again, and removing it opens the link', async () => {
    const o = await owner('changing')
    const link = await o.add({ password: 'first one' })
    const v = visitor()
    await v.unlock(link.token, 'first one')
    assert.equal((await v.info(link.token)).statusCode, 200)
    const change = (body: object) => o.req('PATCH', `${o.at}/review-links/${link.id}`, body)
    assert.equal((await change({ label: 'Note only' })).json().hasPassword, true)
    assert.equal((await v.info(link.token)).statusCode, 200, 'a new note asks nobody')
    assert.equal((await change({ password: 'second one' })).statusCode, 200)
    assert.equal((await v.info(link.token)).statusCode, 403)
    assert.equal((await v.unlock(link.token, 'first one')).statusCode, 403)
    assert.equal((await change({ password: null })).json().hasPassword, false)
    assert.equal((await visitor().info(link.token)).statusCode, 200)
    assert.equal((await change({ password: 'short' })).statusCode, 400)
  })

  test('guessing stops after ten tries, for that address only', async () => {
    const o = await owner('guessed')
    const link = await o.add({ password: 'right one' })
    const bad = visitor('10.9.9.9')
    for (let i = 0; i < 10; i++) assert.equal((await bad.unlock(link.token, 'guess ' + i)).statusCode, 403)
    assert.equal((await bad.unlock(link.token, 'right one')).statusCode, 429)
    assert.equal((await visitor('10.9.9.8').unlock(link.token, 'right one')).statusCode, 204)
  })
})

describe('a download limit', () => {
  test('counts each browser once an hour, parts included, and then refuses the next one', async () => {
    const o = await owner('limited', 'four')
    const link = await o.add({ maxDownloads: 2 })
    const a = visitor()
    assert.equal((await a.info(link.token)).json().limited, true)
    assert.equal((await o.list())[0].downloads, 0, 'looking at the page is not a download')
    assert.equal((await a.call('HEAD', `/v1/links/${link.token}/content`)).statusCode, 200)
    assert.equal((await a.content(link.token, { range: 'bytes=0-1' })).body, 'fo')
    assert.equal((await a.content(link.token, { range: 'bytes=2-3' })).body, 'ur')
    assert.equal((await a.content(link.token)).body, 'four')
    assert.equal((await o.list())[0].downloads, 1)
    assert.ok((await o.list())[0].lastDownloadAt)

    // Parts without the cookie count one by one, so they cannot be used to go around the limit.
    assert.equal((await visitor().content(link.token, { range: 'bytes=0-1' })).statusCode, 206)
    const late = visitor()
    assert.deepEqual(code(await late.content(link.token, { range: 'bytes=2-3' })), [403, 'download_limit'])
    assert.deepEqual(code(await late.info(link.token)), [403, 'download_limit'])
    assert.equal((await a.content(link.token)).body, 'four', 'the first browser keeps its hour')

    const more = await o.req('PATCH', `${o.at}/review-links/${link.id}`, { maxDownloads: 3 })
    assert.deepEqual([more.json().downloads, more.json().maxDownloads], [2, 3])
    assert.equal((await late.content(link.token)).statusCode, 200)
  })

  test('holds when visitors arrive together', async () => {
    const o = await owner('rush')
    const link = await o.add({ maxDownloads: 3 })
    const all = await Promise.all(Array.from({ length: 12 }, () => visitor().content(link.token)))
    assert.equal(all.filter((r) => r.statusCode === 200).length, 3)
    assert.equal((await o.list())[0].downloads, 3)
  })

  test('a link without a limit is counted too', async () => {
    const o = await owner('counted')
    const link = await o.add()
    assert.equal((await visitor().info(link.token)).json().limited, undefined)
    await visitor().content(link.token)
    await visitor().content(link.token)
    assert.equal((await o.list())[0].downloads, 2)
  })
})
