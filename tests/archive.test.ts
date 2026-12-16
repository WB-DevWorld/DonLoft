import { test } from 'node:test'
import assert from 'node:assert/strict'
import { IDBFactory } from 'fake-indexeddb'
import { unzipSync } from 'fflate'
import { folderArchive } from '../lib/download'
import { getBlob, saveBlob } from '../lib/blobs'
import { upload } from '../lib/model'
import { Item, Version } from '../lib/types'

Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory() })
const v: Version = { id: 'first', date: 1, size: 4, src: 'key', mime: 'text/plain', by: 'You' }
test('archive round-trip preserves paths, Unicode and bytes, without duplicates or deleted files', async () => {
  const paths = [
    'Review/Design/Cover.pdf',
    'Review/Budget/December.csv',
    'Review/Accra • Lagos.txt',
  ]
  let all: Item[] = []
  for (const [i, path] of paths.entries()) {
    const src = 'archive-' + i
    await saveBlob(src, new Blob([new Uint8Array([i, 0, 128, 255])]))
    all = upload(all, { ...v, src }, path, 'personal', null).items
  }
  const root = all[0]
  all.push({ ...all.at(-1)!, id: 'old', name: 'Discarded.txt', trash: 123 })
  const archive = await folderArchive(all, [root, all[2]])
  assert.equal(archive.type, 'application/zip')
  const files = unzipSync(new Uint8Array(await archive.arrayBuffer()))
  assert.deepEqual(
    Object.keys(files).sort(),
    ['Review/', 'Review/Design/', 'Review/Budget/', ...paths].sort(),
  )
  for (const [i, path] of paths.entries()) assert.deepEqual([...files[path]], [i, 0, 128, 255])
})
test('archive rejects oversized, mixed-workspace and colliding selections', async () => {
  const a = upload([], v, 'A?B', 'personal', null).items[0]
  const b = { ...a, name: 'A:B', id: 'other' }
  const huge = { ...a, versions: [{ ...v, size: 201 * 1024 ** 2 }] }
  await assert.rejects(folderArchive([huge], [huge]), /limited/)
  const other = { ...b, space: 'cetech' as const }
  await assert.rejects(folderArchive([a, other], [a, other]), /unavailable/)
  await saveBlob('key', new Blob(['test']))
  await assert.rejects(folderArchive([a, b], [a, b]), /Matching archive paths/)
})
test('missing local bytes are reported and do not produce an incomplete ZIP', async () => {
  const missing = { ...v, src: 'missing' }
  const items = upload([], missing, 'Team/data.txt', 'personal', null).items
  await assert.rejects(getBlob(missing.src), /missing/)
  await assert.rejects(folderArchive(items, [items[0]]), /missing/)
})

test('selection ZIP uses portable paths, preserving a reversible filename map when names change', async () => {
  await saveBlob('key', new Blob(['test']))
  let files = upload([], v, 'CON.txt/NUL.psd', 'personal', null).items
  files = upload(files, v, 'DonLoft-filenames.json', 'personal', null).items
  const zip = unzipSync(new Uint8Array(await (await folderArchive(files, files)).arrayBuffer()))
  assert.ok(zip['_CON.txt/_NUL.psd'])
  assert.equal(new TextDecoder().decode(zip['DonLoft-filenames.json']), 'test')
  const names = JSON.parse(new TextDecoder().decode(zip['_DonLoft-filenames.json']))
  assert.deepEqual(names[1], { original: 'CON.txt/NUL.psd', path: '_CON.txt/_NUL.psd' })
})

test('selection ZIP fails closed on mismatched lengths and points deep paths to workspace export', async () => {
  await saveBlob('key', new Blob(['test']))
  const bad = upload([], { ...v, size: 5 }, 'bad.txt', 'personal', null).items
  await assert.rejects(folderArchive(bad, bad), /size has changed/)
  const deep = upload([], v, 'x'.repeat(120) + '/' + 'y'.repeat(110), 'personal', null).items
  await assert.rejects(folderArchive(deep, deep), /Export workspace/)
})
