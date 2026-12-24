import assert from 'node:assert/strict'
import test from 'node:test'
import { catchesAll, newRule, ruleWords, storeLabel, swap } from '../lib/storageRules'

const names = { workspace: () => 'Ama’s workspace', plan: () => 'Archive' }
const words = (part: object) => ruleWords({ ...newRule('b'), ...part }, names)

test('a storage rule reads as a sentence', () => {
  assert.equal(words({}), 'All files')
  assert.equal(words({ what: 'previews' }), 'All photo previews')
  assert.equal(words({ media: 'video', minBytes: 1024 ** 3 }), 'Videos of 1 GB or more')
  assert.equal(words({ state: 'trash', minAgeDays: 7 }), 'Files in Trash for 7 days or longer')
  assert.equal(
    words({ planId: 'x', state: 'old', minAgeDays: 1 }),
    'Files on the plan Archive in an earlier version added 1 day ago or earlier',
  )
  assert.equal(words({ workspaceId: 'x', publicOnly: true }), 'Public files in Ama’s workspace')
})

test('a rule without conditions catches everything, and a lost storage says so', () => {
  assert.equal(catchesAll(newRule('b')), true)
  assert.equal(catchesAll({ ...newRule('b'), state: 'old' }), false)
  const stores = [{ id: 'local-disk', adapter: 'disk', main: true }]
  assert.equal(storeLabel(stores, 'local-disk'), 'this server’s disk')
  assert.equal(storeLabel(stores, 'gone'), 'gone (not set up)')
  assert.deepEqual(swap([1, 2, 3], 0, 1), [2, 1, 3])
})
