import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

// Keeps docs/quality complete and its references real. Whether a claim is true needs a reader.
const read = (name: string) => readFileSync('docs/quality/' + name, 'utf8')
const audit = read('EXPERIENCE-AUDIT.md')
const review = read('COMPLETION-REVIEW.md')
const rows = (text: string, id: RegExp) =>
  text
    .split('\n')
    .filter((line) => line.startsWith('| '))
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter((cells) => id.test(cells[1]!))
const span = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => prefix + String(i + 1).padStart(2, '0'))

test('the review answers every principle and requirement once, with a known status', () => {
  const wanted = [
    ...span('P', 20),
    ...span('CX-', 11),
    ...span('CA-', 8),
    ...span('CE-', 11),
    ...span('CT-', 4),
  ]
  const found = rows(review, /^(P\d\d|C[XAET]-\d\d)$/)
  assert.deepEqual(
    found.map((cells) => cells[1]),
    wanted,
  )
  for (const [, id, , status, why] of found) {
    assert.match(status!, /^(Verified|Failed|Unknown|Not applicable)$/, id)
    assert.ok(why, id + ' needs its reason')
  }
})

test('findings have unique numbers in order, a severity and a state, and the next number is right', () => {
  const found = rows(audit, /^DL-\d{3}$/)
  found.forEach(([, id, severity, state], i) => {
    assert.equal(id, 'DL-' + String(i + 1).padStart(3, '0'))
    assert.match(severity!, /^S[1-4]$/, id)
    assert.match(state!, /^(Fixed|Open|Unknown)$/, id)
  })
  assert.equal(
    audit.match(/Next free number: (DL-\d{3})/)?.[1],
    'DL-' + String(found.length + 1).padStart(3, '0'),
  )
  const known = new Set(found.map((cells) => cells[1]))
  for (const name of readdirSync('docs/quality'))
    for (const [id] of read(name)
      .replace(/Next free number: DL-\d{3}/, '')
      .matchAll(/DL-\d{3}/g))
      assert.ok(known.has(id), `${name} names ${id}, which is not in the audit`)
})

test('named proof and linked files exist', () => {
  for (const name of readdirSync('docs/quality')) {
    for (const [, path] of read(name).matchAll(/`((?:api|app|lib|tests|\.github)\/[^`\s]+)`/g))
      assert.ok(existsSync(path!), `${name}: ${path}`)
    for (const [, path] of read(name).matchAll(/\]\((?!https?:|#)([^)#]+)/g))
      assert.ok(existsSync('docs/quality/' + path), `${name}: ${path}`)
  }
})
