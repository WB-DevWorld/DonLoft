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
  assert.throws(() => handoffPatch({ ...item, apps: ['ResearchFlow v1'] }, 'ResearchFlow'), /already/)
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
