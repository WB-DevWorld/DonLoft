import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchBase, parseBase } from '../lib/akamai'

const catalog = () => ({
  page: 1,
  pages: 1,
  results: 2,
  data: [
    {
      id: 'objectstorage-overage',
      label: 'Object Storage Overage',
      price: { monthly: null, hourly: 0.08 },
      region_prices: [] as { id: string; monthly: number }[],
    },
    {
      id: 'objectstorage',
      label: 'Object Storage',
      price: { monthly: 6.12, hourly: 0.009 },
      region_prices: [{ id: 'br-gru', monthly: 9.12 }],
    },
  ],
})
const url = 'https://api.linode.com/v4/object-storage/types'

test('Akamai isolates USD monthly base, uses UTC and respects only the Frankfurt E3 override', () => {
  const c = catalog()
  assert.deepEqual(parseBase(c, new Date('2026-12-17T00:05:00+01:00')), {
    minimum: 6.12,
    checked: '2026-12-16',
    source: url,
  })
  c.data[1].region_prices.push({ id: 'de-fra-2', monthly: 8.71 })
  assert.equal(parseBase(c).minimum, 8.71)
  c.data[1].region_prices.push({ id: 'de-fra-2', monthly: 8.72 })
  assert.throws(() => parseBase(c))
})

test('Akamai fails closed on ambiguous, incomplete or altered offers', () => {
  const c = catalog()
  const [overage, base] = c.data
  for (const bad of [
    null,
    [],
    { ...c, currency: 'EUR' },
    { ...c, data: [overage, { ...base, price: { monthly: 5, currency: 'EUR' } }] },
    {
      ...c,
      data: [
        overage,
        { ...base, region_prices: [{ id: 'de-fra-2', monthly: 5, currency: 'EUR' }] },
      ],
    },
    { ...c, page: 2 },
    { ...c, pages: 2 },
    { ...c, results: 3 },
    { ...c, data: [base, base] },
    { ...c, data: [overage, overage] },
    { ...c, data: [base, null] },
    { ...c, data: [overage, { ...base, label: 'Object Storage Backup' }] },
    { ...c, data: [overage, { ...base, region_prices: null }] },
    { ...c, data: [overage, { ...base, region_prices: [{}] }] },
  ])
    assert.throws(() => parseBase(bad))
  for (const monthly of [null, 0, -1, Infinity, '1.25', NaN, 1e8]) {
    assert.throws(() => parseBase({ ...c, data: [overage, { ...base, price: { monthly } }] }))
    assert.throws(() =>
      parseBase({
        ...c,
        data: [overage, { ...base, region_prices: [{ id: 'de-fra-2', monthly }] }],
      }),
    )
  }
})

test('Akamai requests a fixed public catalog with no credentials and rejects large or unsuccessful responses', async (t) => {
  const fake = t.mock.method(globalThis, 'fetch', async (u: unknown, o: RequestInit) => {
    assert.equal(u, url)
    assert.equal(o.credentials, 'omit')
    assert.equal(o.referrerPolicy, 'no-referrer')
    assert.equal(o.cache, 'no-store')
    assert.equal(o.redirect, 'error')
    assert.ok(o.signal)
    return Response.json(catalog())
  })
  assert.equal((await fetchBase()).minimum, 6.12)
  fake.mock.mockImplementation(async () => new Response('Offline', { status: 503 }))
  await assert.rejects(fetchBase(), /unavailable/)
  fake.mock.mockImplementation(async () => new Response('a'.repeat(131073)))
  await assert.rejects(fetchBase(), /limit/)
})
