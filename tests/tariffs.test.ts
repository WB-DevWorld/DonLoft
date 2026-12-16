import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estimate, examples, gib, outlook, quoteCSV, rateBook, type Work } from '../lib/costs'
import {
  base,
  checkRevision,
  labels,
  meters,
  plans,
  researchDate,
  type Revision,
  type Plan,
} from '../lib/prices'

const launch = examples['DonLoft launch']
const cleared = {
  ...launch,
  originals: 0,
  retained: 0,
  derivatives: 0,
  parts: 0,
  direct: 0,
  public: 0,
  other: 0,
  reads: 0,
  writes: 0,
  fx: 1,
}
const calculate = (id: Plan, w: Partial<Work>) => estimate(base(id), { ...cleared, ...w })
function close(actual: number | null, expected: number) {
  assert.ok(
    actual !== null && Math.abs(actual - expected) < 1e-8,
    'Expected ' + expected + ' but received ' + actual,
  )
}

test('Twenty distinct providers, 21 plans and all 12 owner-specified launch comparisons', () => {
  assert.equal(plans.length, 21)
  assert.equal(new Set(plans.map((p) => p.id)).size, 21)
  assert.equal(new Set(plans.map((p) => (p.id === 'ia' ? 'r2' : p.id))).size, 20)
  const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
  const initial = {
    b2: '$4.12',
    e2: '$6.00',
    hetzner: '$7.40',
    wasabi: '$7.99',
    ovh: '$8.84',
    r2: '$8.90',
    spaces: '$11.23',
    scaleway: '$13.75',
    ia: '$19.20',
    azure: '$31.59',
    aws: '$32.10',
    gcs: '$48.53',
  }
  for (const id of Object.keys(initial) as (keyof typeof initial)[]) {
    assert.equal(usd.format(estimate(base(id), launch).total!), initial[id], id)
  }
  close(estimate(base('r2'), launch).total, 8.895)
})

test('Administrator revisions apply to every plan and never modify the shipped rates', () => {
  const edits = plans.map((p) => {
    for (const k of meters(p)) assert.ok(labels(p)[k])
    const rev: Revision = {
      id: p.id,
      rates: { ...p.rates, storage: 1 },
      source: p.source,
      reason: 'Verify tariff',
      checked: researchDate,
      at: researchDate + 'T12:00:00Z',
    }
    checkRevision(rev, researchDate)
    return rev
  })
  const changed = rateBook(edits)
  for (const p of changed) {
    assert.equal(p.rates.storage, 1)
    const busy = { ...launch, originals: 2000 }
    assert.ok(estimate(p, busy).total! > estimate(base(p.id), busy).total!, p.id)
    assert.notEqual(base(p.id).rates.storage, 1)
  }
  const linode = edits.find((x) => x.id === 'akamai')!
  checkRevision(
    { ...linode, source: 'https://api.linode.com/v4/object-storage/types' },
    researchDate,
  )
  assert.throws(() =>
    checkRevision({ ...linode, source: 'https://api.linode.com.example.org/' }, researchDate),
  )
  const output = quoteCSV(changed, launch, edits)
  assert.ok(output.includes('DonLoft v0.3.3'))
  for (const p of plans) assert.ok(output.includes('"' + p.name + '"'))
})

