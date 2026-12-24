import assert from 'node:assert/strict'
import { test } from 'node:test'
import { namesOf } from '../lib/account'
import { auditWords } from '../lib/moderation'
import { closingIn, roleIn, standingIn, type RemoteSession } from '../lib/remote'

test('a closing account makes the person’s own workspace read only, and still theirs to take away', () => {
  const s = {
    space: 'personal',
    closesAt: '2027-01-23T12:00:00Z',
    team: { scope: 'ours', name: 'Harbour', role: 'editor' },
  } as unknown as RemoteSession
  assert.equal(closingIn(s), s.closesAt)
  assert.deepEqual([roleIn(s), standingIn(s)], ['viewer', 'owner'])
  const team = { ...s, space: 'cetech' } as RemoteSession
  assert.equal(closingIn(team), undefined)
  assert.deepEqual([roleIn(team), standingIn(team)], ['editor', 'editor'])
})

test('names are listed as people write them', () => {
  assert.deepEqual([[], ['A'], ['A', 'B'], ['A', 'B', 'C']].map(namesOf), [
    '',
    'A',
    'A and B',
    'A, B and C',
  ])
})

test('staff read what happened to an account in words', () => {
  for (const a of ['account.close', 'account.keep', 'account.closed'])
    assert.notEqual(auditWords(a), a)
})
