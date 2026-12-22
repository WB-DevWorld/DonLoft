import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { CONNECTED_KEY, DEMO_KEY, changedElsewhere, keepModel, openModel } from '../lib/store'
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
