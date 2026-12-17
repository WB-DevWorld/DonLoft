import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  crossover,
  outlook,
  upgradeScenario,
  estimate,
  examples,
  fields,
  misses,
  outbound,
  proposal,
  quoteCSV,
  rateBook,
  stored,
  validateWork,
  workFields,
  type Work,
} from '../lib/costs'
import {
  base,
  checkRates,
  checkRevision,
  importProposal,
  meters,
  plans,
  validDate,
  type Plan,
  type Revision,
} from '../lib/prices'

const day = '2026-12-16'
const GB_PER_GIB = 2 ** 30 / 1e9
const blank: Work = {
  period: day,
  existing: true,
  allowances: true,
  fx: 1,
  budget: 100,
  growth: 0,
  speed: 100,
  exportReads: 0,
  setup: 0,
  originals: 0,
  retained: 0,
  derivatives: 0,
  parts: 0,
  direct: 0,
  other: 0,
  public: 0,
  hits: 0,
  cdn: 0,
  shared: 0,
  reads: 0,
  writes: 0,
  event: 0,
  waiver: 0,
  privateWaiver: 0,
  age: 0,
  removed: 0,
}
const quote = (id: Plan, patch: Partial<Work> = {}) => estimate(base(id), { ...blank, ...patch })
function close(actual: number | null | undefined, expected: number) {
  assert.ok(
    actual != null && Math.abs(actual - expected) <= 1e-10 * Math.max(1, Math.abs(expected)),
    'Expected ' + expected + ', received ' + actual,
  )
}
function change(id: Plan, storage: number): Revision {
  return {
    id,
    rates: { ...base(id).rates, storage },
    source: base(id).source,
    checked: day,
    reason: 'Checked public rate',
    at: '2026-12-16T15:30:00Z',
  }
}

test('Every scenario reconciles to six finite charges or an explicit provider review', () => {
  for (const w of Object.values(examples)) {
    for (const p of plans) {
      const q = estimate(p, w)
      assert.equal(q.fees.length, 6)
      assert.ok(q.fees.every((f) => Number.isFinite(f) && f >= 0))
      if (q.policy) {
        assert.equal(q.total, null)
        assert.equal(q.supplier, null)
      } else {
        close(
          q.total,
          q.fees.reduce((a, b) => a + b, 0),
        )
        close(
          q.supplier,
          q.fees.slice(0, 5).reduce((a, b) => a + b, 0),
        )
      }
    }
  }
})

test('Storage includes every retained copy. Only uncached public bytes reach the origin.', () => {
  const work = {
    ...blank,
    originals: 100,
    retained: 30,
    derivatives: 10,
    parts: 4,
    direct: 75,
    other: 13,
    public: 1000,
    hits: 96,
    cdn: 0.007,
    shared: 2,
  }
  assert.equal(stored(work), 144)
  assert.equal(misses(work), 40)
  assert.equal(outbound(work), 128)
  assert.equal(outbound({ ...work, hits: 100 }), 88)
  assert.equal(outbound({ ...work, hits: 0 }), 1088)
  const q = quote('scaleway', { ...work, fx: 1.25 })
  close(q.fees[0], 144 * 720 * 0.000022 * 1.25)
  close(q.fees[1], 53 * 0.01 * 1.25)
  close(q.fees[5], 9)
  close(q.total, (144 * 720 * 0.000022 + 53 * 0.01) * 1.25 + 9)
  assert.equal(quote('b2', { ...work, fx: 1.25 }).total, quote('b2', work).total)
})

test('Workloads reject invalid numeric values, percentages, switches and impossible dates', () => {
  for (const k of workFields) {
    for (const n of [-1, NaN, Infinity, 1e9 + 1]) assert.throws(() => quote('b2', { [k]: n }), k)
  }
  for (const k of ['waiver', 'privateWaiver', 'hits']) {
    assert.throws(() => quote('b2', { [k]: 100.001 }))
    assert.doesNotThrow(() => quote('b2', { [k]: 100 }))
  }
  for (const fx of [0, 101]) assert.throws(() => quote('b2', { fx }))
  for (const period of ['2026-12-15', '2027-02-29', '2027-13-01', '2027-1-1', '']) {
    assert.throws(() => validateWork({ ...blank, period }))
  }
  assert.ok(validDate('2028-02-29'))
  assert.throws(() => validateWork({ ...blank, allowances: 'yes' } as unknown as Work))
  assert.throws(() => validateWork({ ...blank, existing: 1 } as unknown as Work))
})

