import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { apiClient } from '../../lib/api.ts'
import { setup } from './helpers.ts'

/** Faults that only a busy or a large workspace shows (docs/ops/load.md). */
let t: Awaited<ReturnType<typeof setup>>
let base = ''
before(async () => {
  t = await setup({ partSize: 1024 })
  await t.app.listen({ port: 0, host: '127.0.0.1' })
  base = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`
})
after(() => t.close())

// With the embedded database requests take turns anyway; CI runs this on a real server.
test('many files added to one workspace at the same moment all arrive', async () => {
  const api = apiClient({ base, person: 'busy' })
  const s = (await api.scopes())[0]!.id
  const names = Array.from({ length: 16 }, (_, i) => `file ${i}`).sort()
  await Promise.all(names.map((name) => api.upload(s, new Blob([name]), { name, parentId: null })))
  assert.deepEqual((await api.list(s, { view: 'all' })).map((x) => x.name).sort(), names)
})

test('a list read in pages leaves out everything under folders in Trash, however deep', async () => {
  const api = apiClient({ base, person: 'sorter' })
  const s = (await api.scopes())[0]!.id
  const folder = (name: string, parent: string | null) => api.createFolder(s, name, parent)
  const file = (name: string, parentId: string | null) => api.upload(s, new Blob([name]), { name, parentId })
  const open = await folder('open', null)
  const gone = await folder('gone', null)
  const deep = await folder('deep', gone.id)
  const deeper = await folder('deeper', deep.id)
  await Promise.all([file('a', null), file('c', open.id), file('b', open.id), file('x', gone.id), file('y', deeper.id)])
  await api.trash(s, gone)

  const pages = async (query: string) => {
    const names: string[] = []
    let cursor = ''
    do {
      const r = await t.app.inject({ url: `/v1/scopes/${s}/items?limit=1&view=all${query}${cursor}`, headers: { 'x-dev-person': 'sorter' } })
      assert.equal(r.statusCode, 200, r.body)
      names.push(...r.json().items.map((x: { name: string }) => x.name))
      cursor = r.json().nextCursor ? '&cursor=' + r.json().nextCursor : ''
    } while (cursor)
    return names
  }
  assert.deepEqual(await pages(''), ['open', 'a', 'b', 'c'])
  assert.deepEqual(await pages('&query=y'), [])
  await api.restore(s, (await api.list(s, { view: 'trash' }))[0]!)
  assert.deepEqual(await pages(''), ['deep', 'deeper', 'gone', 'open', 'a', 'b', 'c', 'x', 'y'])
  // Gone for good hides it too.
  await api.trash(s, await api.item(s, gone.id))
  await api.purge(s, (await api.list(s, { view: 'trash' }))[0]!)
  assert.deepEqual(await pages(''), ['open', 'a', 'b', 'c'])
})
