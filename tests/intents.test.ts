import { test } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import {
  copyIntent,
  lifecycleIntent,
  moveIntent,
  newFolderIntent,
  renameIntent,
  restoreVersionIntent,
  starIntent,
  tagsIntent,
} from '../lib/intents'
import { lifecycle, relocate } from '../lib/model'
import { itemOf, plan } from '../lib/remote'
import type { Entry } from '../lib/api'
import type { Item } from '../lib/types'
import { audience, clearAccess, handoffPatch, revokeHandoff } from '../lib/usage'

const v = (id: string) => ({ id, src: `api:${id}/v`, size: 1, date: 1 }) as Item['versions'][0]
const folder = (id: string, name: string, parent: string | null = null): Item =>
  ({ id, name, parent, space: 'personal', folder: true, date: 1, versions: [] }) as Item
const file = (id: string, name: string, parent: string | null = null): Item =>
  ({ id, name, parent, space: 'personal', date: 1, versions: [v(id)] }) as Item

const items = (): Item[] => [
  folder('A', 'Clients'),
  folder('B', 'Archive'),
  file('a1', 'brief.pdf', 'A'),
  file('a2', 'notes.txt', 'A'),
  file('b1', 'brief.pdf', 'B'),
  file('top', 'readme.md'),
]

test('rename: one command, and a folder colour only when it changed', () => {
  const [A] = items()
  assert.deepEqual(renameIntent(A!, 'Customers'), [{ kind: 'rename', id: 'A', name: 'Customers' }])
  assert.deepEqual(renameIntent(A!, 'Clients', 'blue'), [
    { kind: 'marks', id: 'A', starred: false, color: 'blue', tags: [] },
  ])
  assert.deepEqual(renameIntent(items()[2]!, 'brief.pdf', 'blue'), [])
})

test('move: the same commands the comparison gives, including a rename on a clash', () => {
  const prev = items()
  const next = relocate(prev, 'personal', ['a1', 'a2'], 'B', false)
  const intents = moveIntent(prev, next, ['a1', 'a2'], 'B')
  assert.deepEqual(intents, plan(prev, next))
  assert.ok(intents.some((o) => o.kind === 'rename' && o.id === 'a1'))
})

test('moving a folder with its contents moves only the folder', () => {
  const prev = items()
  const next = relocate(prev, 'personal', ['A', 'a1'], 'B', false)
  assert.deepEqual(moveIntent(prev, next, ['A', 'a1'], 'B'), [
    { kind: 'move', id: 'A', parent: 'B' },
  ])
})

test('trash, restore and delete act on the top items of a selection', () => {
  const prev = items()
  const trashed = lifecycle(prev, 'personal', ['A', 'a1', 'top'], 'trash')
  const t = lifecycleIntent(prev, ['A', 'a1', 'top'], 'trash')
  assert.deepEqual(t, [
    { kind: 'trash', id: 'A' },
    { kind: 'trash', id: 'top' },
  ])
  assert.deepEqual(t, plan(prev, trashed))
  assert.deepEqual(lifecycleIntent(trashed, ['A'], 'restore'), [{ kind: 'restore', id: 'A' }])
  assert.deepEqual(lifecycleIntent(trashed, ['A', 'a2'], 'purge'), [{ kind: 'purge', id: 'A' }])
})

test('trashing a folder whose file is already in the trash sends no stray move', () => {
  const prev = lifecycle(items(), 'personal', ['a1'], 'trash')
  const next = lifecycle(prev, 'personal', ['A'], 'trash')
  // The comparison sees the earlier-trashed file come loose from its folder and asks to move it.
  const guessed = plan(prev, next)
  assert.ok(Array.isArray(guessed) && guessed.some((o) => o.kind === 'move'))
  assert.deepEqual(lifecycleIntent(prev, ['A'], 'trash'), [{ kind: 'trash', id: 'A' }])
})

test('star: one marks command with the new state', () => {
  const x = { ...items()[5]!, tags: ['x'] }
  assert.deepEqual(starIntent(x), [
    { kind: 'marks', id: 'top', starred: true, color: null, tags: ['x'] },
  ])
})

test('copy: a folder and its files, parents first, the same as the comparison gives', () => {
  const prev = items()
  const next = relocate(prev, 'personal', ['A'], 'B', true)
  const intents = copyIntent(prev, next)
  assert.deepEqual(intents, plan(prev, next))
  assert.ok(Array.isArray(intents))
  assert.deepEqual(
    intents.map((o) => o.kind),
    ['folder', 'copy', 'copy'],
  )
  const made = intents.find((o) => o.kind === 'folder')!
  assert.ok(intents.every((o) => o.kind === 'folder' || ('parent' in o && o.parent === made.id)))
})

test('copy: a file not stored on the server gives a reason instead of commands', () => {
  const prev = [
    ...items(),
    { ...file('local', 'draft.txt'), versions: [{ ...v('x'), src: 'blob:x' }] },
  ]
  const next = relocate(prev, 'personal', ['local'], 'B', true)
  assert.equal(typeof copyIntent(prev, next), 'string')
})

test('new folder and tags: one command each', () => {
  const f = folder('N', 'Plans', 'A')
  assert.deepEqual(newFolderIntent({ ...f, color: 'red' }), [
    { kind: 'folder', id: 'N', name: 'Plans', parent: 'A', color: 'red' },
  ])
  assert.deepEqual(tagsIntent(items()[5]!, ['tax', '2026']), [
    { kind: 'marks', id: 'top', starred: false, color: null, tags: ['tax', '2026'] },
  ])
  const prev = items()
  assert.deepEqual(plan(prev, [...prev, f]), newFolderIntent(f))
  const tagged = prev.map((x) => (x.id === 'top' ? { ...x, tags: ['tax', '2026'] } : x))
  assert.deepEqual(plan(prev, tagged), tagsIntent(prev[5]!, ['tax', '2026']))
})

test('restore a version: names the version whose bytes come back', () => {
  const f = { ...file('f', 'plan.pdf'), versions: [v('one'), v('two')] }
  const old = f.versions[0]!
  const next = { ...f, versions: [...f.versions, { ...old, id: 'three', by: 'You' }] }
  assert.deepEqual(restoreVersionIntent(f, old), [{ kind: 'version', id: 'f', versionId: 'one' }])
  assert.deepEqual(plan([f], [next]), restoreVersionIntent(f, old))
})

test('a file given to an app is not private, and only ending that is planned here', () => {
  const x = itemOf({
    id: 'f',
    parentId: null,
    name: 'receipt.pdf',
    kind: 'file',
    revision: 1,
    state: 'ready',
    updatedAt: '2026-12-24T00:00:00Z',
    versionId: 'v2',
    // An earlier version, which this browser has not loaded.
    handoffs: [
      {
        id: 'h1',
        appName: 'Tool Tracker',
        versionId: 'v1',
        versionNumber: 1,
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      },
    ],
  } as Entry)
  assert.deepEqual(audience(x), ['1 app use'])
  const end = [{ kind: 'endHandoff', id: 'f', handoff: 'h1' }]
  assert.deepEqual(plan([x], [{ ...x, ...revokeHandoff(x, 'h1') }]), end)
  assert.deepEqual(plan([x], [{ ...x, ...clearAccess() }]), end)
  // Trash ends it on the server by itself.
  assert.deepEqual(plan([x], [{ ...x, ...clearAccess(), trash: 1 }]), [{ kind: 'trash', id: 'f' }])
  // The preview's pretend handoffs never pass as real ones.
  assert.equal(typeof plan([x], [{ ...x, ...handoffPatch(x, 'Matlao') }]), 'string')
})
