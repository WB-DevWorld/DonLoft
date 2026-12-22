import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listItems, type Listing } from '../lib/listing'
import type { Item } from '../lib/types'

const base: Listing = {
  page: 'Private',
  searching: false,
  scope: 'All files',
  search: '',
  filter: 'All types',
  time: 'Any time',
  extra: 'Any access',
  minSize: 'Any size',
  tab: 'All',
  here: null,
  sort: 'Name',
  asc: true,
  collections: [],
  now: 10_000,
}
const item = (id: string, more: Partial<Item> = {}): Item => ({
  id,
  name: id,
  space: 'personal',
  parent: null,
  date: 1,
  versions: [],
  ...more,
})
const items = [
  item('b.txt'),
  item('a.txt', { star: true }),
  item('Docs', { folder: true }),
  item('inner.txt', { parent: 'Docs' }),
  item('gone.txt', { trash: 5 }),
  item('Old', { folder: true, trash: 4 }),
  item('old-child.txt', { parent: 'Old', trash: 4 }),
]
const names = (o: Partial<Listing>) =>
  listItems(items, { ...base, ...o }).ordered.map((x) => x.name)

test('the Private page lists the open folder, folders first, sorted by name', () => {
  assert.deepEqual(names({}), ['Docs', 'a.txt', 'b.txt'])
  assert.deepEqual(names({ here: 'Docs' }), ['inner.txt'])
  assert.deepEqual(names({ asc: false }), ['Docs', 'b.txt', 'a.txt'])
})

test('Trash lists only the top trashed item, and Starred only starred items', () => {
  assert.deepEqual(names({ page: 'Trash' }), ['Old', 'gone.txt'])
  assert.deepEqual(names({ page: 'Starred' }), ['a.txt'])
})

test('a search matches every word, includes folder names on the path and skips Trash', () => {
  assert.deepEqual(names({ searching: true, search: 'inner' }), ['inner.txt'])
  assert.deepEqual(names({ searching: true, search: 'docs inner' }), ['inner.txt'])
  assert.deepEqual(names({ searching: true, search: 'gone' }), [])
  assert.deepEqual(names({ searching: true, search: '', scope: 'Starred' }), ['a.txt'])
})
