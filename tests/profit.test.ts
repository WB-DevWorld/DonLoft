import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allocate,
  cents,
  check,
  demo,
  empty,
  groupRows,
  parseInventory,
  parseUsage,
  poolKey,
  reportCSV,
  reprice,
  split,
  summarize,
  usageCSV,
  type Bill,
  type Ledger,
  type Usage,
} from '../lib/profit'
import { plans, type Plan } from '../lib/prices'

const row = (id: string, values: Partial<Usage> = {}): Usage => ({
  ...empty,
  id,
  customer: 'Sample',
  workspace: 'Studio',
  app: 'Matlao',
  ...values,
})
const ledger = (lines: Usage[], opts: Partial<Ledger> = {}): Ledger => ({
  ...demo(),
  shared: 0,
  target: 40,
  lines,
  ...opts,
})
const bill = (amount: number, plan: Plan = 'b2', account = 'Primary'): Bill => ({
  plan,
  account,
  amount,
  reference: 'Meter-445',
})
const total = (d: Ledger) => summarize(allocate(d).items, d.target)
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

test('Customer, workspace, app and account views reconcile to one revenue and cost ledger', () => {
  const d = ledger(
    [
      row('1', { gb: 1, public: 40, hit: 90, earned: 43, credits: 3, extra: 38 }),
      row('2', { gb: 1, direct: 1, workspace: 'Commerce', app: 'CETECH', earned: 60, extra: 10 }),
      row('3', { gb: 1, direct: 1, app: 'MindMesh', extra: 3, internal: 26 }),
    ],
    { shared: 18, driver: 'traffic' },
  )
  const { items } = allocate(d)
  assert.deepEqual(
    items.map((x) => x.shared),
    [1200, 300, 300],
  )
  const s = summarize(items, d.target)
  assert.equal(s.internal, 2600)
  assert.equal(s.margin, 31)
  assert.equal(s.gap, 1500)
  for (const view of ['customer', 'workspace', 'app', 'plan'] as const) {
    const rows = groupRows(items, view, d.target)
    assert.equal(sum(rows.map((x) => x.revenue)), 10000)
    assert.equal(sum(rows.map((x) => x.cost!)), 6900)
    assert.equal(sum(rows.map((x) => x.profit!)), 3100)
  }
  const apps = groupRows(items, 'app', d.target)
  assert.equal(apps.find((x) => x.name === 'Matlao')?.gap, 4334)
  assert.equal(apps.find((x) => x.name === 'MindMesh')?.margin, null)
  const studio = groupRows(items, 'workspace', d.target).find((r) => r.name === 'Studio')
  assert.equal(studio?.profit, -1600)
})

test('Free usage, fully credited revenue and excess refunds retain dollar losses without dividing by zero', () => {
  for (const [earned, credits, net] of [
    [0, 0, 0],
    [1, 1, 0],
    [1, 1.03, -3],
  ]) {
    const s = total(ledger([row('1', { earned, credits, internal: 20, extra: 1.01 })]))
    assert.equal(s.revenue, net)
    assert.equal(s.profit, net - 101)
    assert.equal(s.margin, null)
    assert.equal(s.gap, 169 - net)
  }
})

test('Storage includes retained bytes. Shared costs with no usage fall back evenly in stable ID order', () => {
  const d = ledger([row('B', { gb: 2 }), row('A', { retained: 1 })], { shared: 0.07 })
  assert.deepEqual(
    allocate(d).items.map((x) => [x.row.id, x.shared]),
    [
      ['A', 2],
      ['B', 5],
    ],
  )
  const zero = allocate({ ...d, driver: 'traffic' })
  assert.equal(zero.fallback, true)
  assert.deepEqual(
    zero.items.map((r) => r.shared),
    [4, 3],
  )
  assert.equal(allocate({ ...d, shared: 0, driver: 'traffic' }).fallback, false)
})

test('Equal workspace allocations preserve cents even for a workspace with many small rows', () => {
  const lines = Array.from({ length: 120 }, (_, i) => {
    const who = i < 60 ? 'A' : 'B'
    return row(who + i, { customer: who })
  })
  const d = ledger(lines, { shared: 1, driver: 'workspace' })
  const groups = groupRows(allocate(d).items, 'workspace', 40)
  assert.deepEqual(
    groups.map((x) => x.shared),
    [50, 50],
  )
  assert.equal(new Set(groups.map((x) => x.context)).size, 2)
})

test('Largest remainder reconciles cents deterministically, including zero weights and half-cent rounding', () => {
  assert.equal(cents(8.895), 890)
  assert.deepEqual(split(2, [0, 0, 0]), [1, 1, 0])
  assert.deepEqual(split(7, [1, 1, 2, 0]), [2, 2, 3, 0])
  for (let n = 1; n <= 120; n++) {
    const values = split(
      15477,
      Array.from({ length: n }, (_, j) => (j % 11) / 7),
    )
    assert.ok(values.every(Number.isSafeInteger))
    assert.equal(sum(values), 15477)
  }
  for (const weight of [Infinity, -1, NaN]) assert.throws(() => split(1, [weight]))
  assert.throws(() => split(1.2, [1, 1]))
})