test('B2 partner waivers apply to their own traffic before the 3× allowance. Events bill separately.', () => {
  const w = {
    originals: 100,
    direct: 400,
    other: 100,
    public: 1000,
    hits: 80,
    waiver: 75,
    privateWaiver: 25,
    event: 2.5,
  }
  const q = quote('b2', w)
  close(q.waived, 150 + 100)
  close(q.eligible, 450)
  close(q.included, 300)
  close(q.over, 150)
  close(q.total, 90 * 0.00695 + 150 * 0.01 + 1)
  close(quote('b2', { ...w, allowances: false }).total, 100 * 0.00695 + 150 * 0.01 + 1)
  close(quote('b2', { ...w, waiver: 100, privateWaiver: 100 }).eligible, 100)
  close(quote('e2', w).waived, 0)
})

test('B2 crossover matches the OVH bill at the returned eligible traffic level', () => {
  const w = { ...blank, originals: 2000, event: 0.5, fx: 1.2, shared: 4 }
  const threshold = crossover(w, plans)
  assert.ok(threshold && threshold > 6000)
  const target = quote('ovh', w).total
  assert.ok(target)
  close(quote('b2', { ...w, direct: threshold }).total, target)
  close(quote('b2', { ...w, direct: threshold + 100 }).total, target + 1)
  assert.equal(crossover({ ...w, event: 1000 }, plans), undefined)
  const free = change('b2', 0.00695)
  free.rates.egress = 0
  assert.equal(crossover(w, rateBook([free])), undefined)
})

test('OVH Paris uses cumulative GiB-hours, with both progressive thresholds fixed across 30 days', () => {
  const perHour = (gbHours: number) =>
    quote('ovh', { originals: (gbHours / 720) * GB_PER_GIB }).total
  const first = 37_376_000 * 0.00001917
  const second = first + 336_384_000 * 0.00001712
  close(perHour(37_376_000), first)
  close(perHour(37_376_001), first + 0.00001712)
  close(perHour(373_760_000), second)
  close(perHour(373_760_001), second + 0.00001506)
})

test('Hetzner caps its active account fee, pools 720 hours of traffic and bills tenths of a GB', () => {
  close(quote('hetzner').total, 6.49)
  const q = quote('hetzner', { originals: 2000, direct: 8000, allowances: false })
  close(q.included, 1080)
  close(q.total, 6.49 + 720 * 0.0087 + 6.92)
  close(
    quote('hetzner', { originals: 1000.01, direct: 1080.01 }).total,
    6.49 + 0.1 * 0.0000087 * 720 + 0.1 * 0.001,
  )
  const low = change('hetzner', 0.0000087)
  low.rates.floorHour = 0.001
  close(
    estimate(
      rateBook([low]).find((p) => p.id === 'hetzner')!,
      blank,
    ).total,
    0.72,
  )
})

test('Spaces keeps its subscription quota when shared free tiers have already been consumed', () => {
  const w = { originals: 250 * GB_PER_GIB, direct: 1024 * GB_PER_GIB, allowances: false }
  close(quote('spaces', w).total, 5)
  close(
    quote('spaces', { ...w, originals: 255 * GB_PER_GIB, direct: 1026 * GB_PER_GIB }).total,
    5 + 0.1 + 0.02,
  )
  close(quote('scaleway', { direct: 75 }).total, 0)
  close(quote('scaleway', { direct: 75, allowances: false }).total, 0.75)
})

test('IDrive e2 grants 3× active storage even below the subscription floor', () => {
  close(quote('e2', { originals: 100, direct: 300 }).total, 6)
  close(quote('e2', { originals: 100, direct: 301 }).total, 6.01)
  close(quote('e2', { originals: 2000, direct: 8000 }).total, 32)
})

