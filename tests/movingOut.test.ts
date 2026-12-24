import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MoveOut } from '../lib/api'
import { mayGoOn, moveWords, nextCheck } from '../lib/movingOut'

const job = (x: Partial<MoveOut>): MoveOut => ({
  id: '1',
  state: 'running',
  target: { endpoint: 'https://s3.example.com', region: 'x', bucket: 'mine', folder: 'DonLoft/' },
  createdAt: '2026-12-24T09:00:00Z',
  versions: 3,
  files: 3,
  folders: 0,
  bytes: 30,
  copied: 1,
  copiedBytes: 10,
  failed: 0,
  skipped: 0,
  ...x,
})

test('a copy says plainly how it stands, and is watched only while it runs', () => {
  assert.equal(nextCheck(undefined), 0)
  assert.ok(nextCheck(job({ waiting: true })) > nextCheck(job({})))
  assert.equal(nextCheck(job({ state: 'paused' })), 0)
  assert.match(moveWords(job({ waiting: true })).note, /try again by itself/)
  for (const reason of ['refused', 'bucket', 'blocked', 'unreachable', 'keys_gone'])
    assert.notEqual(
      moveWords(job({ state: 'paused', reason })).note,
      moveWords(job({ state: 'paused', reason: 'other' })).note,
    )
  const failed = job({ state: 'done', failed: 1, copied: 2 })
  assert.match(moveWords(failed).title, /1 file version could not/)
  assert.ok(mayGoOn(failed))
  const all = job({ state: 'done', copied: 3 })
  assert.equal(moveWords(all).title, 'Everything is in your storage')
  assert.ok(!mayGoOn(all))
  assert.ok(!mayGoOn(job({ state: 'cancelled', failed: 1 })))
})