test('Round the R2 allowance once per account and plan, keeping other accounts separate', () => {
  const d = ledger([
    row('A', { plan: 'r2', gb: 10 }),
    row('B', { plan: 'r2', gb: 10 }),
    row('C', { plan: 'r2', gb: 10, account: 'Secondary' }),
  ])
  const { items, pools } = allocate(d)
  assert.equal(pools.length, 2)
  assert.deepEqual(
    items.map((r) => r.provider),
    [8, 7, 0],
  )
  assert.equal(summarize(items.slice(1), d.target).provider, 7)
  assert.equal(total({ ...d, allowances: false }).provider, 45)
  assert.equal(total({ ...d, asOf: '2027-01-01', existing: false }).provider, 19)
})

test('Cache-hit percentages are weighted by public bytes, private downloads remain uncached', () => {
  const d = ledger([row('A', { public: 900, hit: 100 }), row('B', { public: 100, direct: 20 })])
  const { items, pools } = allocate(d)
  assert.equal(pools[0].input.hits, 90)
  assert.deepEqual(
    items.map((i) => i.provider),
    [0, 120],
  )
  assert.equal(summarize(items, d.target).egress, 120)
})

test('An unused R2 read allowance cannot attract the paid write cost', () => {
  const d = ledger([row('A', { plan: 'r2', reads: 10 }), row('B', { plan: 'r2', writes: 1.1 })])
  assert.deepEqual(
    allocate(d).items.map((i) => i.provider),
    [0, 450],
  )
})

test('App delivery on bunny.net includes public cache hits when allocating CDN fees', () => {
  const d = ledger([
    row('A', { plan: 'bunny', public: 100, hit: 100 }),
    row('B', { plan: 'bunny', direct: 50 }),
  ])
  assert.deepEqual(
    allocate(d).items.map((r) => r.provider),
    [600, 300],
  )
})

test('Every provider component and share reconciles to cents even after rate overrides or reordered imports', () => {
  const d = demo()
  d.bills = [bill(123.45, 'r2')]
  const { items, pools } = allocate(d)
  assert.deepEqual(items, allocate({ ...d, lines: [...d.lines].reverse() }).items)
  assert.equal(sum(items.map((r) => r.shared)), cents(d.shared))
  for (const p of pools) {
    assert.ok(p.used !== null)
    assert.equal(sum(p.items.map((x) => x.provider!)), p.used)
    for (const i of p.items) assert.equal(sum(i.drivers), i.provider)
  }
  const adjusted = pools.find((p) => p.plan === 'r2')!
  assert.equal(adjusted.used, 12345)
  assert.notEqual(adjusted.listed, adjusted.used)
})

test('A policy gate blocks totals and export until a matching bill supplies the missing cost', () => {
  const d = ledger([
    row('A', { plan: 'wasabi', gb: 50, direct: 99, earned: 30 }),
    row('B', { gb: 20 }),
  ])
  const a = allocate(d)
  assert.equal(a.pools.find((p) => p.plan === 'wasabi')?.listed, null)
  const s = summarize(a.items, d.target)
  assert.deepEqual([s.cost, s.profit, s.margin, s.gap], [null, null, null, null])
  const csv = reportCSV(groupRows(a.items, 'customer', d.target), 'customer', d)
  assert.match(csv, /"Needs quote"/)
  assert.doesNotMatch(csv, /null|NaN|Infinity/)
  assert.equal(total({ ...d, bills: [bill(12, 'wasabi')] }).cost, 1207)
  assert.equal(total({ ...d, bills: [bill(0, 'wasabi')] }).cost, 7)
})

test('Repricing moves one account into a unique scenario, removes its bill, retains other accounts and never mutates the original', () => {
  const d = ledger(
    [row('A', { gb: 110, earned: 70 }), row('B', { plan: 'r2', gb: 30, account: 'Scenario' })],
    { bills: [bill(22), bill(11, 'r2', 'Scenario')] },
  )
  const before = structuredClone(d)
  const key = poolKey(d.lines[0])
  const { pool, after } = reprice(d, key, 'r2', plans)
  assert.notEqual(pool.account, 'Scenario')
  assert.equal(pool.bill, undefined)
  assert.equal(pool.used, 150)
  assert.equal(after.provider, 1250)
  assert.equal(after.profit, 5750)
  assert.equal(total(d).provider, 3300)
  assert.deepEqual(d, before)
  assert.throws(() => reprice(d, key, 'b2', plans))
  assert.throws(() => reprice(d, 'missing', 'aws', plans))
  assert.throws(() => reprice(d, key, 'unknown' as Plan, plans))
})

