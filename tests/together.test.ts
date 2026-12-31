import test from 'node:test'
import assert from 'node:assert/strict'
import { together } from '../lib/together'

test('everyone who asks during a run shares the next one', async () => {
  const ends: (() => void)[] = []
  const ask = together(() => new Promise<void>((done) => void ends.push(done)))
  const tick = () => new Promise((r) => setTimeout(r))
  let served = 0
  const count = () => void served++
  void ask().then(count)
  await tick()
  assert.equal(ends.length, 1)
  for (let i = 0; i < 5; i++) void ask().then(count)
  await tick()
  // They wait: the first run may have started before what they changed.
  assert.equal(ends.length, 1)
  ends[0]!()
  await tick()
  assert.deepEqual([ends.length, served], [2, 1])
  ends[1]!()
  await tick()
  assert.equal(served, 6)
})
test('a run that failed does not stop the next one', async () => {
  let n = 0
  const ask = together(async () => {
    if (!n++) throw Error('No answer')
  })
  await assert.rejects(ask(), /No answer/)
  await ask()
  assert.equal(n, 2)
})
