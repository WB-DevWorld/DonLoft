import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  acceptSignal,
  exampleBody,
  entitlements,
  fixtures,
  initialPolicy,
  initialRoute,
  simulateRoute,
  transition,
} from '../lib/console'
import { seed } from '../lib/model'

test('developer examples limit metadata to the active workspace and eligible source format', () => {
  const { items } = seed()
  const image = fixtures(items, 'personal', 'Matlao')[0]
  const files = [image, { ...image, from: 'other' }, { ...image, trash: 2 }]
  assert.deepEqual(fixtures(files, 'personal', 'Matlao'), [image])
  assert.equal(fixtures(files, 'cetech', 'Matlao').length, 0)
  assert.equal(fixtures(files, 'personal', 'Records').length, 0)
  assert.ok(fixtures(items, 'cetech', 'Records').length)
})
test('event receipts reject replay, conflicting revisions and delayed ready signals after withdrawal', () => {
  const signal = { revision: 1, type: 'ready' } as const
  const ready = acceptSignal({ revision: 0, status: 'Pending' }, signal)
  assert.equal(ready.state.status, 'Ready')
  assert.equal(acceptSignal(ready.state, signal).result, 'Duplicate')
  assert.equal(acceptSignal(ready.state, { revision: 1, type: 'withdraw' }).result, 'Conflict')
  const disabled = acceptSignal(ready.state, { revision: 2, type: 'withdraw' })
  assert.equal(disabled.state.status, 'Withdrawn')
  assert.equal(acceptSignal(disabled.state, signal).result, 'Stale')
  assert.equal(acceptSignal(disabled.state, { ...signal, revision: 3 }).result, 'Blocked')
})
test('team policy narrows a role and suspended users have no capabilities', () => {
  const all = { apps: true, publish: true, guests: true }
  assert.equal(entitlements('Viewer', all)['Create a guest link'], false)
  assert.equal(entitlements('Manager', initialPolicy)['Create a guest link'], false)
  assert.equal(entitlements('Manager', all)['Create a guest link'], true)
  assert.equal(entitlements('Manager', all)['Manage team policy'], false)
  assert.equal(Object.values(entitlements('Suspended', all)).some(Boolean), false)
})
test('delivery rehearsal only routes to verified copies and never falls back to an original', () => {
  assert.equal(transition(initialRoute, 'switch'), initialRoute)
  assert.equal(simulateRoute({ ...initialRoute, down: ['Delivery A'] }, 'public').served, false)
  const pilot = transition(transition(initialRoute, 'verify'), 'switch')
  assert.equal(pilot.route, 'Delivery B')
  assert.equal(simulateRoute({ ...pilot, down: ['Delivery B'] }, 'public').source, 'Delivery A')
  assert.equal(
    simulateRoute({ ...pilot, down: ['Delivery A', 'Delivery B'] }, 'public').served,
    false,
  )
  assert.equal(simulateRoute({ ...pilot, down: ['Private store'] }, 'private').served, false)
  assert.equal(simulateRoute(pilot, 'restricted').served, false)
  assert.equal(transition(pilot, 'switch').route, 'Delivery A')
  const withdrawn = transition(pilot, 'withdraw')
  assert.equal(simulateRoute(withdrawn, 'public').served, false)
  assert.equal(simulateRoute(withdrawn, 'private').served, true)
  assert.equal(transition(withdrawn, 'switch'), withdrawn)
})

test('sample handoff contains a scoped external reference, a fresh synthetic revision and an expiry', () => {
  const sample = exampleBody('Matlao', 0)
  assert.equal(sample.externalRef, 'post-014')
  assert.equal(sample.action, 'preview')
  assert.equal(sample.expiresAt, '1970-01-08T00:00:00.000Z')
  assert.match(sample.applicationId, /^[a-f0-9-]{36}$/)
  assert.notEqual(sample.versionId, exampleBody('Matlao').versionId)
})