test('Wasabi adds timed deletion after the active floor and withholds totals beyond fair use', () => {
  const w = { originals: 500, direct: 500, removed: 100 * GB_PER_GIB, age: 10 }
  close(quote('wasabi', w).total, 7.99 + (((100 * 80) / 30) * 7.99) / 1024)
  close(quote('wasabi', { ...w, age: 90 }).total, 7.99)
  close(quote('wasabi', { originals: 2048 * GB_PER_GIB }).total, 15.98)
  const excess = quote('wasabi', { ...w, direct: 501 })
  assert.match(excess.policy, /fair use/i)
  assert.equal(excess.total, null)
  assert.equal(excess.supplier, null)
})

test('R2 Standard switches on different dates for new and existing PAYG accounts', () => {
  for (const [existing, period, price] of [
    [false, '2026-12-31', 0.015],
    [false, '2027-01-01', 0.0185],
    [true, '2027-03-14', 0.015],
    [true, '2027-03-15', 0.0185],
  ] as const) {
    close(quote('r2', { existing, period, originals: 110 }).total, 100 * price)
  }
})

test('R2 rounds each operation block independently after allowances. IA includes retrieval and early deletion.', () => {
  close(quote('r2', { originals: 10, reads: 10, writes: 1 }).total, 0)
  close(
    quote('r2', { originals: 10.01, reads: 10.000001, writes: 2.000001 }).total,
    0.015 + 0.36 + 2 * 4.5,
  )
  close(
    quote('r2', { originals: 10, reads: 10, writes: 1, allowances: false }).total,
    0.15 + 3.6 + 4.5,
  )
  const q = quote('ia', {
    originals: 0.4,
    reads: 0.2,
    writes: 0.2,
    other: 0.3,
    public: 20,
    hits: 95,
    removed: 9,
    age: 15,
  })
  close(q.total, 0.01 + 0.9 + 9 + 0.02 + 0.05)
  close(quote('ia', { removed: 9, age: 30 }).total, 0)
})

test('S3 uses marginal storage and Internet tiers, a shared 100 GiB allowance and per-million request units', () => {
  const q = quote('aws', {
    originals: 512_001 * GB_PER_GIB,
    direct: (100 + 153_601) * GB_PER_GIB,
    reads: 1,
    writes: 0.1,
  })
  close(q.fees[0], 51200 * 0.023 + 460800 * 0.022 + 0.021)
  close(q.fees[1], 10240 * 0.09 + 40960 * 0.085 + 102400 * 0.07 + 0.05)
  close(q.fees[2], 0.4 + 0.5)
  close(quote('aws', { direct: 100 * GB_PER_GIB, allowances: false }).total, 9)
})

test('Google egress pricing changes after 10 TiB and 150 TiB with no US allowance', () => {
  close(quote('gcs', { direct: 10241 * GB_PER_GIB }).total, 10240 * 0.12 + 0.11)
  close(quote('gcs', { direct: 153601 * GB_PER_GIB }).total, 10240 * 0.12 + 143360 * 0.11 + 0.08)
})

test('Azure applies GiB storage and decimal GB transfer. Above the final band, request a quote.', () => {
  const w = { originals: 512001 * GB_PER_GIB, direct: 500100 }
  const q = quote('azure', w)
  close(q.fees[0], 51200 * 0.0196 + 460800 * 0.018816 + 0.018032)
  close(q.fees[1], 10000 * 0.087 + 40000 * 0.083 + 100000 * 0.07 + 350000 * 0.05)
  assert.ok(q.total)
  assert.equal(quote('azure', { ...w, direct: 500101 }).total, null)
  assert.equal(quote('azure', { ...w, direct: 500001, allowances: false }).total, null)
})

test('A rate revision needs the exact provider meters and whole days', () => {
  for (const p of plans) {
    assert.doesNotThrow(() => checkRates(p.id, p.rates))
    for (const k of meters(p)) {
      const missing = { ...p.rates }
      delete missing[k]
      assert.throws(() => checkRates(p.id, missing))
      for (const v of [-1, NaN, Infinity, 1e6 + 1])
        assert.throws(() => checkRates(p.id, { ...p.rates, [k]: v }))
    }
    assert.throws(() => checkRates(p.id, { ...p.rates, ...{ spurious: 0 } }))
  }
  assert.throws(() => checkRates('ia', { ...base('ia').rates, days: 12.5 }))
})

