import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { sha256Stream } from '../lib/sha256'

test('the piecewise SHA-256 matches Node for every padding case and split', () => {
  for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 120, 128, 1000, 300_001]) {
    const data = randomBytes(size)
    const want = createHash('sha256').update(data).digest('hex')
    for (const step of [size || 1, 1 + (size >> 3), 64, 61]) {
      const h = sha256Stream()
      for (let at = 0; at < size; at += step) h.update(data.subarray(at, at + step))
      assert.equal(h.hex(), want, `${size} bytes in steps of ${step}`)
    }
  }
})
