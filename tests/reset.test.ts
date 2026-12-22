import { test } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'

// A storage whose saved entries are its own keys, as in a browser, so Object.keys lists them.
function storage(): Storage {
  const s = {} as Record<string, string>
  Object.defineProperties(s, {
    getItem: { value: (k: string) => (k in s ? s[k] : null) },
    setItem: { value: (k: string, v: string) => void (s[k] = String(v)) },
    removeItem: { value: (k: string) => void delete s[k] },
  })
  return s as unknown as Storage
}
globalThis.localStorage = storage()
globalThis.sessionStorage = storage()

test('reset removes stored bytes and every DonLoft key, and keeps other sites’ keys', async () => {
  const { CONNECTED_KEY, DEMO_KEY, resetLocalData } = await import('../lib/store')
  const { saveBlob, getBlob } = await import('../lib/blobs')
  const { sessionKey, workspaceKey } = await import('../lib/journeys')
  for (const k of [DEMO_KEY, CONNECTED_KEY, 'dl33-dark', 'dl33-start', workspaceKey, sessionKey])
    localStorage.setItem(k, 'x')
  localStorage.setItem('other-app', 'keep')
  sessionStorage.setItem('donloft:transfers:v33', '[]')
  await saveBlob('local:1', new Blob(['hello']))
  await resetLocalData()
  assert.deepEqual(Object.keys(localStorage), ['other-app'])
  assert.equal(sessionStorage.getItem('donloft:transfers:v33'), null)
  await assert.rejects(getBlob('local:1'))
})
