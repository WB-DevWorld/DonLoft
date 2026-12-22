import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { apiClient, sha256 } from '../../lib/api.ts'
import { setup } from './helpers.ts'

let t: Awaited<ReturnType<typeof setup>>
let base = ''
before(async () => {
  t = await setup({ partSize: 1024 })
  await t.app.listen({ port: 0, host: '127.0.0.1' })
  base = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`
})
after(() => t.close())

test('an owner can take away every version of everything, Trash and its contents included', async () => {
  const api = apiClient({ base, person: 'leaver' })
  const s = (await api.scopes())[0]!.id
  const put = async (name: string, text: string, parentId: string | null = null) => {
    const done = await api.upload(s, new Blob([text]), { name, parentId })
    return api.item(s, done.fileId)
  }
  const kept = await put('kept.txt', 'one')
  await api.upload(s, new Blob(['two']), { replace: kept })
  const folder = await api.createFolder(s, 'Old', null)
  const inside = await put('inside.txt', 'hidden', folder.id)
  await api.trash(s, folder)
  const gone = await put('gone.txt', 'bye')
  await api.trash(s, gone)
  const trashed = (await api.list(s, { view: 'trash' })).find((x) => x.id === gone.id)!
  await api.purge(s, trashed)

  const all = await api.exportList(s)
  assert.deepEqual(all.map((x) => x.name).sort(), ['Old', 'inside.txt', 'kept.txt'])
  const file = all.find((x) => x.id === inside.id)!
  assert.equal(file.parentId, folder.id)
  assert.ok(file.trashedAt, 'inside a trashed folder counts as in Trash')
  assert.equal(await (await api.exportContent(s, file.versions[0]!.id)).text(), 'hidden')
  // Everyday reads still can't see into Trash.
  await assert.rejects(api.download(s, inside.id, file.versions[0]!.id))

  const versions = all.find((x) => x.id === kept.id)!.versions
  const texts = await Promise.all(versions.map(async (v) => (await api.exportContent(s, v.id)).text()))
  assert.deepEqual(texts, ['one', 'two'])
  assert.equal(versions[1]!.sha256, await sha256(new TextEncoder().encode('two')))

  // Pages join up into the same list.
  const headers = { 'x-dev-person': 'leaver' }
  const names: string[] = []
  let cursor = ''
  do {
    const r = await t.app.inject({ url: `/v1/scopes/${s}/export?limit=1${cursor && '&cursor=' + cursor}`, headers })
    names.push(...r.json().items.map((x: { name: string }) => x.name))
    cursor = r.json().nextCursor ?? ''
  } while (cursor)
  assert.deepEqual(names, all.map((x) => x.name))

  // Nobody else can list or read it, and a purged file's contents are gone.
  const other = apiClient({ base, person: 'someone-else' })
  await assert.rejects(other.exportList(s))
  await assert.rejects(other.exportContent(s, versions[0]!.id))
  await assert.rejects(api.exportContent(s, gone.versionId!))
})