test('Operator edits require a reason, valid date and HTTPS provider origin', () => {
  const safe = change('aws', 0.024)
  assert.doesNotThrow(() => checkRevision(safe, day))
  for (const source of [
    'http://aws.amazon.com/',
    'https://aws.amazon.com.example.org/',
    'https://user@aws.amazon.com/',
    'https://aws.amazon.com:8443/',
    'https://prices.azure.com/',
    'https://aws.amazon.com/' + 'a'.repeat(800),
    'invalid',
  ]) {
    assert.throws(() => checkRevision({ ...safe, source }, day))
  }
  for (const patch of [
    { reason: '  ok   ' },
    { reason: 'a'.repeat(301) },
    { checked: '2026-12-17' },
    { checked: '2026-02-31' },
    { at: 'not a timestamp' },
  ]) {
    assert.throws(() => checkRevision({ ...safe, ...patch }, day))
  }
})

test('Repricing compares against the current revision and leaves the shipped price and older book intact', () => {
  const w = { ...blank, originals: 1010 }
  const first = change('b2', 0.008)
  const latest = change('b2', 0.009)
  const previous = rateBook([first])
  const [before, after] = proposal(latest, previous, w)
  close(before.total, 8)
  close(after.total, 9)
  close(
    estimate(
      rateBook([latest, first]).find((p) => p.id === 'b2')!,
      w,
    ).total,
    9,
  )
  close(
    estimate(
      previous.find((p) => p.id === 'b2')!,
      w,
    ).total,
    8,
  )
  close(quote('b2', w).total, 6.95)
})

test('Catalog import accepts only supported providers and meters while preserving the remaining price bands', () => {
  const data = {
    schema: 'donloft.lookup.1',
    provider: 'aws',
    source: 'https://pricing.us-east-1.amazonaws.com/offers/',
    checked: day,
    rates: { storage: 0.012, read: 0.39, write: 4.5 },
  }
  const revision = importProposal(data, day)
  assert.deepEqual(revision.proposed, data.rates)
  assert.deepEqual(revision.rates, { ...base('aws').rates, ...data.rates })
  const azure = importProposal(
    { ...data, provider: 'azure', source: 'https://prices.azure.com/api/retail/prices' },
    day,
  )
  assert.equal(azure.rates.egress, base('azure').rates.egress)
  for (const patch of [
    { schema: 'wrong' },
    { provider: 'r2' },
    { rates: {} },
    { rates: { ...data.rates, egress: 0 } },
    { rates: { ...data.rates, read: -1 } },
    { source: 'https://prices.azure.com/' },
    { checked: '2027-01-01' },
  ]) {
    assert.throws(() => importProposal({ ...data, ...patch }, day))
  }
})

test('CSV preserves pricing inputs, exact native rates, revision provenance and withheld totals', () => {
  const w = { ...blank, originals: 100, direct: 500, shared: 3, fx: 1.19 }
  const rev = change('b2', 0.008123456)
  rev.source = 'https://www.backblaze.com/cloud-storage/pricing?region="EU, Central"'
  rev.checked = '2026-12-15'
  checkRevision(rev, day)
  const book = rateBook([rev])
  const csv = quoteCSV(book, w, [rev])
  const rows = csv
    .split('\r\n')
    .map((line) =>
      Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g), (m) => m[1].replaceAll('""', '"')),
    )
  const header = rows.findIndex((row) => row[0] === 'Provider')
  assert.ok(header > 0)
  for (const key of workFields)
    assert.equal(rows.find((row) => row[0] === fields[key])?.[1], String(w[key]))
  const results = rows.slice(header + 1).map((row) => {
    assert.equal(row.length, rows[header].length)
    return Object.fromEntries(rows[header].map((key, i) => [key, row[i]]))
  })
  assert.equal(results.length, plans.length)
  const get = (id: Plan) => results.find((row) => row.Provider === base(id).name)!
  const b2 = get('b2')
  assert.equal(b2.Source, rev.source)
  assert.equal(b2['Reviewed on'], rev.checked)
  assert.equal(b2['USD per month'], (90 * 0.008123456 + 2 + 3).toFixed(4))
  assert.deepEqual(JSON.parse(b2['Rates per published unit']), rev.rates)
  assert.equal(get('ovh')['Native currency'], 'EUR')
  assert.equal(get('azure')['Egress unit'], 'GB')
  assert.equal(get('wasabi')['USD per month'], '')
  assert.equal(get('wasabi').Outbound, '')
  assert.match(get('wasabi').Status, /fair use/i)
})