test('OCI shares one allowance across reads, writes and all requests', () => {
  close(
    calculate('oci', { originals: 10 * gib, direct: 10240 * gib, writes: 0.015, reads: 0.035 })
      .total,
    0,
  )
  close(
    calculate('oci', { originals: 11 * gib, direct: 10242 * gib, writes: 0.025, reads: 0.035 })
      .total,
    0.0255 + 0.017 + 0.0034,
  )
  close(
    calculate('oci', {
      originals: gib,
      direct: gib,
      writes: 0.025,
      reads: 0.025,
      allowances: false,
    }).total,
    0.0255 + 0.0085 + 0.017,
  )
})
test('IBM rounds capacity to GiB while charging actual outbound volume and separate request types', () => {
  close(
    calculate('ibm', { originals: gib, direct: 0.5 * gib, writes: 0.001, reads: 0.01 }).total,
    0.0253 + 0.045 + 0.0052 + 0.0042,
  )
  close(calculate('ibm', { originals: gib + 0.001 }).total, 2 * 0.0253)
})
test('Alibaba OSS honors Frankfurt allowances once, including high-volume requests', () => {
  close(
    calculate('alibaba', { originals: 5 * gib, direct: 100 * gib, writes: 100, reads: 500 }).total,
    0,
  )
  close(
    calculate('alibaba', { originals: 6 * gib, direct: 101 * gib, writes: 101, reads: 501 }).total,
    0.017 + 0.07 + 1.4 + 0.14,
  )
  close(
    calculate('alibaba', { originals: gib, direct: gib, writes: 1, reads: 1, allowances: false })
      .total,
    0.017 + 0.07 + 1.4 + 0.14,
  )
})
test('Akamai and Vultr bundles survive the free allowance toggle and use different byte units', () => {
  for (const allowances of [true, false]) {
    close(calculate('akamai', { originals: 250 * gib, direct: 1024 * gib, allowances }).total, 5)
    close(
      calculate('akamai', { originals: 251 * gib, direct: 1025 * gib, allowances }).total,
      5.025,
    )
    close(calculate('vultr', { originals: 1000, direct: 1000, allowances }).total, 18)
    close(calculate('vultr', { originals: 1001, direct: 1001, allowances }).total, 18.028)
  }
})
test('IONOS applies the four marginal transfer prices in euros to binary quantities', () => {
  close(calculate('ionos', { originals: gib, direct: 2048 * gib, fx: 1.14 }).total, 0.007 * 1.14)
  close(
    calculate('ionos', { direct: gib * (153600 + 1), fx: 1.14 }).total,
    (8192 * 0.03 + 40960 * 0.025 + 102400 * 0.02 + 0.015) * 1.14,
  )
  close(calculate('ionos', { direct: gib, allowances: false }).total, 0.03)
})
test('Storj rounds capacity and outbound once each and applies one minimum to the combined bill', () => {
  close(calculate('storj', {}).total, 5)
  close(calculate('storj', { originals: 400, direct: 400 }).total, 5.6)
  close(
    calculate('storj', { originals: 400.1, direct: 400.1, removed: 1, age: 15 }).total,
    802 * 0.007,
  )
  close(
    calculate('storj', { originals: 500, direct: 200, removed: 60, age: 15 }).total,
    730 * 0.007,
  )
  close(calculate('storj', { originals: 500, direct: 200, removed: 60, age: 30 }).total, 5)
})
test('Tigris bills binary daily peak averages, applies operation allowances and includes transfer', () => {
  close(
    calculate('tigris', { originals: 5 * gib, writes: 0.01, reads: 0.1, direct: 150000 }).total,
    0,
  )
  close(
    calculate('tigris', { originals: 6 * gib, writes: 0.011, reads: 0.101, direct: 150000 }).total,
    0.02 + 0.005 + 0.0005,
  )
})
test('Bunny bills viewer delivery including cache hits, and excludes management traffic', () => {
  const w = { originals: 600, direct: 10, public: 100, hits: 100, other: 300 }
  close(calculate('bunny', w).total, 6 + 110 * 0.06)
  close(calculate('bunny', { ...w, hits: 0 }).total, 6 + 110 * 0.06)
  const edge = calculate('bunny', { ...w, cdn: 0.04 })
  close(edge.fees[1], 0.6)
  close(edge.fees[5], 4)
  close(edge.total, 10.6)
  close(calculate('bunny', { other: 5000 }).total, 1)
  close(calculate('bunny', { originals: 80, direct: 10 }).total, 1.4)
  close(outlook(base('bunny'), { ...cleared, ...w }).extra, 0)
})

test('USD request class breakdown reconciles after free calls, rounding and currency conversion', () => {
  const o = calculate('oci', { reads: 0.025, writes: 0.075 })
  close(o.requestFees[0], 0.34 * 0.025 * 0.5)
  close(o.requestFees[1], 0.34 * 0.075 * 0.5)
  const r = calculate('r2', { reads: 10.2, writes: 1.01 })
  assert.deepEqual(r.requestFees, [0.36, 4.5])
  const eur = base('ionos')
  const t = estimate(
    { ...eur, rates: { ...eur.rates, read: 1, write: 2 } },
    { ...cleared, reads: 2, writes: 1, fx: 1.14 },
  )
  assert.deepEqual(t.requestFees, [2.28, 2.28])
  for (const p of plans) {
    const w = { ...launch, event: 0.26 }
    const q = estimate(p, w)
    close(q.requestFees[0] + q.requestFees[1] + w.event * (p.rates.event ?? 0), q.fees[2])
  }
})
