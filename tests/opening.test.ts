import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { apiClient, authSession } from '../lib/api'
import { APP_FILES, earlyFetch, isWebsite, openingScript, SIGNED_KEY } from '../lib/opening'
import { publicPages } from '../lib/journeys'
import { addressOf, sitePages } from '../lib/site-pages'
import { demoWords } from './demoWords.mjs'

const API = 'https://files.example/server'
const answers: Record<string, unknown> = {
  '/auth/session': { mode: 'oidc', signedIn: true, name: 'Ama', csrfToken: 'x' },
  '/v1/me': { principalId: 'p' },
  '/v1/operator/access': { operator: false },
  '/v1/scopes': [{ id: 's1', kind: 'personal' }],
  '/v1/scopes/s1/items?limit=200&view=all': { items: [] },
}
/** Run the page's own script the way a browser does, and say what it did. */
async function open(address: { hash?: string; search?: string }, kept: Record<string, string>) {
  const asked: string[] = []
  const files: string[] = []
  const root = { dataset: {} as Record<string, string> }
  const window: { donloftEarly?: Record<string, Promise<Response>> } = {}
  runInNewContext(openingScript(API).replace(APP_FILES, '/_next/a.js /_next/a.css'), {
    window,
    location: { hash: '', search: '', ...address },
    localStorage: { getItem: (k: string) => kept[k] ?? null },
    document: {
      documentElement: root,
      createElement: () => ({}),
      head: { append: (l: { href: string; as: string }) => files.push(l.as + ' ' + l.href) },
    },
    matchMedia: () => ({ matches: true }),
    fetch: async (url: string) => {
      asked.push(url.slice(API.length))
      return Response.json(answers[url.slice(API.length)] ?? null)
    },
  })
  await new Promise((r) => setTimeout(r, 5))
  return { app: root.dataset.open === 'app', asked, files, window }
}

test('a visitor of the website downloads none of the app', async () => {
  for (const hash of ['', '#plans', '#solutions/teams']) {
    const r = await open({ hash }, hash ? { [SIGNED_KEY]: 'yes' } : {})
    // Only the picture of the welcome page, before its styles would ask for it.
    assert.deepEqual([r.app, r.asked], [false, []], hash)
    assert.deepEqual(r.files, hash ? [] : ['image /alpine-1200.webp'])
  }
})
test('someone signed in, signing in or with a link opens the app at once', async () => {
  const signed = { [SIGNED_KEY]: 'yes' }
  const files = ['script /_next/a.js', 'style /_next/a.css']
  assert.deepEqual((await open({ hash: '#signin' }, {})).asked, ['/auth/session'])
  assert.deepEqual((await open({ hash: '#review/abc' }, {})).files, files)
  assert.ok((await open({ search: '?shared=1' }, {})).app)
  const home = await open({}, signed)
  assert.ok(home.app)
  assert.deepEqual(home.asked.sort(), Object.keys(answers).sort())
  // The team's list is another one.
  assert.equal((await open({}, { ...signed, 'donloft.v033.space': 'cetech' })).asked.length, 4)
})
test('the answers the page asked for early are the ones the app needs, and are used once', async () => {
  const { window } = await open({}, { [SIGNED_KEY]: 'yes' })
  const before = { window: globalThis.window, fetch: globalThis.fetch }
  const late: string[] = []
  Object.assign(globalThis, {
    window,
    fetch: async (url: string) => {
      late.push(url.slice(API.length))
      return Response.json([])
    },
  })
  try {
    const f = earlyFetch()
    await authSession(API, f)
    const api = apiClient({ base: API, fetch: f })
    await Promise.all([
      api.me(),
      api.scopes(),
      api.operatorAccess(),
      api.list('s1', { view: 'all' }),
    ])
    assert.deepEqual(late, [])
    await api.scopes()
    assert.deepEqual(late, ['/v1/scopes'])
    // A second sign-in on the same page gets nothing old.
    assert.equal(window.donloftEarly, undefined)
  } finally {
    Object.assign(globalThis, before)
  }
})
test('a list asked for before a change is not used after it', async () => {
  const before = { window: globalThis.window, fetch: globalThis.fetch }
  const url = API + '/v1/scopes/s1/items?limit=200&view=all'
  const old = () => Promise.resolve(new Response('old'))
  Object.assign(globalThis, {
    window: { donloftEarly: { [url]: old(), [API + '/v1/me']: old() } },
    fetch: async () => new Response('new'),
  })
  try {
    const f = earlyFetch()
    assert.equal(await (await f(API + '/v1/me')).text(), 'old')
    await f(API + '/v1/scopes/s1/uploads', { method: 'POST' })
    assert.equal(await (await f(url)).text(), 'new')
  } finally {
    Object.assign(globalThis, before)
  }
})
test('the entry page shows every public page except signing in', () => {
  assert.deepEqual(
    publicPages.filter((x) => !isWebsite(x)),
    ['signin', 'start'],
  )
})
test('each part of the website has an address, and the app is at the start address', () => {
  assert.equal(addressOf('welcome'), '/')
  assert.equal(addressOf('plans'), '/plans/')
  assert.equal(addressOf('solutions/teams'), '/solutions/teams/')
  assert.equal(addressOf('tour/shared'), '/tour/#tour/shared')
  assert.equal(addressOf('signin'), '/#signin')
  for (const page of publicPages.filter((x) => isWebsite(x) && x !== 'welcome'))
    assert.ok(addressOf(page).startsWith(`/${page}/`), page)
  for (const { title, description } of sitePages) {
    assert.doesNotMatch(title + description, demoWords)
    assert.ok(description.length <= 160, title + ' is cut short in search results')
  }
})
