import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  deliveryProblem,
  EVENT_GROUPS,
  eventsSummary,
  eventWords,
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
