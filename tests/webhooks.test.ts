import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  deliveryProblem,
  EVENT_GROUPS,
  eventsSummary,
  eventWords,
  nextLook,
  stateWords,
} from '../lib/webhooks'

test('says what a webhook is told about', () => {
  assert.equal(eventsSummary([]), 'All changes')
  assert.equal(
    eventsSummary(['entry.trashed', 'entry.restored', 'entry.purged', 'grant.revoked']),
    'Trash, Sharing (some)',
  )
  assert.equal(eventsSummary(['future.event']), 'Other changes')
})

test('explains trouble without codes', () => {
  assert.equal(
    deliveryProblem({ lastError: 'http_error', lastStatus: 500 }),
    'The app answered with error 500',
  )
  assert.equal(deliveryProblem({}), '')
  assert.equal(stateWords({ state: 'active', failures: 0 }).label, 'On')
  assert.equal(stateWords({ state: 'active', failures: 2 }).label, 'Having trouble')
  assert.match(
    stateWords({ state: 'disabled', disabledReason: 'gone', failures: 1 }).note,
    /no longer/,
  )
})

test('keeps looking until each message has its answer', () => {
  const now = Date.parse('2026-12-22T04:00:00Z')
  const at = (seconds: number) => new Date(now + seconds * 1000).toISOString()
  const look = (...log: Parameters<typeof nextLook>[0]) => nextLook(log, now)
  assert.equal(look(), 0)
  assert.equal(look({ state: 'delivered' }, { state: 'failed', lastError: 'timeout' }), 0)
  // Queued, and then being sent: its next attempt is two minutes ahead, but the answer is due.
  assert.equal(look({ state: 'pending', nextAttemptAt: at(-1) }), 2500)
  assert.equal(look({ state: 'pending', nextAttemptAt: at(120) }), 2500)
  // Failed: soon again, or much later.
  assert.equal(look({ state: 'pending', lastError: 'http_error', nextAttemptAt: at(5) }), 2500)
  assert.equal(look({ state: 'pending', lastError: 'http_error', nextAttemptAt: at(300) }), 20000)
})
