import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  annotationScope,
  applyAnnotation,
  relativePoint,
  position,
  visualType,
  maxComment,
  type AnnotationChange,
} from '../lib/annotations'
import { seed } from '../lib/model'
import { createReview, endReview, linkItem } from '../lib/access'
import { comparisonChange, type Pair } from '../lib/compare'
import { type Item, latest } from '../lib/types'

const file = seed().items.find((x) => x.name === 'Coastal campaign.pdf')!
const [first, second, current] = file.versions
const pair: Pair = [first.id, second.id]
const now = Date.now()
const fixed = {
  ...file,
  ...comparisonChange(file, file, pair, first.id, 'share', 7, now, true).patch,
}
const token = fixed.link!,
  room = fixed.reviewRoom!,
  versionId = first.id
const anchor = position(2, { x: 0.54, y: 0.66 }, { x: 0.29, y: 0.37 })
const post = { kind: 'post', versionId, text: '   Move the date   ', anchor, room } as const

test('pin and reverse drag geometry ignores letterbox, scroll and zoom and clamps to the page', () => {
  const start = relativePoint(150, 100, { left: 50, top: 50, width: 400, height: 100 })
  assert.deepEqual(start, { x: 0.25, y: 0.5 })
  assert.deepEqual(relativePoint(100, 60, { left: -100, top: -40, width: 800, height: 200 }), start)
  assert.deepEqual(position(2, start), { x: 0.25, y: 0.5, width: 0, height: 0, page: 2 })
  const end = relativePoint(-20, 500, { left: 50, top: 50, width: 400, height: 100 })
  assert.deepEqual(position(1, start, end), { x: 0, y: 0.5, width: 0.25, height: 0.5, page: 1 })
  assert.throws(() => relativePoint(0, 0, { left: 0, top: 0, width: 0, height: 0 }))
})

test('fixed link opt-in starts one non-token discussion tied to one earlier version', () => {
  assert.ok(token && room && token !== room)
  const direct = { ...file, ...createReview(file, 7, 'pinned', now, true) }
  assert.equal(annotationScope(direct, [], direct.link)?.reviewVersion, current.id)
  assert.ok(!('reviewRoom' in linkItem([fixed], token, true)!))
  assert.equal(linkItem([fixed], token, true)?.versions[0].id, versionId)
  const threads = applyAnnotation(fixed, [], post, token, now)
  assert.deepEqual(threads[0].anchor, anchor)
  assert.equal(threads[0].messages[0].author, 'Reviewer')
  assert.equal(threads[0].messages[0].text, 'Move the date')
  assert.equal(JSON.stringify(threads).includes(token), false)
  const scope = annotationScope(fixed, threads, token, now)
  assert.equal(scope?.reviewer, true)
  assert.equal(scope?.threads.length, 1)
  assert.throws(() =>
    applyAnnotation(fixed, threads, { ...post, versionId: current.id }, token, now),
  )
  assert.throws(() => applyAnnotation(fixed, threads, { ...post, room: undefined }, token, now))
  assert.throws(() => applyAnnotation(fixed, threads, { ...post, room: token }, token, now))
})

test('private owner notes, other rooms, files, workspaces and revisions stay outside a link', () => {
  const initial = applyAnnotation(fixed, [], { ...post, room: undefined })
  const owner = initial[0]
  const unrelated = [
    owner,
    { ...owner, itemId: 'different', room },
    { ...owner, space: 'cetech' as const, room },
    { ...owner, room: 'other' },
    { ...owner, versionId: second.id, room },
  ]
  const threads = applyAnnotation(fixed, unrelated, post, token)
  assert.deepEqual(annotationScope(fixed, threads, token)?.threads, [threads.at(-1)])
  assert.throws(() =>
    applyAnnotation(
      fixed,
      threads,
      { kind: 'reply', threadId: owner.id, text: 'Spy', versionId },
      token,
    ),
  )
  assert.equal(annotationScope(fixed, threads)?.threads.length, 4)
  assert.equal(annotationScope({ ...fixed, from: 'Incoming' }, threads), undefined)
})

