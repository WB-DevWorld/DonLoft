import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seed } from '../lib/model'
import { latest, type Item } from '../lib/types'
import {
  writeEdition,
  reconcileCollections,
  collectionUses,
  galleryFor,
  withdraw,
} from '../lib/collections'

const { items } = seed()
const file = items.find((x) => x.versions.length > 1)!
const coast = items.find((x) => x.name === 'Coastline.jpg')!
const pin = (x: Item) => ({ itemId: x.id, name: x.name, versionId: latest(x)!.id })
const data = { title: 'Launch', description: 'Approved files', pins: [pin(file)] }
const live = writeEdition('group', 'personal', data, items, true)
const token = live.published!.token

test('gallery hides owner details and pins the original title and bytes after private edits', () => {
  const newer = { ...latest(file)!, id: 'different', src: 'private-blob' }
  const changed = {
    ...file,
    name: 'Internal',
    versions: [...file.versions, newer],
    note: 'owner only',
    tags: ['secret'],
  }
  const gallery = galleryFor([live], [changed], token)!
  assert.equal(gallery.files.length, 1)
  const item = gallery.files[0]
  assert.equal(item.name, file.name)
  assert.equal(item.versions.length, 1)
  assert.equal(latest(item)?.src, latest(file)?.src)
  assert.equal(item.grants, undefined)
  assert.equal(item.tags, undefined)
  assert.equal(item.note, undefined)
  assert.deepEqual(collectionUses([live], file.id), [
    { id: 'group', title: 'Launch', versionId: latest(file)!.id, token },
  ])
})

test('draft changes stay hidden until explicitly published, and withdrawn links never return', () => {
  const updated = { ...data, title: 'Revised', pins: [pin(coast)] }
  const draft = writeEdition('group', 'personal', updated, items, false, live)
  assert.equal(galleryFor([draft], items, token)?.title, 'Launch')
  const pub = writeEdition('group', 'personal', updated, items, true, draft)
  assert.equal(galleryFor([pub], items, token)?.files[0].id, coast.id)
  const off = withdraw(pub)
  assert.deepEqual(off.draft, updated)
  assert.equal(galleryFor([off], items, token), undefined)
  const again = writeEdition('group', 'personal', updated, items, true, off)
  assert.notEqual(again.published?.token, token)
  assert.equal(galleryFor([again], items, token), undefined)
  assert.equal(galleryFor([again], items, ''), undefined)
})

test('trash, purge, loss of a revision and making private permanently remove affected pins', () => {
  for (const changed of [
    [{ ...file, trash: 123 }],
    [],
    [{ ...file, versions: file.versions.slice(0, 1) }],
  ]) {
    assert.equal(galleryFor([live], changed, token), undefined)
    const result = reconcileCollections([live], changed)
    assert.equal(galleryFor(result, items, token), undefined)
    assert.deepEqual(result[0].draft?.pins, [])
  }
  const both = { ...data, pins: [pin(file), pin(coast)] }
  const published = writeEdition('group', 'personal', both, items, true, live)
  const pending = writeEdition('group', 'personal', both, items, false, published)
  const result = reconcileCollections([pending], items, [file.id])
  assert.deepEqual(result[0].draft?.pins, [pin(coast)])
  assert.deepEqual(collectionUses(result, file.id), [])
  assert.equal(galleryFor(result, items, token)?.files[0].id, coast.id)
})

test('publication rejects duplicate, foreign, deleted, missing and incoming entries', () => {
  const incoming = items.find((x) => x.from)!
  const foreign = items.find((x) => x.space === 'cetech' && !x.folder)!
  for (const pins of [
    [],
    [pin(file), pin(file)],
    [pin(incoming)],
    [pin(foreign)],
    [pin(items.find((x) => x.trash)!)],
    [{ ...pin(file), versionId: 'missing' }],
  ]) {
    assert.throws(() => writeEdition('group', 'personal', { ...data, pins }, items, true))
  }
  assert.throws(() =>
    writeEdition('group', 'cetech', { ...data, pins: [pin(foreign)] }, items, true, live),
  )
  assert.throws(() => writeEdition('group', 'personal', { ...data, title: '   ' }, items, false))
  assert.equal(
    writeEdition('group', 'personal', { ...data, pins: [] }, items, false).published,
    undefined,
  )
})
