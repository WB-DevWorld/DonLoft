import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  capacity,
  category,
  clean,
  descendants,
  lifecycle,
  occupied,
  relocate,
  seed,
  unique,
  upload,
} from '../lib/model'
import { latest } from '../lib/types'
const { items } = seed()
const owned = items.filter((x) => x.space === 'personal')
const folder = owned.find((x) => x.folder)!
const file = owned.find((x) => x.parent === folder.id)!
const version = latest(file)!
const coastline = owned.find((x) => x.name === 'Coastline.jpg')!
const published = owned.find((x) => x.publicId)!
const doc = owned.find((x) => x.name === 'Brand Guidelines.pdf')!
test('rejects empty and unsafe path segments', () => {
  for (const s of ['', '..', '.', 'a/b', 'a\\b', 'a\u0000b', 'z'.repeat(256)])
    assert.throws(() => clean(s))
  assert.equal(clean(' test '), 'test')
})
test('workspace and folder define a case-insensitive naming boundary', () => {
  assert.equal(unique(items, 'personal', null, 'coastline.JPG'), 'coastline (1).JPG')
  assert.equal(unique(items, 'cetech', null, 'Coastline.jpg'), 'Coastline.jpg')
})
test('folder upload recreates hierarchy once without flattening relative paths', () => {
  const a = upload(items, version, 'Reviews/Team/Test.pdf', 'personal', null).items
  const b = upload(a, version, 'Reviews/Team/Test.pdf', 'personal', null).items
  assert.equal(b.length - items.length, 4)
  assert.equal(b.at(-1)?.parent, a.at(-1)?.parent)
  assert.equal(b.at(-1)?.name, 'Test (1).pdf')
})
test('moves preserve identities and reject other workspaces', () => {
  const moved = relocate(items, 'personal', [coastline.id], folder.id, false).find(
    (x) => x.id === coastline.id,
  )!
  assert.equal(moved.parent, folder.id)
  assert.equal(latest(moved)?.id, latest(coastline)?.id)
  assert.throws(() => relocate(items, 'cetech', [file.id], null, false))
  assert.throws(() => upload(items, version, 'image.jpg', 'cetech', folder.id))
})
test('cannot put a folder into itself or a descendant', () => {
  const next = upload(items, version, 'Nested/Doc.pdf', 'personal', folder.id).items
  for (const dest of [folder.id, next.at(-1)!.parent])
    for (const copy of [false, true])
      assert.throws(() => relocate(next, 'personal', [folder.id], dest, copy))
})
test('copy creates independent current version and drops access', () => {
  const copy = relocate(items, 'personal', [doc.id], null, true).at(-1)!
  assert.notEqual(copy.id, doc.id)
  assert.equal(copy.versions.length, 1)
  assert.notEqual(latest(copy)?.id, latest(doc)?.id)
  assert.equal(latest(copy)?.src, latest(doc)?.src)
  assert.equal(copy.grants, undefined)
})
test('a change of current version cannot repoint a publication', () => {
  const v = { ...latest(published)!, id: 'second' }
  const next = upload(items, v, 'new.jpg', 'personal', null, published.id).items.find(
    (x) => x.id === published.id,
  )!
  assert.equal(next.publishedVersion, latest(published)?.id)
  assert.equal(latest(next)?.id, 'second')
  assert.throws(() => upload(items, version, 'unrelated.pdf', 'personal', null, published.id))
})
test('quota counts retained content including trash but excludes incoming files', () => {
  const personal = owned.filter((x) => !x.from)
  assert.equal(occupied(owned), occupied(personal))
  assert.equal(occupied(owned), occupied(lifecycle(owned, 'personal', [doc.id], 'trash')))
  assert.throws(() => upload(items, { ...version, size: capacity }, 'huge.pdf', 'personal', null))
})
test('trash and restore revoke review grants and publication', () => {
  const demo = { ...published, grants: doc.grants, link: 'test', offline: true }
  const next = lifecycle(
    lifecycle([demo], 'personal', [demo.id], 'trash'),
    'personal',
    [demo.id],
    'restore',
  )[0]
  assert.equal(next.trash, undefined)
  assert.equal(next.link, undefined)
  assert.equal(next.publicId, undefined)
  assert.equal(next.grants?.length, 0)
  assert.equal(next.offline, false)
})
test('independently trashed children survive purging a folder', () => {
  const a = lifecycle(items, 'personal', [file.id], 'trash')
  const b = lifecycle(a, 'personal', [folder.id], 'trash')
  const c = lifecycle(b, 'personal', [folder.id], 'purge')
  assert.ok(c.some((x) => x.id === file.id && x.trash && !x.parent))
  assert.ok(!c.some((x) => x.parent === folder.id))
})
test('copying a folder reproduces live descendants once', () => {
  const copied = relocate(items, 'personal', [folder.id, file.id], null, true)
  assert.equal(copied.length - items.length, descendants(items, [folder.id]).length)
})
test('display category follows MIME and new browser fixtures keep distinct IDs', () => {
  assert.equal(category(coastline), 'Images')
  assert.equal(category(folder), 'Folders')
  assert.equal(new Set(items.map((x) => x.id)).size, items.length)
})

