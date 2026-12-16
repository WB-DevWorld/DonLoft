import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  audience,
  clearAccess,
  handoffPatch,
  hasHandoff,
  isPeer,
  pinnedNumber,
  revokeHandoff,
} from '../lib/usage'
import { linkItem } from '../lib/access'
import type { Item } from '../lib/types'

const first = { id: 'original', src: 'local', size: 38, date: 100, by: 'You', mime: 'text/plain' }
const item: Item = {
  id: 'attachment',
  name: 'Report.txt',
  parent: null,
  space: 'personal',
  date: 100,
  versions: [first],
  grants: [{ email: 'reviewer@example.com', role: 'Viewer' }],
  link: 'review',
  expires: 600,
  publicId: 'public',
  publishedVersion: first.id,
}
test('handoffs keep the app, purpose and revision and allow independent withdrawal', () => {
  const added = { ...item, ...handoffPatch(item, 'ResearchFlow') }
  assert.match(added.apps![0], /ResearchFlow v1 · .*study/)
  assert.equal(hasHandoff(added, 'ResearchFlow'), true)
  assert.throws(() => handoffPatch(added, 'ResearchFlow'), /already/)
  assert.throws(
    () => handoffPatch({ ...item, apps: ['ResearchFlow v1'] }, 'ResearchFlow'),
    /already/,
  )
  const next = { ...added, versions: [first, { ...first, id: 'second' }] }
  assert.equal(hasHandoff(next, 'ResearchFlow'), false)
  const both = { ...next, ...handoffPatch(next, 'ResearchFlow') }
  const revoked = { ...both, ...revokeHandoff(both, added.apps![0]) }
  assert.equal(revoked.apps?.length, 1)
  assert.equal(hasHandoff(revoked, 'ResearchFlow'), true)
  assert.equal(pinnedNumber(revoked), 1)
  assert.equal(linkItem([revoked], 'review', true, 500)?.versions[0].id, 'second')
  assert.equal(linkItem([revoked], 'public', false)?.versions[0].id, 'original')
})
test('peer selection rejects unknown destinations and unavailable or received content', () => {
  for (const name of ['', 'unknown', 'constructor']) {
    assert.equal(isPeer(name), false)
    assert.throws(() => handoffPatch(item, name))
  }
  for (const props of [{ folder: true }, { from: 'Ama' }, { trash: 1 }, { versions: [] }]) {
    assert.throws(() => handoffPatch({ ...item, ...props }, 'Records'))
  }
})
test('make private removes every access route without discarding original versions', () => {
  const before = { ...item, ...handoffPatch(item, 'MindMesh') }
  assert.deepEqual(audience(before, 500), ['1 person', 'Review link', 'Public v1', '1 app use'])
  assert.deepEqual(audience(before, 601), ['1 person', 'Public v1', '1 app use'])
  const after = { ...before, ...clearAccess() }
  assert.deepEqual(audience(after, 500), [])
  assert.equal(linkItem([after], 'public', false), undefined)
  assert.equal(linkItem([after], 'review', true, 500), undefined)
  assert.equal(after.versions, before.versions)
  assert.equal(after.name, before.name)
})

import { appUses } from '../lib/usage'
import { createReview } from '../lib/access'
import { lifecycle } from '../lib/model'
test('two Matlao destinations can use one revision with separate expiry and revocation', () => {
  const first = { ...item, ...handoffPatch(item, 'Matlao', '  Accra   launch ', 1, 100) }
  assert.throws(() => handoffPatch(first, 'Matlao', 'ACCRA launch', 7, 100))
  const second = { ...first, ...handoffPatch(first, 'Matlao', 'Lookbook', 30, 100) }
  const uses = appUses(second, 101)
  assert.equal(uses[0].target, 'Accra launch')
  assert.notEqual(uses[1].id, uses[0].id)
  assert.equal(uses[1].purpose, 'Add media to a draft post')
  assert.deepEqual(
    appUses(second, uses[0].expires).map((a) => a.status),
    ['Expired', 'Active'],
  )
  assert.deepEqual(
    appUses({ ...second, versions: [] }, 101).map((a) => a.status),
    ['Unavailable', 'Unavailable'],
  )
  assert.ok(!audience(second, uses[1].expires).some((s) => s.includes('app use')))
  const revoked = { ...second, ...revokeHandoff(second, uses[0].entry) }
  assert.deepEqual(appUses(revoked, 101), [uses[1]])
  assert.equal(revoked.grants, second.grants)
  assert.equal(revoked.publicId, second.publicId)
  assert.throws(() => handoffPatch(second, 'Matlao', ' ', 1))
  assert.throws(() => handoffPatch(second, 'Matlao', 'London', -7))
})

test('restoring from Trash cannot restore review or app-use rights', () => {
  const linked = { ...item, ...handoffPatch(item, 'Records'), ...createReview(item, 7) }
  const trashed = lifecycle([linked], item.space, [item.id], 'trash')
  const restored = lifecycle(trashed, item.space, [item.id], 'restore')[0]
  assert.deepEqual(appUses(restored), [])
  assert.deepEqual(audience(restored), [])
  assert.equal(restored.appUses, undefined)
  assert.equal(restored.reviewVersion, undefined)
  assert.equal(linkItem([restored], linked.link!, true), undefined)
})

test('an expired app use cannot revoke a fresh grant to the same destination by stale ID', () => {
  const old = { ...item, ...handoffPatch(item, 'Matlao', 'Portrait', 1, 100) }
  const expired = appUses(old, 100)[0]
  const fresh = { ...old, ...handoffPatch(old, 'Matlao', 'Portrait', 7, expired.expires) }
  const current = appUses(fresh, expired.expires)
  assert.equal(current.length, 1)
  assert.notEqual(current[0].id, expired.id)
  assert.equal(current[0].status, 'Active')
  assert.deepEqual(
    appUses({ ...fresh, ...revokeHandoff(fresh, expired.id) }, expired.expires),
    current,
  )
  assert.deepEqual(
    appUses({ ...fresh, ...revokeHandoff(fresh, current[0].id) }, expired.expires),
    [],
  )
})
