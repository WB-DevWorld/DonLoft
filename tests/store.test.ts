import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CONNECTED_KEY,
  DEMO_KEY,
  changedElsewhere,
  changedModel,
  keepModel,
  openModel,
  undone,
} from '../lib/store'
import type { Model } from '../lib/types'

const data = new Map<string, string>()
globalThis.localStorage = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
  removeItem: (k: string) => void data.delete(k),
  clear: () => data.clear(),
  key: () => null,
  length: 0,
} as Storage
beforeEach(() => data.clear())

const file = { id: 'f', name: 'real.pdf', parent: null, space: 'personal', date: 1, versions: [] }

test('connected mode never opens the demo sample files or the demo key', () => {
  data.set(DEMO_KEY, JSON.stringify({ items: [{ ...file, name: 'demo.pdf' }], events: [] }))
  const m = openModel(true)
  assert.deepEqual(m.items, [])
  assert.equal(data.has(CONNECTED_KEY), false)
})

test('connected mode keeps no file list in the browser', () => {
  keepModel(true, { items: [file], events: [], views: [] } as unknown as Model)
  assert.deepEqual(JSON.parse(data.get(CONNECTED_KEY)!).items, [])
  assert.equal(data.has(DEMO_KEY), false)
  assert.equal(openModel(true, [file as Model['items'][0]]).items.length, 1)
})

test('the demo starts from its samples and notices changes from another tab', () => {
  const m = openModel(false)
  assert.ok(m.items.length > 0)
  assert.equal(changedElsewhere(false, m), false)
  data.set(DEMO_KEY, JSON.stringify({ ...m, events: [] }))
  assert.equal(changedElsewhere(false, m), true)
  assert.equal(changedElsewhere(true, m), false)
})

test('one change: history first and capped, comments of lost versions go, the rest stays', () => {
  const v = (id: string) => ({ id, src: 'api:f/' + id })
  const kept = { ...file, versions: [v('one')] }
  const thread = (id: string, itemId: string, versionId: string) =>
    ({ id, itemId, versionId, space: 'personal' }) as unknown
  const views = [{ id: 'view' }]
  const prev = {
    items: [kept, { ...file, id: 'gone', versions: [v('x')] }],
    events: Array.from({ length: 300 }, (_, i) => ({ message: 'old ' + i })),
    threads: [thread('a', 'f', 'one'), thread('b', 'f', 'lost'), thread('c', 'gone', 'x')],
    views,
  } as unknown as Model
  const before = JSON.stringify(prev)
  const next = changedModel(prev, [kept] as Model['items'], {}, [], {
    message: 'Deleted',
    fileId: 'gone',
    space: 'personal',
  })
  assert.deepEqual(
    next.threads!.map((t) => t.id),
    ['a'],
  )
  assert.equal(next.events.length, 300)
  assert.equal(next.events[0]!.message, 'Deleted')
  assert.equal(next.events[1]!.message, 'old 0')
  assert.ok(next.events[0]!.date > 0)
  assert.deepEqual(next.views, views)
  assert.equal(JSON.stringify(prev), before)
  assert.deepEqual(
    changedModel(prev, prev.items, { views: [] }, [], { message: 'm', space: 'personal' }).views,
    [],
  )
})

test('a change the server did not confirm is taken back, and later changes stay', () => {
  const item = (id: string, more = {}) => ({ ...file, id, ...more })
  const shared = item('a', { link: 'open' }),
    gone = item('b')
  const before = { items: [shared, gone], events: [{ message: 'old' }] } as unknown as Model
  // The change ended a link, deleted a file and made a folder. Then another file was uploaded.
  const tried = {
    items: [item('a'), item('folder')],
    events: [{ message: 'withdrew' }, before.events[0]],
  } as unknown as Model
  const now = { ...tried, items: [...tried.items, item('later')] } as unknown as Model
  const back = undone(now, before, tried)
  assert.deepEqual(back.items.map((x) => x.id).sort(), ['a', 'b', 'later'])
  assert.equal(back.items.find((x) => x.id === 'a')!.link, 'open')
  assert.deepEqual(back.events, before.events)
})