test('file revisions accept MIME parameters but require the same underlying media type', () => {
  const first = { ...version, mime: 'text/plain; charset=utf-8' }
  const next = { ...version, id: 'revision-two', mime: 'Text/Plain' }
  const group = upload([], first, 'Text.txt', 'personal', null).items
  const added = upload(group, next, 'Updated.txt', 'personal', null, group[0].id)
  assert.deepEqual(added.items[0].versions, [first, next])
  assert.equal(category(added.items[0]), 'Documents')
  assert.throws(
    () =>
      upload(group, { ...next, mime: 'text/html' }, 'Updated.txt', 'personal', null, group[0].id),
    /same file type/,
  )
})

test('a restore at full capacity adds a revision while only distinct bytes count toward storage', () => {
  const start = { ...version, id: 'v1', src: 'key-1', size: capacity - 1 }
  const next = { ...version, id: 'v2', src: 'key-2', size: 1 }
  const history = { ...doc, versions: [start, next] }
  const restored = upload(
    [history],
    { ...start, id: 'v3' },
    history.name,
    'personal',
    null,
    history.id,
  ).items
  assert.equal(occupied(restored), capacity)
  assert.equal(restored[0].versions.length, 3)
  assert.throws(
    () =>
      upload(
        restored,
        { ...next, id: 'v4', src: 'key-3' },
        history.name,
        'personal',
        null,
        history.id,
      ),
    /full/,
  )
  assert.throws(
    () => upload(restored, { ...next, size: 23 }, history.name, 'personal', null, history.id),
    /changed/,
  )
  assert.throws(() => relocate(restored, 'personal', [history.id], null, true), /space/)
  const tiny = { ...history, versions: [next, { ...next, id: 'v5' }] }
  assert.equal(occupied([tiny]), 1)
  assert.equal(occupied(relocate([tiny], 'personal', [tiny.id], null, true)), 2)
})

test('trash, recover and copy do not reissue app uses or review pins', () => {
  const item = {
    ...doc,
    apps: ['Matlao'],
    appUses: [
      {
        app: 'Matlao',
        entry: 'Matlao',
        purpose: 'Draft',
        id: 'demo',
        versionId: doc.versions[0].id,
        expires: 99,
        target: 'Post',
        revision: 1,
      },
    ],
    link: 'grant',
    reviewVersion: doc.versions[0].id,
    reviewPublication: 'old',
    reviewMode: 'approved' as const,
  }
  const trashed = lifecycle([item], 'personal', [item.id], 'trash')
  const recovered = lifecycle(trashed, 'personal', [item.id], 'restore')
  const copy = relocate([item], 'personal', [item.id], null, true).at(-1)!
  for (const entry of [...trashed, ...recovered, copy]) {
    assert.equal(entry.reviewMode, undefined)
    assert.equal(entry.reviewPublication, undefined)
    assert.equal(entry.reviewVersion, undefined)
    assert.equal(entry.appUses, undefined)
    assert.equal(entry.link, undefined)
  }
})
