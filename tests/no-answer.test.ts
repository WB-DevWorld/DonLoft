// A server that does not answer is told apart from one that refuses, and never waited for forever.
import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiProblem, apiClient, noAnswer } from '../lib/api'
import { mayOpenSnapshot } from '../lib/remote'

const client = (f: typeof fetch) => apiClient({ base: 'http://api.test', fetch: f })

test('no connection gives words a person can read, not the browser’s', async () => {
  const api = client(async () => {
    throw new TypeError('Failed to fetch')
  })
  const e = await api.endReview('s', 'f').catch((e) => e)
  assert.ok(e instanceof ApiProblem && noAnswer(e))
  assert.match(e.message, /did not answer/)
  // The device's saved file list may open then, as it may when a gateway is down.
  assert.equal(mayOpenSnapshot(e, { scope: 's' }), true)
})

test('a refusal is not mistaken for no answer', async () => {
  const api = client(async () =>
    Response.json({ code: 'no', message: 'Not yours.' }, { status: 403 }),
  )
  const e = await api.endReview('s', 'f').catch((e) => e)
  assert.equal(noAnswer(e), false)
  assert.equal(e.message, 'Not yours.')
})

test('changes to sharing and lists have a time limit, file contents do not', async () => {
  const limited: Record<string, boolean> = {}
  const api = client(async (url, init) => {
    limited[init!.method + ' ' + String(url).split('/v1')[1]] = !!init!.signal
    return Response.json({ items: [] })
  })
  await api.unpublish('s', 'f')
  await api.revoke('s', 'f', 'g')
  await api.access('s', 'f')
  await api.download('s', 'f', 'v')
  await api.copy('s', 'f', null, 'copy')
  assert.deepEqual(limited, {
    'DELETE /scopes/s/items/f/publication': true,
    'DELETE /scopes/s/items/f/access/g': true,
    'GET /scopes/s/items/f/access': true,
    'GET /scopes/s/items/f/versions/v/content?address=1': false,
    'POST /scopes/s/items/f/copy': false,
  })
})
