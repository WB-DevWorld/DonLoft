import { test } from 'node:test'
import assert from 'node:assert/strict'
import { destination, isRecipient, saveSample, sampleFiles, audienceMatch } from '../lib/journeys'
import { seed, capacity, lifecycle } from '../lib/model'
import { latest } from '../lib/types'

test('an unsigned visit or Back cannot open an owner page, including billing or searches', () => {
  assert.equal(destination('', false), 'welcome')
  assert.equal(destination('', true), 'home')
  for (const path of [
    'home',
    'apps',
    'apps/ResearchFlow',
    'private',
    'public',
    'shared',
    'billing',
    'storage',
    'private/other',
    'save/example-1',
  ]) {
    assert.equal(destination(path, false), 'signin')
    assert.equal(destination(path, true), path)
  }
})
test('public examples, entry and recipient routes can be reached before sign-in', () => {
  for (const path of [
    'welcome',
    'tour/shared',
    'plans',
    'collection',
    'privacy',
    'integrations',
    'solutions/teams',
    'help-center',
    'signin',
    'start',
    'public/token',
    'review/key',
  ])
    assert.equal(destination(path, false), path)
  assert.ok(isRecipient('public/rev'))
  assert.ok(!isRecipient('public'))
})
test('the public collection contains only allowlisted samples and saves a fresh private identity', () => {
  const { items } = seed()
  const x = saveSample(items, sampleFiles[0].id, 'cetech').at(-1)!
  assert.equal(x.space, 'cetech')
  assert.notEqual(x.id, sampleFiles[0].id)
  assert.notEqual(latest(x)?.id, latest(sampleFiles[0])?.id)
  assert.ok(!x.apps && !x.grants && !x.link && !x.publicId)
  assert.equal(latest(x)?.src, latest(sampleFiles[0])?.src)
  assert.throws(() => saveSample(items, items[0].id, 'personal'))
  const local = saveSample(items, sampleFiles[0].id, 'personal')
  assert.equal(local.at(-1)?.name, 'Coastline (1).jpg')
})
test('saving a sample obeys the receiving workspace capacity', () => {
  const [sample] = sampleFiles
  const full = { ...sample, versions: [{ ...sample.versions[0], size: capacity }] }
  assert.throws(() => saveSample([full], sample.id, 'personal'), /space/)
  assert.equal(saveSample([full], sample.id, 'cetech').length, 2)
})
test('app uses are visible independently of grants and never return on restore', () => {
  const owned = { ...sampleFiles[0], apps: ['MindMesh v1 · Draft a file summary'] }
  assert.equal(audienceMatch(owned, 'With apps', false), true)
  assert.equal(audienceMatch(owned, 'All', false), true)
  assert.equal(audienceMatch(owned, 'By me', false), false)
  const trash = lifecycle([owned], 'personal', [owned.id], 'trash')
  const restored = lifecycle(trash, 'personal', [owned.id], 'restore')[0]
  assert.equal(audienceMatch(restored, 'With apps', false), false)
})
