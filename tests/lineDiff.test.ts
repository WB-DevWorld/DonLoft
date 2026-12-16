import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lineDiff } from '../lib/lineDiff'

test('line comparison aligns replacements between shared anchors without shifting later lines', () => {
  const diff = lineDiff('Start\nold\nMiddle\nremove\nEnd', 'Start\nnew\nextra\nMiddle\nEnd')
  assert.deepEqual(diff, {
    rows: [
      { kind: 'same', left: 'Start', right: 'Start', leftNumber: 1, rightNumber: 1 },
      { kind: 'changed', left: 'old', right: 'new', leftNumber: 2, rightNumber: 2 },
      { kind: 'added', right: 'extra', rightNumber: 3 },
      { kind: 'same', left: 'Middle', right: 'Middle', leftNumber: 3, rightNumber: 4 },
      { kind: 'removed', left: 'remove', leftNumber: 4 },
      { kind: 'same', left: 'End', right: 'End', leftNumber: 5, rightNumber: 5 },
    ],
    added: 1,
    removed: 1,
    changed: 1,
    truncated: false,
  })
})

test('empty files have no rows and missing cells are distinct from blank lines', () => {
  assert.deepEqual(lineDiff('', '').rows, [])
  assert.deepEqual(lineDiff('', 'a\n').rows, [
    { kind: 'added', right: 'a', rightNumber: 1 },
    { kind: 'added', right: '', rightNumber: 2 },
  ])
  assert.equal(lineDiff('a\n', 'a').removed, 1)
  assert.equal(lineDiff('a\nb', '').removed, 2)
})

test('comparison preserves whitespace, carriage returns, case and Unicode differences', () => {
  const a = 'a \nA\r\né\nB\n🥭'
  const b = 'a\nA\ne\u0301\nb\n🥭'
  const diff = lineDiff(a, b)
  assert.equal(diff.changed, 4)
  assert.equal(diff.rows[4].kind, 'same')
  assert.equal(diff.rows.map((row) => row.left).join('\n'), a)
  assert.equal(diff.rows.map((row) => row.right).join('\n'), b)
})

test('repeated lines align deterministically and each side reconstructs without gaps or duplicates', () => {
  const left = 'a\nb\na\nb\na'
  const right = 'b\na\nb\na\nb'
  const result = lineDiff(left, right)
  assert.deepEqual(lineDiff(left, right), result)
  assert.deepEqual(
    result.rows.map((r) => r.kind),
    ['removed', 'same', 'same', 'same', 'same', 'added'],
  )
  for (const side of ['left', 'right'] as const) {
    const shown = result.rows.filter((row) => row[side] !== undefined)
    assert.equal(shown.map((row) => row[side]).join('\n'), side === 'left' ? left : right)
    assert.deepEqual(
      shown.map((row) => row[side === 'left' ? 'leftNumber' : 'rightNumber']),
      [1, 2, 3, 4, 5],
    )
  }
})

test('huge inputs are visibly truncated at the line and text limits without splitting emoji', () => {
  const limit = 128 * 1024
  const long = 'x'.repeat(limit - 1)
  const clipped = lineDiff(long + '🥭', long)
  assert.equal(clipped.truncated, true)
  assert.equal(clipped.rows[0].left, long)
  assert.equal(lineDiff(long + 'x', '').truncated, false)
  const lines = Array.from({ length: 1000 }, (_, i) => 'item ' + i).join('\n')
  assert.equal(lineDiff(lines, lines).truncated, false)
  const diff = lineDiff(lines, lines + '\nextra'.repeat(100000))
  assert.equal(diff.truncated, true)
  assert.equal(diff.rows.length, 1000)
  assert.equal(diff.added, 0)
})
