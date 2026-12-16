import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  canCompare,
  initialPair,
  switchSide,
  resolvePair,
  comparisonChange,
  sameBytes,
  revisionName,
  type Pair,
} from '../lib/compare'
import { seed, occupied, lifecycle } from '../lib/model'
import { latest, type Item } from '../lib/types'
import { createReview, linkItem, liveReview } from '../lib/access'
import { destination } from '../lib/journeys'

const items = seed().items
const file = items.find((x) => x.name === 'Coastal campaign.pdf')!
const [first, middle, current] = file.versions
const ids: Pair = [first.id, middle.id]
const now = Date.now()
const change = (x: Item, id: string, kind: 'restore' | 'share' | 'publish', days = 7) => ({
  ...x,
  ...comparisonChange(x, x, ids, id, kind, days, now).patch,
})

test('selection starts at the newest pair or the explicitly selected earlier revision', () => {
  assert.equal(destination('compare', false), 'signin')
  assert.equal(destination('compare', true), 'compare')
  assert.deepEqual(initialPair(file), [middle.id, current.id])
  assert.deepEqual(initialPair(file, first.id), [first.id, current.id])
  assert.equal(initialPair(file, 'missing'), undefined)
  assert.deepEqual(switchSide(ids, 0, middle.id), [middle.id, first.id])
  assert.deepEqual(switchSide(ids, 1, current.id), [first.id, current.id])
  assert.deepEqual(resolvePair(file, ids), [first, middle])
})
test('no incoming, trash, folder, read-only, single-version or invalid history can be compared', () => {
  assert.equal(canCompare(file, true), false)
  for (const patch of [
    { from: 'Other' },
    { trash: now },
    { folder: true },
    { versions: [first] },
  ]) {
    const x = { ...file, ...patch }
    assert.equal(canCompare(x), false)
    assert.equal(initialPair(x), undefined)
    assert.equal(resolvePair(x, ids), undefined)
    assert.throws(() => change(x, first.id, 'publish'))
  }
  assert.equal(resolvePair(file, [first.id, first.id]), undefined)
  assert.equal(resolvePair(file, [first.id, 'not-found']), undefined)
  assert.equal(resolvePair({ ...file, versions: [first, first, middle] }, ids), undefined)
  assert.throws(() => change(file, current.id, 'share'))
})
test('pinned review and public page may use different historical versions with newer drafts private', () => {
  const pub = change(file, middle.id, 'publish')
  const both = change(pub, first.id, 'share')
  assert.equal(both.reviewMode, 'pinned')
  assert.equal(latest(both)?.id, current.id)
  assert.equal(both.expires, now + 7 * 86400000)
  const recipient = linkItem([both], both.link!, true, now)!
  assert.deepEqual(recipient.versions, [first])
  assert.equal(canCompare(recipient), false)
  assert.ok(!Object.hasOwn(recipient, 'tags'))
  assert.deepEqual(linkItem([both], both.publicId!, false)?.versions, [middle])
  assert.equal(liveReview(both, both.expires!), false)
  assert.throws(() => change(file, first.id, 'share', 8))
  const revised = change(both, middle.id, 'share', 1)
  assert.notEqual(revised.link, both.link)
  assert.equal(linkItem([revised], both.link!, true, now), undefined)
  assert.equal(revised.publishedVersion, middle.id)
})
test('updating the page preserves its link and changes only publication followers', () => {
  const pub = change(file, middle.id, 'publish')
  const following = { ...pub, ...createReview(pub, 7, 'approved', now) }
  const update = change(following, first.id, 'publish')
  assert.equal(update.publicId, pub.publicId)
  assert.deepEqual(linkItem([update], update.link!, true, now)?.versions, [first])
  assert.equal(latest(update)?.id, current.id)
})
test('restore appends a revision while preserving pinned content and retained byte totals', () => {
  const both = change(change(file, middle.id, 'publish'), first.id, 'share')
  const restored = change(both, middle.id, 'restore')
  assert.equal(restored.versions.length, 4)
  assert.deepEqual(restored.versions.slice(0, 3), both.versions)
  assert.notEqual(latest(restored)!.id, middle.id)
  assert.equal(latest(restored)!.src, middle.src)
  assert.equal(occupied([restored]), occupied([both]))
  assert.equal(restored.reviewVersion, first.id)
  assert.equal(restored.publishedVersion, middle.id)
  assert.throws(() => comparisonChange(file, file, [middle.id, current.id], current.id, 'restore'))
  const off = lifecycle([restored], file.space, [file.id], 'trash')[0]
  assert.equal(linkItem([off], both.link!, true, now), undefined)
})
test('a changed file, context, grant or missing revision invalidates pending confirmation', () => {
  for (const changed of [
    { ...file, id: 'other' },
    { ...file, space: 'cetech' as const },
    { ...file, versions: [first, current] },
    { ...file, link: 'new-link' },
    { ...file, name: 'renamed' },
  ]) {
    for (const action of ['share', 'publish', 'restore'] as const)
      assert.throws(() => comparisonChange(changed, file, ids, first.id, action), /changed/)
  }
})
test('byte comparison handles same length edits and checks beyond the text prefix', async () => {
  const bytes = new Uint8Array(530000)
  const a = new Blob([bytes])
  assert.equal(await sameBytes(a, new Blob([bytes])), true)
  bytes[529999] = 1
  assert.equal(await sameBytes(a, new Blob([bytes])), false)
  assert.equal(await sameBytes(a, new Blob([])), false)
  const signal = AbortSignal.abort()
  await assert.rejects(() => sameBytes(a, new Blob([bytes]), signal))
  assert.equal(revisionName('Campaign.final.pdf', 2), 'Campaign.final-v2.pdf')
  assert.equal(revisionName('Project', 1), 'Project-v1')
})
test('the demo includes three actual PDFs and two equal-size CSVs with different contents', async () => {
  const read = (path: string) => new Blob([readFileSync('public' + path)])
  assert.equal(file.versions.length, 3)
  for (const v of file.versions) assert.equal(read(v.src).size, v.size)
  const csv = items.find((x) => x.name === 'Campaign budget.csv')!
  const [a, b] = csv.versions.map((v) => read(v.src))
  assert.equal(a.size, b.size)
  assert.equal(await sameBytes(a, b), false)
})
