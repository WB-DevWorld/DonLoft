import { test } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import {
  clearAccessIntent,
  copyIntent,
  endHandoffIntent,
  endReviewIntent,
  lifecycleIntent,
  moveIntent,
  newFolderIntent,
  publishIntent,
  renameIntent,
  restoreVersionIntent,
  reviewIntent,
  starIntent,
  tagsIntent,
  unpublishIntent,
} from '../lib/intents'
import { lifecycle, relocate } from '../lib/model'
import { createReview, endReview } from '../lib/access'
import { comparisonChange } from '../lib/compare'
import { itemOf, plan, run, type RemoteSession } from '../lib/remote'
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
  assert.deepEqual(endHandoffIntent(x, 'h1'), end)
  assert.deepEqual(plan([x], [{ ...x, ...revokeHandoff(x, 'h1') }]), end)
  assert.deepEqual(plan([x], [{ ...x, ...clearAccess() }]), end)
  // Trash ends it on the server by itself.
  assert.deepEqual(plan([x], [{ ...x, ...clearAccess(), trash: 1 }]), [{ kind: 'trash', id: 'f' }])
  // The preview's pretend handoffs never pass as real ones.
  assert.equal(typeof plan([x], [{ ...x, ...handoffPatch(x, 'Matlao') }]), 'string')
})

const published = (x: Item): Item => ({
  ...x,
  publicId: 'page',
  publishedVersion: x.versions[0]!.id,
  publishedName: x.name,
})

test('review link: the same command for every kind of link and period, days taken as chosen', () => {
  const f = published(file('f', 'plan.pdf'))
  for (const mode of ['pinned', 'latest', 'approved'] as const)
    for (const days of [1, 7, 30]) {
      const made = createReview(f, days, mode, Date.now(), true)
      const intents = reviewIntent(f, made, days)
      assert.deepEqual(intents, plan([f], [{ ...f, ...made }]))
      assert.deepEqual(intents, [
        {
          kind: 'review',
          id: 'f',
          mode,
          days,
          versionId: mode === 'pinned' ? 'f' : undefined,
          comments: mode === 'pinned',
        },
      ])
    }
  const shared = { ...f, ...createReview(f, 7) }
  assert.deepEqual(endReviewIntent(shared), plan([shared], [{ ...shared, ...endReview() }]))
})

test('publish and unpublish: a review that follows the page ends before the page does', () => {
  const f = file('f', 'plan.pdf')
  assert.deepEqual(publishIntent(f, 'f'), plan([f], [published(f)]))
  const page = published(f)
  const off = { publicId: undefined, publishedVersion: undefined, publishedName: undefined }
  assert.deepEqual(unpublishIntent(page), plan([page], [{ ...page, ...off }]))
  const follows = { ...page, ...createReview(page, 7, 'approved') }
  assert.deepEqual(
    unpublishIntent(follows),
    plan([follows], [{ ...follows, ...off, ...endReview() }]),
  )
  assert.deepEqual(
    unpublishIntent(follows).map((o) => o.kind),
    ['endReview', 'unpublish'],
  )
  // A fixed link is separate from the page and stays.
  const fixed = { ...page, ...createReview(page, 7, 'pinned') }
  assert.deepEqual(unpublishIntent(fixed), [{ kind: 'unpublish', id: 'f' }])
})

test('make private: link, page, then people, in that order', () => {
  const page = published(file('f', 'plan.pdf'))
  const all: Item = {
    ...page,
    ...createReview(page, 7),
    grants: [{ email: 'Ama', role: 'Viewer' }],
  }
  assert.deepEqual(clearAccessIntent(all), plan([all], [{ ...all, ...clearAccess() }]))
  assert.deepEqual(
    clearAccessIntent(all).map((o) => o.kind),
    ['endReview', 'unpublish', 'revokeAll'],
  )
})

test('make private also ends an invitation nobody has accepted yet', () => {
  const page = published(file('f', 'plan.pdf'))
  // The list shows only people who accepted, so the comparison saw nobody and left it open.
  const guessed = plan([page], [{ ...page, ...clearAccess() }])
  assert.ok(Array.isArray(guessed) && !guessed.some((o) => o.kind === 'revokeAll'))
  assert.ok(clearAccessIntent(page).some((o) => o.kind === 'revokeAll'))
})

test('compare page: restore, share and publish name the chosen version', () => {
  const f = { ...file('f', 'plan.pdf'), versions: [v('one'), v('two')] }
  for (const kind of ['restore', 'share', 'publish'] as const) {
    const change = comparisonChange(f, f, ['one', 'two'], 'one', kind, 30, Date.now(), true)
    assert.deepEqual(change.intents, plan([f], [{ ...f, ...change.patch }]))
    assert.equal((change.intents[0] as { versionId?: string }).versionId, 'one')
  }
})

test('make private stops every app, one given the file in another window included', async () => {
  const ended: string[] = []
  const api = {
    access: async () => [],
    invites: async () => [],
    item: async () => ({ id: 'f', handoffs: [{ id: 'h1' }, { id: 'h2' }] }),
    endHandoff: async (_scope: string, id: string) => ended.push(id),
  }
  const s = { api, scope: 's' } as unknown as RemoteSession
  await run(s, new Map(), clearAccessIntent(file('f', 'plan.pdf')))
  assert.deepEqual(ended, ['h1', 'h2'])
})
