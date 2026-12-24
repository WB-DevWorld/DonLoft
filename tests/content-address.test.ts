import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiProblem, contentAddress } from '../lib/api'

const answer = (r: Response) => {
  const asked: { url: string; range: string }[] = []
  const f = (async (url: string, init: { headers: { Range: string } }) => {
    asked.push({ url, range: init.headers.Range })
    return r
  }) as unknown as typeof fetch
  return { asked, f }
}

test('a large file is fetched from the API when it has no storage address', async () => {
  const { asked, f } = answer(new Response('x', { status: 206 }))
  assert.equal(
    await contentAddress('https://a.test', '/links/t/content?version=v', f),
    'https://a.test/v1/links/t/content?version=v',
  )
  assert.deepEqual(asked, [
    { url: 'https://a.test/v1/links/t/content?version=v&address=1', range: 'bytes=0-0' },
  ])
})

test('and from the storage when the API hands out an address', async () => {
  const type = 'application/vnd.donloft.address+json'
  const body = JSON.stringify({ url: 'https://files.test/x?signed' })
  const { f } = answer(new Response(body, { headers: { 'Content-Type': type } }))
  assert.equal(
    await contentAddress('https://a.test', '/shared/1/content', f),
    'https://files.test/x?signed',
  )
})

test('a refusal is an error the page can show, not a page of its own', async () => {
  const body = JSON.stringify({ code: 'link_unavailable', message: 'This link has ended.' })
  const { f } = answer(new Response(body, { status: 404 }))
  await assert.rejects(
    contentAddress('https://a.test', '/links/t/content', f),
    (e: ApiProblem) => e.status === 404 && e.code === 'link_unavailable',
  )
})
