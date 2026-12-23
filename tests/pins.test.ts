import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { apiClient, ApiProblem, type Api, type Entry, type SharedItem } from '../lib/api'
import { deviceStay, getBlob, readSnapshot, setPinned, setRemoteBlobs } from '../lib/blobs'
import {
  forgetWorkspace,
  lastWorkspace,
  loadWorkspace,
  pinOffline,
  rememberWorkspace,
  type RemoteSession,
} from '../lib/remote'

const saved = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  },
})

const down = new ApiProblem(503, 'error', 'down')
const entry = (id: string, versionId: string): Entry =>
  ({
    id,
    versionId,
    kind: 'file',
    parentId: null,
    name: id + '.txt',
    bytes: 2,
    updatedAt: '2026-12-01T00:00:00Z',
  }) as Entry
const shared = {
  access: { id: 'g1', versionId: 's1', state: 'active' },
  name: 'from-ama.txt',
  bytes: 2,
  mediaType: 'text/plain',
  sharedBy: 'Ama',
  sharedAt: '2026-12-01T00:00:00Z',
} as SharedItem

let live: Entry[], sharedList: () => Promise<SharedItem[]>, content: (src: string) => Promise<Blob>
const session = (): RemoteSession => ({
  scope: 's',
  name: 'Me',
  mode: 'dev',
  stay: deviceStay(),
  space: 'personal',
  home: 's',
  me: 'me',
  api: {
    list: async (_: string, o: { view: string }) => (o.view === 'all' ? live : []),
    shared: () => sharedList(),
    collections: async () => [],
    requests: async () => [],
    threads: async () => [],
    activity: async () => [],
  } as unknown as Api,
})
const pins = () => Object.keys(JSON.parse(saved.get('donloft.offline') ?? '{}')).sort()
async function load(s: RemoteSession, kept?: () => void) {
  const { items } = await loadWorkspace(s, new Map(), kept)
  await rememberWorkspace(s, items)
  return items
}
const settle = () => new Promise((r) => setTimeout(r, 50))

beforeEach(async () => {
  await forgetWorkspace()
  setPinned([])
  live = [entry('a', 'v1')]
  sharedList = async () => [shared]
  content = async (src) => new Blob([src])
  setRemoteBlobs((src) => content(src))
})

test('a shared list that cannot be read keeps its files and their copies', async () => {
  const s = session()
  await pinOffline(
    (await load(s)).find((x) => x.from)!,
    true,
  )
  sharedList = async () => Promise.reject(down)
  const item = (await load(s)).find((x) => x.from)
  assert.equal(item?.offline, true)
  assert.deepEqual(pins(), ['shared-g1'])
  // A list that was read and no longer has the file does remove the copy.
  sharedList = async () => []
  assert.equal((await load(s)).filter((x) => x.from).length, 0)
  assert.deepEqual(pins(), [])
})

test('a shared list that was only partly read counts as not read', async () => {
  // The real client over a server that has two pages, and refuses or fails the second.
  const page = (items: SharedItem[], nextCursor?: string) =>
    new Response(JSON.stringify({ items, nextCursor }))
  const other = { ...shared, access: { ...shared.access, id: 'g2' }, name: 'newer.txt' }
  let second = () => page([shared])
  const { shared: list } = apiClient({
    base: '',
    fetch: async (url) => (String(url).endsWith('?cursor=two') ? second() : page([other], 'two')),
  })
  sharedList = list
  const s = session()
  const items = await load(s)
  assert.deepEqual(
    items.filter((x) => x.from).map((x) => x.name),
    ['newer.txt', 'from-ama.txt'],
  )
  await pinOffline(
    items.find((x) => x.id === 'shared-g1')!,
    true,
  )
  for (const status of [503, 429, 400, 401, 404]) {
    second = () => new Response('{}', { status })
    const now = await load(s)
    assert.equal(now.find((x) => x.id === 'shared-g1')?.offline, true, `kept after ${status}`)
    assert.deepEqual(pins(), ['shared-g1'])
  }
  second = () => page([])
  await load(s)
  assert.deepEqual(pins(), [], 'read to the end without it')
})

test('a new version counts as offline only once its own contents are kept', async () => {
  const s = session()
  await pinOffline((await load(s))[0]!, true)
  live = [entry('a', 'v2')]
  content = async () => Promise.reject(down)
  assert.equal((await load(s))[0]!.offline, undefined)
  await settle()
  // Offline, the file is the version this device has, and says so.
  const last = (await lastWorkspace())!.items[0]!
  assert.deepEqual([last.versions[0]!.id, last.offline], ['v1', true])
  assert.equal(await (await getBlob(last.versions[0]!.src)).text(), 'api:a/v1')

  content = async (src) => new Blob([src])
  await new Promise<void>((kept) => void load(s, kept))
  const now = (await load(s))[0]!
  assert.deepEqual([now.versions[0]!.id, now.offline], ['v2', true])
})

test('a version that arrives during the download is not marked with the older contents', async () => {
  const s = session()
  const [before] = await load(s)
  let finish = () => {}
  content = (src) => new Promise((r) => (finish = () => r(new Blob([src]))))
  const pinning = pinOffline(before!, true)
  live = [entry('a', 'v2')]
  await load(s)
  finish()
  await pinning
  content = async () => Promise.reject(down)
  assert.equal((await load(s))[0]!.offline, undefined)
  await settle()
})

test('a copy the browser lost is not claimed, and is fetched again', async () => {
  const s = session()
  saved.set('donloft.offline', JSON.stringify({ a: 'api:a/v1' })) // as earlier releases stored it
  setPinned(['api:a/v1'])
  await new Promise<void>(
    (kept) => void load(s, kept).then((items) => assert.equal(items[0]!.offline, undefined)),
  )
  assert.equal((await load(s))[0]!.offline, true)
})

test('nothing that finishes after sign-out is saved on the device', async () => {
  const s = session()
  const items = await load(s)
  let finish = () => {}
  content = (src) => new Promise((r) => (finish = () => r(new Blob([src]))))
  const pinning = pinOffline(items[0]!, true)
  await forgetWorkspace()
  finish()
  await assert.rejects(pinning, /Signed out/)
  await assert.rejects(rememberWorkspace(s, items), /Signed out/)
  assert.deepEqual(pins(), [])
  assert.equal(await readSnapshot(), undefined)
})
