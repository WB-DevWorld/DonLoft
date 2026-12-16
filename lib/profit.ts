import { estimate, examples, type Work } from './costs'
import { base, plans, validDate, researchDate, type Tariff, type Plan } from './prices'

export const meters = {
  gb: 'Stored GB',
  retained: 'Versions & trash GB',
  direct: 'Private GB',
  public: 'Public GB',
  hit: 'Cache hits %',
  reads: 'Reads · M',
  writes: 'Writes · M',
  earned: 'Earned revenue',
  credits: 'Credits & refunds',
  internal: 'Internal recovery',
  extra: 'Other direct costs',
}
export type Measure = keyof typeof meters
export const keys = Object.keys(meters) as Measure[]
export type Usage = Record<Measure, number> & {
  id: string
  customer: string
  workspace: string
  app: string
  plan: Plan
  account: string
}
export type Bill = { plan: Plan; account: string; amount: number; reference: string }
export type Ledger = {
  schema: 'donloft.margin.1'
  asOf: string
  fx: number
  shared: number
  driver: 'storage' | 'traffic' | 'workspace'
  target: number
  existing: boolean
  allowances: boolean
  lines: Usage[]
  bills: Bill[]
}
export type Dimension = 'app' | 'customer' | 'workspace' | 'plan'
export const empty: Usage = {
  id: '',
  customer: '',
  workspace: '',
  app: '',
  account: 'Primary',
  plan: 'b2',
  gb: 0,
  retained: 0,
  direct: 0,
  public: 0,
  hit: 0,
  reads: 0,
  writes: 0,
  earned: 0,
  credits: 0,
  internal: 0,
  extra: 0,
}
export const poolKey = (r: Pick<Usage, 'plan' | 'account'>) => JSON.stringify([r.plan, r.account])
export const workspaceKey = (r: Usage) => JSON.stringify([r.customer, r.workspace])
export const size = (r: Usage) => r.gb + r.retained
export const traffic = (r: Usage) => r.direct + r.public * (1 - r.hit / 100)
function line(
  id: string,
  customer: string,
  workspace: string,
  app: string,
  plan: Plan,
  gb: number,
  retained: number,
  direct: number,
  pub: number,
  hit: number,
  reads: number,
  writes: number,
  earned: number,
  extra: number,
  credits = 0,
  internal = 0,
): Usage {
  return {
    ...empty,
    id,
    customer,
    workspace,
    app,
    plan,
    gb,
    retained,
    direct,
    public: pub,
    hit,
    reads,
    writes,
    earned,
    extra,
    credits,
    internal,
  }
}
export function demo(): Ledger {
  return {
    schema: 'donloft.margin.1',
    asOf: researchDate,
    fx: 1.14,
    existing: true,
    allowances: true,
    shared: 45,
    driver: 'storage',
    target: 55,
    bills: [],
    lines: [
      line(
        'M01',
        'Afi Studio',
        'Accra salon',
        'Matlao',
        'r2',
        210,
        22,
        300,
        18000,
        91,
        22,
        1.8,
        62,
        32,
        3,
      ),
      line(
        'M02',
        'Kora Collective',
        'Lookbook',
        'Matlao',
        'b2',
        380,
        70,
        700,
        12500,
        72,
        9,
        0.8,
        36,
        18,
      ),
      line(
        'C01',
        'CETECH Ghana',
        'Storefront',
        'CETECH',
        'ovh',
        1500,
        200,
        140,
        45600,
        97,
        80,
        3,
        235,
        32,
        10,
      ),
      line(
        'C02',
        'CETECH Ghana',
        'Operations',
        'CETECH',
        'b2',
        740,
        100,
        1300,
        0,
        0,
        2,
        0.5,
        86,
        14,
      ),
      line(
        'A01',
        'CETECH Ghana',
        'Storefront',
        'MindMesh',
        'r2',
        130,
        10,
        350,
        0,
        0,
        1,
        0.2,
        38,
        11,
      ),
      line(
        'A02',
        'Kora Collective',
        'Lookbook',
        'MindMesh',
        'b2',
        280,
        90,
        350,
        12,
        50,
        1,
        0.14,
        49,
        10,
      ),
      line(
        'A03',
        'Mosaic Lab',
        'Generations',
        'MindMesh',
        'aws',
        330,
        85,
        1300,
        0,
        0,
        6,
        1,
        102,
        24,
        5,
      ),
      line(
        'D01',
        'Coastline Media',
        'Archives',
        'DonLoft',
        'b2',
        3850,
        400,
        600,
        900,
        70,
        2,
        0.1,
        180,
        10,
      ),
      line('D02', 'Free cohort', 'Personal', 'DonLoft', 'b2', 290, 42, 350, 0, 0, 1, 0.2, 0, 5),
      line(
        'P01',
        'Internal services',
        'Research',
        'ResearchFlow',
        'ovh',
        300,
        60,
        260,
        0,
        0,
        0.7,
        0.1,
        0,
        3,
        0,
        26,
      ),
    ],
  }
}
function only(obj: unknown, fields: string[]) {
  if (
    !obj ||
    typeof obj !== 'object' ||
    Array.isArray(obj) ||
    Object.keys(obj).length !== fields.length ||
    Object.keys(obj).some((k) => !fields.includes(k))
  )
    throw Error('Unexpected or missing fields. Use the supplied template without extra columns.')
}
function money(n: number, limit = 1e7) {
  return Number.isFinite(n) && n >= 0 && n <= limit && n === Math.round(n * 100) / 100
}
function label(s: string) {
  return (
    typeof s === 'string' &&
    s.length > 0 &&
    s.length <= 75 &&
    s === s.trim() &&
    !/^[=+@-]|[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s)
  )
}
export function check(d: Ledger) {
  only(d, [
    'schema',
    'asOf',
    'fx',
    'shared',
    'target',
    'driver',
    'existing',
    'allowances',
    'lines',
    'bills',
  ])
  if (
    d.schema !== 'donloft.margin.1' ||
    typeof d.asOf !== 'string' ||
    !validDate(d.asOf) ||
    d.asOf < researchDate ||
    typeof d.existing !== 'boolean' ||
    typeof d.allowances !== 'boolean' ||
    !['storage', 'traffic', 'workspace'].includes(d.driver) ||
    !Number.isFinite(d.fx) ||
    d.fx <= 0 ||
    d.fx > 100 ||
    !money(d.shared) ||
    !money(d.target, 99.99)
  )
    throw Error('Check the pricing date, USD per EUR, shared costs and target margin (0–99.99%).')
  if (
    !Array.isArray(d.lines) ||
    d.lines.length < 1 ||
    d.lines.length > 1500 ||
    !Array.isArray(d.bills) ||
    d.bills.length > d.lines.length
  )
    throw Error('Provide 1–1,500 usage rows and at most one supplier cost per pool.')
  const ids = new Set<string>(),
    pools = new Set<string>(),
    overrides = new Set<string>()
  d.lines.forEach((r, i) => {
    only(r, Object.keys(empty))
    if (
      !base(r.plan) ||
      ![r.id, r.customer, r.workspace, r.app, r.account].every(label) ||
      ids.has(r.id)
    )
      throw Error(
        'Row ' +
          (i + 1) +
          ' needs unique ID, customer, workspace, app, account and a known plan. Avoid formula prefixes and extra whitespace.',
      )
    ids.add(r.id)
    pools.add(poolKey(r))
    for (const k of keys) {
      const v = r[k]
      if (
        ['earned', 'credits', 'internal', 'extra'].includes(k)
          ? !money(v)
          : !Number.isFinite(v) || v < 0 || v > (k === 'hit' ? 100 : 100000)
      )
        throw Error(
          'Row ' +
            (i + 1) +
            ' · Check ' +
            meters[k] +
            '. Use non-negative entries, up to 100,000 for usage, 0–100 for hits and cents for USD.',
        )
    }
  })
  for (const b of d.bills) {
    only(b, ['plan', 'account', 'amount', 'reference'])
    const k = poolKey(b)
    if (overrides.has(k) || !pools.has(k) || !money(b.amount) || !label(b.reference))
      throw Error(
        'Enter one valid cost and reference for each active provider account and plan. Remove orphan adjustments first.',
      )
    overrides.add(k)
  }
  return d
}
export const cents = (n: number) => Math.round(Number(n.toFixed(8)) * 100 + 1e-7)
function sum<T>(rows: T[], val: (r: T) => number) {
  return rows.reduce((a, r) => a + val(r), 0)
}
export function split(n: number, weights: number[]) {
  if (
    !weights.length ||
    !Number.isSafeInteger(n) ||
    n < 0 ||
    weights.some((v) => !Number.isFinite(v) || v < 0)
  )
    throw Error('Unsafe allocation. Reduce quantities or check tariffs.')
  const total = sum(weights, (x) => x)
  const raw = weights.map((v) => n * (total ? v / total : 1 / weights.length))
  const result = raw.map(Math.floor)
  const order = raw.map((v, i) => ({ i, f: v - result[i] })).sort((a, b) => b.f - a.f || a.i - b.i)
  const remainder = n - sum(result, (x) => x)
  for (let i = 0; i < remainder; i++) result[order[i].i]++
  if (sum(result, (x) => x) !== n) throw Error('Allocation could not be reconciled.')
  return result
}
function groups<T>(rows: T[], id: (r: T) => string) {
  const by = new Map<string, T[]>()
  for (const r of rows) {
    const k = id(r)
    if (!by.has(k)) by.set(k, [])
    by.get(k)!.push(r)
  }
  return [...by.entries()]
}
function aggregate(rows: Usage[], d: Ledger): Work {
  const pub = sum(rows, (r) => r.public)
  return {
    ...examples['DonLoft launch'],
    originals: sum(rows, (r) => r.gb),
    retained: sum(rows, (r) => r.retained),
    derivatives: 0,
    parts: 0,
    direct: sum(rows, (r) => r.direct),
    public: pub,
    hits: pub ? Math.min(100, sum(rows, (r) => r.public * r.hit) / pub) : 0,
    other: 0,
    reads: sum(rows, (r) => r.reads),
    writes: sum(rows, (r) => r.writes),
    period: d.asOf,
    fx: d.fx,
    allowances: d.allowances,
    existing: d.existing,
    shared: 0,
    cdn: 0,
    removed: 0,
    event: 0,
    waiver: 0,
    privateWaiver: 0,
  }
}
export type Allocated = {
  row: Usage
  provider: number | null
  shared: number
  direct: number
  revenue: number
  internal: number
  drivers: number[]
}
export function allocate(d: Ledger, book: Tariff[] = plans) {
  check(d)
  const lines = [...d.lines].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const spaces = groups(lines, workspaceKey)
  const weights = lines.map((r) =>
    d.driver === 'storage' ? size(r) : d.driver === 'traffic' ? traffic(r) : 1,
  )
  const shares = split(cents(d.shared), weights)
  if (d.driver === 'workspace') {
    const workspaceAmounts = split(
      cents(d.shared),
      spaces.map(() => 1),
    )
    const byLine = new Map<string, number>()
    spaces.forEach(([, rows], i) => {
      const amounts = split(
        workspaceAmounts[i],
        rows.map(() => 1),
      )
      rows.forEach((r, j) => byLine.set(r.id, amounts[j]))
    })
    lines.forEach((r, i) => (shares[i] = byLine.get(r.id)!))
  }
  const results = lines.map(
    (row, i): Allocated => ({
      row,
      shared: shares[i],
      direct: cents(row.extra),
      provider: null,
      revenue: cents(row.earned) - cents(row.credits),
      internal: cents(row.internal),
      drivers: [],
    }),
  )
  const pools = groups(results, (r) => poolKey(r.row)).map(([key, items]) => {
    const rows = items.map((i) => i.row),
      first = rows[0],
      p = book.find((t) => t.id === first.plan)!
    const input = aggregate(rows, d)
    const q = estimate(p, input)
    const bill = d.bills.find((b) => poolKey(b) === key)
    const listed = q.total === null ? null : cents(q.total)
    const used = bill ? cents(bill.amount) : listed
    if (used !== null) {
      const fees = q.fees.map((n) => (Number.isFinite(n) ? n : 0))
      const priced = listed !== null && fees.some((x) => x > 0)
      const components = split(used, priced ? fees : [1, 0, 0, 0, 0, 0])
      const vectors = [
        rows.map(size),
        rows.map((r) => (p.id === 'bunny' ? r.direct + r.public : traffic(r))),
        rows.map((r) => r.reads * p.rates.read + r.writes * p.rates.write),
        rows.map(traffic),
        rows.map((r) => r.retained),
        rows.map(size),
      ]
      components.forEach((value, i) => {
        const w = vectors[i]
        if (i === 2) {
          const requests = split(value, q.requestFees)
          const reads = split(
            requests[0],
            rows.map((r) => r.reads),
          )
          const writes = split(
            requests[1],
            rows.map((r) => r.writes),
          )
          items.forEach((item, j) => item.drivers.push(reads[j] + writes[j]))
          return
        }
        const per = split(value, w.some((x) => x > 0) ? w : vectors[0])
        per.forEach((v, j) => items[j].drivers.push(v))
      })
      items.forEach((r) => (r.provider = sum(r.drivers, (x) => x)))
    }
    return {
      key,
      plan: p.id,
      account: first.account,
      p,
      items,
      input,
      listed,
      used,
      bill,
      policy: q.policy,
    }
  })
  return { items: results, pools, fallback: !weights.some((n) => n > 0) && d.shared > 0 }
}
export function summarize(items: Allocated[], target: number) {
  const revenue = sum(items, (r) => r.revenue),
    shared = sum(items, (r) => r.shared),
    direct = sum(items, (r) => r.direct),
    internal = sum(items, (r) => r.internal)
  const provider = items.some((r) => r.provider === null) ? null : sum(items, (r) => r.provider!)
  const cost = provider === null ? null : provider + direct + shared
  const profit = cost === null ? null : revenue - cost
  const margin = profit === null || revenue <= 0 ? null : (100 * profit) / revenue
  const gap =
    cost === null
      ? null
      : Math.max(0, Math.ceil((cost * 10000) / (10000 - cents(target))) - revenue)
  return {
    revenue,
    shared,
    direct,
    provider,
    internal,
    cost,
    profit,
    margin,
    gap,
    gb: sum(items, (r) => size(r.row)),
    egress: sum(items, (r) => traffic(r.row)),
  }
}
export type Summary = ReturnType<typeof summarize>
export function groupRows(items: Allocated[], dim: Dimension, target: number) {
  return groups(items, (r) =>
    dim === 'workspace' ? workspaceKey(r.row) : dim === 'plan' ? poolKey(r.row) : r.row[dim],
  ).map(([key, entries]) => {
    const row = entries[0].row
    return {
      key,
      name: dim === 'plan' ? base(row.plan).name : row[dim],
      context: dim === 'workspace' ? row.customer : dim === 'plan' ? row.account : '',
      entries,
      ...summarize(entries, target),
    }
  })
}
export type Segment = ReturnType<typeof groupRows>[number]
export function reprice(d: Ledger, from: string, to: Plan, book: Tariff[]) {
  if (!base(to)) throw Error('Choose a destination plan.')
  const current = d.lines.find((r) => poolKey(r) === from)
  if (!current || current.plan === to) throw Error('Select a different plan.')
  let account = 'Scenario'
  while (d.lines.some((l) => l.plan === to && l.account === account)) account += '*'
  const moved = {
    ...d,
    bills: d.bills.filter((b) => poolKey(b) !== from),
    lines: d.lines.map((r) => (poolKey(r) === from ? { ...r, plan: to, account } : r)),
  }
  const result = allocate(moved, book)
  const pool = result.pools.find((k) => k.plan === to && k.account === account)!
  return { pool, after: summarize(result.items, d.target) }
}
const csvCell = (v: string | number) => '"' + String(v).replaceAll('"', '""') + '"'
const csv = (rows: (string | number)[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n')
const columns = Object.keys(empty) as (keyof Usage)[]
export function usageCSV(lines: Usage[]) {
  return csv([columns, ...lines.map((r) => columns.map((k) => r[k]))])
}
function cells(line: string) {
  const result: string[] = []
  for (let i = 0; i < line.length; ) {
    let value = ''
    if (line[i] === '"') {
      i++
      let closed = false
      while (i < line.length) {
        if (line[i] !== '"') {
          value += line[i++]
          continue
        }
        i++
        if (line[i] === '"') {
          value += '"'
          i++
          continue
        }
        closed = true
        break
      }
      if (!closed || (i < line.length && line[i] !== ',')) throw Error('Check the CSV quotes.')
    } else {
      const end = line.indexOf(',', i)
      value = line.slice(i, end < 0 ? undefined : end)
      i = end < 0 ? line.length : end
      if (value.includes('"')) throw Error('Invalid CSV quotes.')
    }
    result.push(value)
    if (i++ === line.length - 1) result.push('')
  }
  return result
}
export function parseUsage(text: string, settings: Ledger) {
  const [header, ...body] = text
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/)
  if (cells(header).join('|') !== columns.join('|') || cells(header).length !== columns.length)
    throw Error('Use the exact header in the usage CSV template.')
  const lines = body.map((line, i) => {
    const values = cells(line)
    if (values.length !== columns.length) throw Error('Wrong number of columns at row ' + (i + 1))
    return Object.fromEntries(
      columns.map((k, j) => {
        if (!keys.includes(k as Measure)) return [k, values[j]]
        if (!/^\d+(\.\d+)?([eE][+-]?\d+)?$/.test(values[j]))
          throw Error('Enter a number for ' + k + ' in row ' + (i + 1) + '.')
        return [k, Number(values[j])]
      }),
    ) as Usage
  })
  return check({ ...settings, bills: [], lines })
}
export function parseInventory(value: unknown, now = Date.now()) {
  const d = value as {
    schema: string
    plan: Plan
    objects: number
    bytes: number
    measuredAt: string
  }
  only(d, ['schema', 'plan', 'objects', 'bytes', 'measuredAt'])
  if (
    d.schema !== 'donloft.inventory.1' ||
    !base(d.plan) ||
    ![d.bytes, d.objects].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    typeof d.measuredAt !== 'string' ||
    !Number.isFinite(Date.parse(d.measuredAt)) ||
    new Date(d.measuredAt).toISOString() !== d.measuredAt ||
    Date.parse(d.measuredAt) > now + 300000 ||
    (d.objects === 0 && d.bytes > 0)
  )
    throw Error(
      'Invalid inventory. Choose a valid plan, byte count, object count and UTC timestamp.',
    )
  return d
}
export function reportCSV(rows: Segment[], dim: Dimension, d: Ledger) {
  const val = (n: number | null) => (n === null ? '' : (n / 100).toFixed(2))
  return csv([
    [
      'As of',
      'View',
      'Group',
      'Context',
      'GB',
      'Origin GB',
      'Net revenue USD',
      'Provider USD',
      'Other direct USD',
      'Shared USD',
      'Cost USD',
      'Gross profit USD',
      'Gross margin pct',
      'Internal recovery excluded USD',
      'Gap USD',
      'Target pct',
      'Status',
    ],
    ...rows.map((r) => [
      d.asOf,
      dim,
      r.name,
      r.context,
      r.gb.toFixed(4),
      r.egress.toFixed(4),
      val(r.revenue),
      val(r.provider),
      val(r.direct),
      val(r.shared),
      val(r.cost),
      val(r.profit),
      r.margin === null ? '' : r.margin.toFixed(4),
      val(r.internal),
      val(r.gap),
      d.target,
      r.cost === null ? 'Needs quote' : r.revenue <= 0 ? 'Nonpositive revenue' : 'Estimate',
    ]),
  ])
}

// Price change preview uses one consistent model, independent of table filters.
// Manually reconciled pools retain their entered amounts until explicitly released.
export function priceImpact(d: Ledger, book: Tariff[], p: Tariff) {
  const before = allocate(d, book)
  const affected = before.pools.filter((t) => t.plan === p.id)
  const after = allocate(
    d,
    book.map((v) => (v.id === p.id ? p : v)),
  )
  return {
    before: summarize(before.items, d.target),
    after: summarize(after.items, d.target),
    held: affected.filter((t) => t.bill).length,
    affected: affected.length,
  }
}
