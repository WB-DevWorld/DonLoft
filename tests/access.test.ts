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

import { createReview, endReview, reviewLabel } from '../lib/access'

test('new external reviews pin both bytes and name until explicitly replaced', () => {
  const pin = { ...source, ...createReview(source, 7) }
  const changed = {
    ...pin,
    name: 'Unreleased account plan.txt',
    versions: [...pin.versions, draft],
  }
  const copy = linkItem([changed], pin.link!, true)!
  assert.equal(copy.versions[0].src, pinned.src)
  assert.equal(copy.name, source.name)
  assert.equal(copy.reviewLabel, 'Fixed version')
  assert.equal(liveReview({ ...changed, versions: [draft] }), false)
  assert.equal(linkItem([{ ...changed, ...endReview() }], pin.link!, true), undefined)
  const following = { ...changed, ...createReview(changed, 1, 'latest') }
  assert.equal(linkItem([following], pin.link!, true), undefined)
  assert.equal(linkItem([following], following.link!, true)?.versions[0].id, draft.id)
  assert.equal(reviewLabel(following), 'Latest version')
  assert.equal(liveReview(following, following.expires!), false)
  assert.throws(() => createReview(changed, 0))
  assert.throws(() => createReview({ ...changed, from: 'Someone' }, 1))
})

test('published-only review follows an explicitly updated publication and ends on withdrawal', () => {
  const reviewed = {
    ...updated,
    publishedName: source.name,
    name: 'New private title',
    ...createReview(updated, 7, 'approved'),
  }
  const link = reviewed.link!
  const original = linkItem([reviewed], link, true)!
  assert.equal(original.reviewLabel, 'Latest published version')
  assert.equal(original.name, source.name)
  assert.equal(original.versions[0].id, pinned.id)
  for (const field of [
    'reviewPublication',
    'publicId',
    'publishedName',
    'apps',
    'appUses',
    'reviewName',
    'tags',
    'note',
    'grants',
  ])
    assert.ok(!(field in original))
  assert.equal(
    linkItem([{ ...reviewed, publishedVersion: draft.id }], link, true)?.versions[0].id,
    draft.id,
  )
  assert.equal(linkItem([{ ...reviewed, publicId: undefined }], link, true), undefined)
  assert.equal(linkItem([{ ...reviewed, publicId: 'replacement' }], link, true), undefined)
  assert.equal(linkItem([{ ...reviewed, publishedVersion: 'missing' }], link, true), undefined)
  assert.throws(() => createReview({ ...updated, publicId: undefined }, 1, 'approved'))
  assert.equal(linkItem([reviewed], reviewed.publicId!, false)?.name, source.name)
})
