// Which pictures a client page may show as its logo, and what goes with one (docs/client-pages.md).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { logoLoss, logoPictures, logoUses } from '../lib/logos'
import type { Item } from '../lib/types'

const item = (id: string, mime: string, more: Partial<Item> = {}): Item => ({
  id,
  space: 'personal',
  parent: null,
  name: id,
  date: 1,
  versions: [{ id: id + '-v', date: 1, by: 'Ama', size: 10, mime, src: '/' + id }],
  ...more,
})

test('a picture that clients may not see is not offered as a logo, and the person hears why', () => {
  const folder = item('dep', '', { folder: true, department: true, versions: [] })
  const items = [
    item('old', 'image/png'),
    item('new', 'image/webp', { date: 5 }),
    item('drawing', 'image/svg+xml'),
    item('text', 'text/plain'),
    item('trashed', 'image/png', { trash: 1 }),
    folder,
    item('sensitive', 'image/png', { sensitive: { kind: 'identity' } }),
    item('inside', 'image/jpeg', { parent: 'dep' }),
    item('blocked', 'image/png', {
      takenDown: { reason: 'copyright', message: 'Not yours.', at: '2026-12-31T00:00:00Z' },
    }),
  ]
  const { usable, refused } = logoPictures(items)
  assert.deepEqual(
    usable.map((x) => x.id),
    ['new', 'old'],
  )
  // Trash is no choice at all, and the other kinds never were one.
  assert.equal(refused, 3)
})

test('the warning counts the pages of everything inside a folder', () => {
  const items = [
    item('f', '', { folder: true, versions: [] }),
    item('a', 'image/png', { parent: 'f', logos: 2 }),
    item('b', 'image/png', { logos: 1 }),
  ]
  assert.deepEqual(
    [logoUses(items, ['f']), logoUses(items, ['b']), logoUses(items, ['f', 'b'])],
    [2, 1, 3],
  )
  assert.match(logoLoss(1), /from a client page\./)
  assert.match(logoLoss(3), /from 3 client pages\./)
})
