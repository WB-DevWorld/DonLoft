export type DiffRow = {
  left?: string
  right?: string
  leftNumber?: number
  rightNumber?: number
  kind: 'same' | 'added' | 'removed' | 'changed'
}

const maxLines = 1000
const maxChars = 128 * 1024

function preview(text: string) {
  let end = Math.min(text.length, maxChars)
  // Do not split a surrogate pair at the preview boundary.
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--
  // Keep spaces, CRs and the final empty line so formatting changes remain visible.
  const lines = text ? text.slice(0, end).split('\n', maxLines + 1) : []
  const truncated = text.length > end || lines.length > maxLines
  if (lines.length > maxLines) lines.pop()
  return { lines, truncated }
}

/** Compare visible prefixes only. A truncated match cannot establish file equality. */
export function lineDiff(left: string, right: string) {
  const a = preview(left)
  const b = preview(right)
  // Intern once to keep long lines out of the quadratic part of the calculation.
  const ids = new Map<string, number>()
  function id(line: string) {
    if (!ids.has(line)) ids.set(line, ids.size)
    return ids.get(line)!
  }
  const x = a.lines.map(id)
  const y = b.lines.map(id)
  // Suffix LCS lengths. The two preview bounds cap this table at about 2 MB.
  const stride = y.length + 1
  const table = new Uint16Array((x.length + 1) * stride)
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      const k = i * stride + j
      table[k] =
        x[i] === y[j] ? 1 + table[k + stride + 1] : Math.max(table[k + stride], table[k + 1])
    }
  }

  const rows: DiffRow[] = []
  const counts = { added: 0, removed: 0, changed: 0 }
  let i = 0
  let j = 0
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      rows.push({
        kind: 'same',
        left: a.lines[i],
        right: b.lines[j],
        leftNumber: i + 1,
        rightNumber: j + 1,
      })
      i++
      j++
      continue
    }

    // Find the next unchanged anchor, preferring removals on ties for a stable alignment.
    let startLeft = i
    let startRight = j
    while (i < x.length && j < y.length && x[i] !== y[j]) {
      const k = i * stride + j
      if (table[k + stride] >= table[k + 1]) i++
      else j++
    }
    if (i === x.length || j === y.length) {
      i = x.length
      j = y.length
    }

    // Pair replacements within this run. Gaps have no text or line number on the missing side.
    while (startLeft < i || startRight < j) {
      const kind = startLeft === i ? 'added' : startRight === j ? 'removed' : 'changed'
      counts[kind]++
      const row: DiffRow = { kind }
      if (startLeft < i) {
        row.left = a.lines[startLeft]
        row.leftNumber = ++startLeft
      }
      if (startRight < j) {
        row.right = b.lines[startRight]
        row.rightNumber = ++startRight
      }
      rows.push(row)
    }
  }
  return { rows, ...counts, truncated: a.truncated || b.truncated }
}
