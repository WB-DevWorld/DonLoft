import test from 'node:test'
import assert from 'node:assert/strict'
import {
  deletesIn,
  keptWords,
  previewWords,
  ruleWords,
  trashNote,
  withChoice,
} from '../lib/cleanup'
import { versionNumber, type Item } from '../lib/types'

test('a version keeps its number when earlier ones are removed', () => {
  const v = (id: string, n?: number) => ({ id, n, src: '', size: 1, date: 0, by: 'You' })
  const x = { versions: [v('a', 1), v('d', 4), v('new')] } as unknown as Item
  assert.equal(versionNumber(x, 'a'), 1)
  assert.equal(versionNumber(x, 'd'), 4)
  // Added a moment ago, so the server has not numbered it yet.
  assert.equal(versionNumber(x), 5)
  assert.equal(versionNumber(x, 'missing'), 0)
  // The browser-only build has no server numbers.
  const local = { versions: [v('a'), v('b')] } as unknown as Item
  assert.equal(versionNumber(local), 2)
  assert.equal(versionNumber({ versions: [] }), 0)
})

test('Trash says how long items have left', () => {
  const day = 86_400_000
  assert.equal(deletesIn(30 * day, 0), 'Deletes in 30 days')
  assert.equal(deletesIn(day / 2, 0), 'Deletes in 1 day')
  assert.equal(deletesIn(0, 0), 'Deletes soon')
  assert.match(trashNote(30, false), /after 30 days|30 days after/)
  assert.match(trashNote(30, false), /you only/)
  assert.match(trashNote(null, true), /stay until someone deletes them.*workspace only/)
})

test('a limit on versions says what it does and what stays', () => {
  assert.match(ruleWords({ keepLatest: 1, keepDays: 90 }), /newest 1 version, .*last 90 days/)
  assert.equal(previewWords({ versions: 0, files: 0 }, '0 B'), 'Today this would delete nothing.')
  assert.match(
    previewWords({ versions: 2, files: 1 }, '4 MB'),
    /2 versions of 1 file and free 4 MB/,
  )
  assert.match(keptWords(1), /^1 older version stays, because it is/)
  assert.deepEqual(withChoice([30, 90], 45), [30, 45, 90])
})