test('view-only, changing, public, deleted, expired and revoked links cannot comment', () => {
  const cases: Item[] = [
    { ...file, ...createReview(file, 7, 'pinned', now) },
    { ...file, ...createReview(file, 1, 'latest', now, true) },
    { ...fixed, reviewMode: 'latest' },
    {
      ...fixed,
      reviewMode: 'approved',
      reviewPublication: 'pub',
      publicId: 'pub',
      publishedVersion: versionId,
    },
    { ...fixed, trash: now },
    { ...fixed, expires: now },
    { ...fixed, ...endReview() },
    { ...fixed, versions: [current] },
  ]
  for (const data of cases) {
    const key = data.link || token
    assert.equal(annotationScope(data, [], key, now), undefined)
    assert.throws(() => applyAnnotation(data, [], post, key, now))
  }
  for (const key of ['', 'bad', 'public']) {
    assert.equal(annotationScope({ ...fixed, publicId: 'public' }, [], key, now), undefined)
  }
  const threads = applyAnnotation(fixed, [], post, token, now)
  const fresh = {
    ...fixed,
    ...comparisonChange(fixed, fixed, pair, versionId, 'share', 7, now, true).patch,
  }
  assert.notEqual(fresh.reviewRoom, room)
  assert.deepEqual(annotationScope(fresh, threads, fresh.link, now)?.threads, [])
  assert.throws(() => applyAnnotation(fresh, threads, post, token, now))
  assert.throws(() => applyAnnotation(fresh, threads, post, undefined, now))
  assert.equal(annotationScope(fresh, threads)?.threads.length, 1)
  assert.throws(() =>
    applyAnnotation(fresh, threads, {
      kind: 'reply',
      threadId: threads[0].id,
      text: 'old',
      versionId,
    }),
  )
})

test('thread replies and owner-only resolution are revision specific and immutable', () => {
  const original = applyAnnotation(fixed, [], post, token)
  const threadId = original[0].id
  const reply: AnnotationChange = { kind: 'reply', threadId, versionId, text: 'Fixed.' }
  const resolve: AnnotationChange = { kind: 'status', threadId, versionId, resolved: true }
  const replied = applyAnnotation(fixed, original, reply)
  assert.equal(original[0].messages.length, 1)
  assert.equal(replied[0].messages[1].author, 'Owner')
  assert.throws(() => applyAnnotation(fixed, replied, { ...reply, versionId: second.id }))
  assert.throws(() => applyAnnotation(fixed, replied, resolve, token))
  const closed = applyAnnotation(fixed, replied, resolve)
  assert.equal(closed[0].resolved, true)
  assert.throws(() => applyAnnotation(fixed, closed, reply, token))
  const reopened = applyAnnotation(fixed, closed, { ...resolve, resolved: false })
  assert.equal(applyAnnotation(fixed, reopened, reply, token)[0].messages.length, 3)
  const restored = { ...fixed, ...comparisonChange(fixed, fixed, pair, first.id, 'restore').patch }
  assert.equal(latest(restored)?.src, first.src)
  assert.ok(
    annotationScope(restored, reopened)?.threads.every((t) => t.versionId !== latest(restored)?.id),
  )
  assert.throws(() =>
    applyAnnotation(restored, reopened, { ...reply, versionId: latest(restored)!.id }),
  )
})

test('invalid text, malformed geometry and incompatible anchors are rejected', () => {
  for (const text of [' ', ' '.repeat(20), 'x'.repeat(maxComment + 1)])
    assert.throws(() => applyAnnotation(fixed, [], { ...post, text }))
  for (const invalid of [
    { page: -1 },
    { page: 1.3 },
    { x: NaN },
    { y: -0.1 },
    { width: Infinity },
    { x: 0.9, width: 0.2 },
    { width: 0, height: 0.2 },
  ]) {
    assert.throws(() => applyAnnotation(fixed, [], { ...post, anchor: { ...anchor, ...invalid } }))
  }
  const photo = { ...fixed, versions: [{ ...first, mime: 'IMAGE/PNG' }] }
  assert.equal(visualType(photo.versions[0]), 'image')
  assert.throws(() => applyAnnotation(photo, [], post))
  assert.ok(applyAnnotation(photo, [], { ...post, anchor: { ...anchor, page: 1 } }))
  const textFile = { ...fixed, versions: [{ ...first, mime: 'text/plain' }] }
  assert.throws(() => applyAnnotation(textFile, [], post))
  assert.ok(applyAnnotation(textFile, [], { ...post, anchor: undefined }, token))
})
