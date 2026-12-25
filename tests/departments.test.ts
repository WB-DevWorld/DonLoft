import { test } from 'node:test'
import assert from 'node:assert/strict'
import { departmentOf, mayChange, refusedIn } from '../lib/departments'
import type { Entry } from '../lib/api'
import { itemOf } from '../lib/remote'
import type { Item } from '../lib/types'

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id,
  space: 'cetech',
  parent: null,
  name: id,
  date: 0,
  versions: [],
  ...over,
})
const items = [
  item('Finance', { folder: true, department: true, edit: true }),
  item('pay', { parent: 'Finance', edit: true }),
  item('Legal', { folder: true, department: true, edit: false }),
  item('contract', { parent: 'Legal', edit: false }),
  item('loose'),
]
const says = (role: 'owner' | 'editor' | 'viewer', ...ops: Parameters<typeof refusedIn>[0]) =>
  refusedIn(ops, items, role, 'view only')

test('in a department the role there counts, and outside it the role in the workspace', () => {
  assert.equal(says('viewer', { kind: 'rename', id: 'pay', name: 'x' }), '')
  assert.equal(says('viewer', { kind: 'rename', id: 'loose', name: 'x' }), 'view only')
  assert.equal(says('editor', { kind: 'rename', id: 'loose', name: 'x' }), '')
  assert.match(says('editor', { kind: 'trash', id: 'contract' }), /view this department/)
  const star = { kind: 'marks' as const, id: 'loose', starred: true, color: null, tags: [] }
  assert.equal(says('viewer', star), '')
  assert.ok(mayChange('viewer', items[0]) && !mayChange('viewer') && mayChange('editor'))
})

test('moving, copying and adding need the right to change both places', () => {
  assert.equal(says('viewer', { kind: 'folder', id: 'n', name: 'n', parent: 'Finance' }), '')
  assert.equal(says('viewer', { kind: 'folder', id: 'n', name: 'n', parent: null }), 'view only')
  assert.equal(says('viewer', { kind: 'move', id: 'pay', parent: null }), 'view only')
  assert.match(says('editor', { kind: 'move', id: 'loose', parent: 'Legal' }), /view this/)
  const copy = { kind: 'copy' as const, id: 'm', name: 'm' }
  assert.match(says('editor', { ...copy, source: 'contract', parent: null }), /view this/)
  // A copied folder is made first, and the files go into it.
  const made = { kind: 'folder' as const, id: 'n', name: 'n', parent: 'Finance' }
  assert.equal(says('viewer', made, { ...copy, source: 'pay', parent: 'n' }), '')
})

test('a department itself is for the managers, and so is deleting for good', () => {
  for (const o of [
    { kind: 'rename' as const, id: 'Finance', name: 'x' },
    { kind: 'trash' as const, id: 'Finance' },
  ]) {
    assert.match(says('editor', o), /managers can change the department Finance/)
    assert.equal(says('owner', o), '')
  }
  assert.match(says('editor', { kind: 'purge', id: 'pay' }), /delete files forever/)
})

test('the page knows the department of a file and what the server allows there', () => {
  assert.equal(departmentOf(items, 'pay')?.id, 'Finance')
  assert.equal(departmentOf(items, 'loose'), undefined)
  const entry = {
    id: 'f',
    kind: 'folder',
    parentId: null,
    name: 'Finance',
    updatedAt: '2026-12-01T00:00:00Z',
    department: true,
    actions: [],
  } as unknown as Entry
  const seen = itemOf(entry, undefined, { space: 'cetech', me: 'x' } as never)
  assert.deepEqual([seen.department, seen.edit], [true, false])
  assert.equal(itemOf(entry).edit, undefined, 'a personal workspace has no such difference')
})