test('Decimal sums exactly on a boundary do not add an R2 storage block', () => {
  const revision = { originals: 10.3, retained: 0.4, derivatives: 0.3 }
  close(quote('r2', revision).total, 0.015)
  close(quote('r2', { ...revision, parts: 0.000001 }).total, 0.03)
})

test('A tenth of a GB beyond the Hetzner quota bills once, even after subtracting 1,000 GB', () => {
  const w = { originals: 1000.1, direct: 1080.1 }
  close(quote('hetzner', w).total, 6.49 + 0.1 * 0.0000087 * 720 + 0.1 * 0.001)
  close(
    quote('hetzner', { ...w, parts: 0.000001, other: 0.000001 }).total,
    6.49 + 0.2 * 0.0000087 * 720 + 0.2 * 0.001,
  )
})

test('Decimal traffic sums at the Wasabi policy boundary remain eligible until actual excess', () => {
  const w = { originals: 1.4, direct: 0.1, other: 1.3 }
  close(quote('wasabi', w).total, 7.99)
  assert.equal(quote('wasabi', { ...w, public: 0.000001 }).total, null)
})

test('An imported catalog must supply all three positive prices and string metadata', () => {
  const positive = { storage: 0.015, read: 0.5, write: 3 }
  const valid = {
    schema: 'donloft.lookup.1',
    provider: 'azure',
    source: 'https://prices.azure.com/api/retail/prices',
    checked: day,
    rates: positive,
  }
  for (const key of Object.keys(positive)) {
    const incomplete: Record<string, number> = { ...positive }
    delete incomplete[key]
    for (const rates of [incomplete, { ...positive, [key]: 0 }, { ...positive, [key]: '1' }]) {
      assert.throws(() => importProposal({ ...valid, rates }, day), key)
    }
  }
  assert.throws(() => importProposal({ ...valid, source: [valid.source] }, day))
  assert.throws(() => importProposal({ ...valid, checked: [day] }, day))
  const rev = change('azure', 0.017)
  assert.throws(() => checkRevision({ ...rev, at: [rev.at] } as unknown as Revision, day))
})

test('Growth applies to volume, setup is one-time and fixed overhead stays flat', () => {
  const x = outlook(base('b2'), {
    ...blank,
    originals: 1000,
    allowances: false,
    growth: 100,
    setup: 20,
    shared: 2,
  })
  close(x.first, 20 + 12 * (6.95 + 2))
  close(x.three, 20 + 36 * 2 + 12 * 6.95 * 7)
  close(x.hours, (1000 * 8000) / 360000)
  close(x.extra, 0)
})
test('Forecast switches existing PAYG in March and the new cohort in January', () => {
  const a = { ...blank, originals: 110 }
  close(outlook(base('r2'), a).first, 3 * 1.5 + 9 * 1.85)
  close(outlook(base('r2'), { ...a, existing: false }).first, 1.5 + 11 * 1.85)
})
test('A full exit uses remaining egress and avoids unfinished parts', () => {
  const a = {
    ...blank,
    originals: 500,
    retained: 50,
    derivatives: 50,
    parts: 10,
    direct: 1800,
    exportReads: 1,
  }
  close(outlook(base('b2'), a).extra, 5.7)
  assert.equal(outlook(base('wasabi'), { ...a, direct: 20 }).extra, null)
  close(outlook(base('ia'), a).extra, 6.9)
  assert.equal(outlook(base('b2'), { ...a, speed: 0 }).hours, null)
})

test('Existing local estimates retain their original amounts when forecast fields arrive', () => {
  const { growth, setup, speed, exportReads, ...older } = examples['DonLoft launch']
  const migrated = upgradeScenario(older as Work)
  assert.deepEqual(migrated, examples['DonLoft launch'])
  assert.equal(
    estimate(base('b2'), migrated).total,
    estimate(base('b2'), examples['DonLoft launch']).total,
  )
  assert.throws(() => upgradeScenario({ ...older, originals: -10 } as Work))
})
