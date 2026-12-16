import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startPage, matchesExtra, attention } from '../lib/views'
import { sampleFiles, isRecipient, destination } from '../lib/journeys'
import { createReview } from '../lib/access'
import { handoffPatch } from '../lib/usage'
import { latest } from '../lib/types'
test('default destinations cannot bypass sign-in or refer to external resources', () => {
  for (const s of ['Media', 'Collections', 'Recent', 'Private', 'Offline']) {
    assert.equal(startPage(s), s.toLowerCase())
    assert.equal(destination(startPage(s), false), 'signin')
  }
  assert.equal(startPage('http://example.invalid'), 'home')
  for (const r of [
    'developers',
    'team',
    'operations',
    'requests',
    'collections',
    'gallery',
    'drop',
  ]) {
    assert.equal(destination(r, false), 'signin')
    assert.equal(isRecipient(r), false)
  }
  for (const r of ['drop/id', 'gallery/id']) assert.equal(isRecipient(r), true)
})
test('saved filters reflect active use, expiry and collection membership', () => {
  const x = sampleFiles[0],
    now = Date.now()
  const active = { ...x, ...handoffPatch(x, 'Matlao', 'test', 1, now) }
  assert.ok(matchesExtra(active, 'Matlao', 'Under 1 MB', now, 0))
  assert.ok(!matchesExtra(active, 'Only me', 'Any size', now, 0))
  assert.ok(!matchesExtra(active, 'In apps', 'Any size', now + 86400000, 0))
  assert.ok(!matchesExtra(x, 'Only me', 'Any size', now, 1))
  assert.ok(matchesExtra(x, 'In collection', 'Any size', now, 1))
  assert.ok(!matchesExtra(x, 'Any access', '10 MB or more', now, 0))
})
test('access reminders distinguish pinned from following without naming other workspaces', () => {
  const x = sampleFiles[0],
    now = Date.now()
  const versions = [...x.versions, { ...latest(x)!, id: 'new' }]
  const pinned = { ...x, ...createReview(x, 30, 'pinned', now), versions }
  const follows = { ...x, ...createReview(x, 30, 'latest', now), versions }
  assert.equal(attention([pinned, follows], now).length, 1)
  assert.equal(attention([pinned], now + 31 * 86400000).length, 0)
  assert.equal(attention([{ ...pinned, trash: now }], now).length, 0)
})

test('files without app access may still have a people or gallery audience', () => {
  const x = {
    ...sampleFiles[0],
    grants: [{ email: 'person@example.org', role: 'Viewer' as const }],
  }
  assert.ok(matchesExtra(x, 'No app access', 'Any size', 100, 1))
  assert.ok(!matchesExtra(x, 'Only me', 'Any size', 100, 1))
  assert.ok(
    !matchesExtra(
      { ...x, ...handoffPatch(x, 'Matlao', 'test', 1, 100) },
      'No app access',
      'Any size',
      100,
      1,
    ),
  )
})
