import assert from 'node:assert/strict'
import { test } from 'node:test'
import { auditReason, auditWords, ownerMessage, reasonChoices } from '../lib/moderation'
import { roleIn, suspendedIn, type RemoteSession } from '../lib/remote'

const why = { reason: 'scam', message: 'We are looking into it.', at: '2026-12-24T08:00:00Z' }

test('a suspended workspace is read only, and the other one is not affected', () => {
  const s = {
    space: 'personal',
    suspended: why,
    team: { scope: 'ours', name: 'Harbour', role: 'editor' },
  } as unknown as RemoteSession
  assert.equal(roleIn(s), 'viewer')
  assert.equal(suspendedIn(s)?.message, why.message)
  const team = { ...s, space: 'cetech' } as RemoteSession
  assert.equal(roleIn(team), 'editor')
  assert.equal(suspendedIn(team), undefined)
})

test('owners are told what and why for every reason', () => {
  for (const [reason] of reasonChoices)
    assert.match(ownerMessage('file', reason), /^We blocked this file because .+\. Contact support/)
})

test('audit records read as sentences and keep what is unknown', () => {
  assert.equal(auditWords('takedown.create'), 'Blocked something')
  assert.equal(auditWords('new.action'), 'new.action')
  assert.equal(
    auditReason({ detail: { reason: 'scam', note: 'Seen twice' } }),
    'A scam, or someone pretending to be another. Seen twice',
  )
  assert.equal(auditReason({ detail: { reason: 3 } }), '')
})
