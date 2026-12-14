import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linkItem, liveReview, publication, sharedByMe } from '../lib/access'
import { seed, upload } from '../lib/model'
import { latest } from '../lib/types'

const source = seed().items.find((x) => x.publicId)!
const pinned = latest(source)!
const draft = { ...pinned, id: 'private-v2', src: 'unpublished-draft', size: 777, date: 100 }
const updated = {
  ...upload([source], draft, source.name, 'personal', null, source.id).items[0],
  tags: ['private'],
  note: 'draft note',
  link: 'review',
  expires: 500,
  grants: [{ email: 'reviewer@example.test', role: 'Viewer' as const }],
}
test('publication keeps the pinned thumbnail, sort date and bytes while a review follows edits', () => {
  const result = linkItem([updated], source.publicId!, false, 100)!
  assert.deepEqual(result.versions, [pinned])
  assert.equal(result.date, pinned.date)
  assert.equal(latest(publication(updated)!)?.src, pinned.src)
  assert.equal(latest(linkItem([updated], 'review', true, 100)!)?.src, draft.src)
  assert.equal(latest(updated)?.src, draft.src)
  for (const field of ['note', 'tags', 'link', 'publicId', 'grants']) assert.ok(!(field in result))
})
test('links become unavailable on withdrawal, missing pinned version, trash or expiry', () => {
  for (const item of [
    { ...updated, publicId: undefined },
    { ...updated, publishedVersion: 'lost' },
    { ...updated, trash: 1 },
  ]) {
    assert.equal(linkItem([item], source.publicId!, false), undefined)
    assert.equal(publication(item), undefined)
  }
  for (const item of [
    { ...updated, link: undefined },
    { ...updated, expires: undefined },
    { ...updated, trash: 1 },
  ]) {
    assert.equal(linkItem([item], 'review', true, 1), undefined)
  }
  assert.equal(linkItem([updated], 'review', true, 500), undefined)
  assert.equal(linkItem([updated], '', false), undefined)
})
test('expired links stop counting as shares unless an independent grant remains', () => {
  assert.ok(liveReview(updated, 499))
  assert.ok(!liveReview(updated, 500))
  assert.ok(sharedByMe(updated, 501))
  assert.ok(!sharedByMe({ ...updated, grants: [] }, 501))
})
