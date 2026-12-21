import { test } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { ApiProblem } from '../lib/api'
import { mayOpenSnapshot } from '../lib/remote'

const mine = { scope: 's1' }

test('a network failure opens the saved list', () => {
  assert.equal(mayOpenSnapshot(new TypeError('Failed to fetch'), mine), true)
  assert.equal(mayOpenSnapshot(new ApiProblem(503, 'error', 'down'), mine), true)
})

test('a refusal never opens a saved list', () => {
  for (const [status, code] of [
    [401, 'unauthorized'],
    [403, 'no_scope'],
    [403, 'forbidden'],
    [500, 'error'],
  ] as const)
    assert.equal(
      mayOpenSnapshot(new ApiProblem(status, code, ''), mine),
      false,
      `${status} ${code}`,
    )
})

test("another account's saved list is never opened", () => {
  assert.equal(mayOpenSnapshot(new TypeError('x'), mine, { scope: 's2' }), false)
  assert.equal(mayOpenSnapshot(new TypeError('x'), mine, { scope: 's1' }), true)
})

test('nothing saved, nothing opened', () => {
  assert.equal(mayOpenSnapshot(new TypeError('x'), undefined), false)
})