test('CSV round-trip preserves quoted names, historical storage and Unicode, and resets previous bills', () => {
  const d = ledger(
    [
      row('A', {
        customer: 'Adwoa, "Studio"',
        app: 'Création',
        gb: 1.5,
        retained: 0.5,
        earned: 10.01,
        internal: 2,
      }),
    ],
    { bills: [bill(37)] },
  )
  const input = '\uFEFF' + usageCSV(d.lines) + '\r\n'
  assert.deepEqual(parseUsage(input, d), { ...d, bills: [] })
  const csv = reportCSV(groupRows(allocate(d).items, 'customer', d.target), 'customer', d)
  assert.ok(csv.includes('"Adwoa, ""Studio"""'))
  assert.match(csv, /"10.01","37.00"/)
  assert.match(csv, /"-26.99"/)
  assert.doesNotMatch(csv, /NaN|Infinity/)
  for (const bad of [
    input.replace('"id"', '"bad"'),
    input.replace('"10.01"', '"1,000"'),
    input.replace('"Adwoa', '"=SUM(A1)'),
    input.replace('"Studio"""', '"Studio""'),
  ]) {
    assert.throws(() => parseUsage(bad, d))
  }
})

test('CSV round-trip preserves small quantities such as 100 bytes', () => {
  const d = ledger([row('A', { gb: 1e-7 })])
  assert.deepEqual(parseUsage(usageCSV(d.lines), d), d)
})

test('Strict imports reject duplicate/unknown identities, hidden fields, invalid prices, and orphan or duplicate bills', () => {
  const good = row('A')
  const d = ledger([good, row('B')])
  for (const opts of [
    { lines: [good, good] },
    { target: 100 },
    { fx: 0 },
    { asOf: '2027-02-29' },
    { lines: [] },
    { bills: [bill(9, 'aws')] },
    { bills: [bill(1), bill(9)] },
    { unexpected: true },
  ]) {
    assert.throws(() => check({ ...d, ...opts }))
  }
  for (const patch of [
    { gb: NaN },
    { extra: -1 },
    { earned: 0.001 },
    { earned: 1e-11 },
    { hit: 101 },
    { account: '@data' },
    { workspace: ' +data' },
    { app: '=cmd' },
    { id: 'tab\t' },
    { plan: 'unknown' as Plan },
    { customer: 'no\nline' },
  ]) {
    assert.throws(() => check(ledger([row('A', patch)])), JSON.stringify(patch))
  }
})

test('Inventory accepts integer byte totals, known plans and a UTC observation with at most five minutes of clock skew', () => {
  const time = '2026-12-16T12:00:00.000Z',
    now = Date.parse(time)
  const data = {
    schema: 'donloft.inventory.1',
    measuredAt: time,
    plan: 'b2',
    objects: 2,
    bytes: 100,
  }
  assert.deepEqual(parseInventory(data, now), data)
  assert.equal(parseInventory({ ...data, objects: 0, bytes: 0 }, now).bytes, 0)
  for (const bad of [
    { schema: 'bad' },
    { plan: 'bad' },
    { objects: 0 },
    { objects: 1.1 },
    { bytes: -10 },
    { bytes: Number.MAX_SAFE_INTEGER + 1 },
    { measuredAt: time.slice(0, -1) },
    { measuredAt: new Date(now + 300001).toISOString() },
    { extra: true },
  ]) {
    assert.throws(() => parseInventory({ ...data, ...bad }, now))
  }
})

test('Price proposals reprice only affected accounts, leaving reconciled costs pinned', async () => {
  const { priceImpact } = await import('../lib/profit')
  const { plans, base } = await import('../lib/prices')
  const d = demo(),
    p = base('b2')
  const change = { ...p, rates: { ...p.rates, storage: p.rates.storage * 2 } }
  const outcome = priceImpact(d, plans, change)
  assert.equal(outcome.affected, 1)
  assert.equal(outcome.held, 0)
  assert.ok(outcome.before.margin! > outcome.after.margin!)
  const held = priceImpact(
    { ...d, bills: [{ plan: 'b2', account: 'Primary', amount: 27.43, reference: 'Example cost' }] },
    plans,
    change,
  )
  assert.deepEqual(held.before, held.after)
  assert.equal(held.held, 1)
})
test('Every plan has an operator profile with distinct official links and documented scope', async () => {
  const { profiles } = await import('../lib/providers')
  const { plans } = await import('../lib/prices')
  assert.equal(new Set(plans.map((p) => profiles[p.id].vendor)).size, 20)
  for (const p of plans) {
    const row = profiles[p.id]
    assert.equal(new URL(row.setup).protocol, 'https:')
    assert.equal(new URL(row.usage).protocol, 'https:')
    assert.ok(row.check && row.fit && row.protocol)
  }
})
