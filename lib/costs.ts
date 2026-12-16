import {
  type Plan,
  type Tariff,
  type Revision,
  plans,
  base,
  researchDate,
  schedule,
  validDate,
} from './prices'
export const gib = 1.073741824
export const fields = {
  originals: 'Originals · GB',
  retained: 'Versions & trash · GB',
  derivatives: 'Previews · GB',
  parts: 'Unfinished uploads · GB',
  direct: 'Private delivery · GB',
  public: 'Public delivery · GB',
  hits: 'Public byte hits · %',
  other: 'Processing & copies · GB',
  writes: 'Origin writes · M',
  reads: 'Origin reads · M',
  event: 'Billable B2 events · M',
  waiver: 'B2 public misses waived · %',
  privateWaiver: 'B2 private waiver · %',
  removed: 'Early deletions · GB',
  age: 'Age at deletion · days',
  fx: 'USD per EUR',
  cdn: 'CDN / public GB · USD',
  shared: 'Other costs · USD',
  budget: 'Monthly budget · USD',
  growth: 'Annual growth · %',
  setup: 'Setup · USD',
  speed: 'Export speed · Mbps',
  exportReads: 'Export reads · M',
}
export type Field = keyof typeof fields
export type Work = Record<Field, number> & {
  period: string
  existing: boolean
  allowances: boolean
}
const launch: Work = {
  originals: 500,
  retained: 60,
  derivatives: 40,
  parts: 3,
  direct: 231,
  public: 99,
  hits: 90,
  other: 85.5,
  writes: 0.1,
  reads: 0.8,
  event: 0,
  waiver: 0,
  privateWaiver: 0,
  removed: 0,
  age: 15,
  fx: 1.14,
  cdn: 0,
  shared: 0,
  budget: 25,
  growth: 0,
  setup: 0,
  speed: 100,
  exportReads: 0,
  period: researchDate,
  existing: true,
  allowances: true,
}
export const examples: Record<string, Work> = {
  'DonLoft launch': launch,
  'Matlao · public photos': {
    ...launch,
    originals: 0,
    retained: 0,
    derivatives: 200,
    parts: 0,
    public: 18000,
    hits: 92,
    direct: 0,
    other: 40,
    writes: 1.6,
    reads: 18,
    budget: 75,
  },
  'CETECH · catalogue': {
    ...launch,
    originals: 1200,
    retained: 200,
    derivatives: 600,
    parts: 0,
    public: 12000,
    hits: 85,
    direct: 700,
    other: 500,
    writes: 0.5,
    reads: 22,
    budget: 80,
  },
  'Private · 10 TB': {
    ...launch,
    originals: 8000,
    retained: 1700,
    derivatives: 300,
    parts: 0,
    public: 0,
    hits: 0,
    direct: 2000,
    other: 1000,
    writes: 3,
    reads: 5,
    budget: 100,
  },
  'Restore · 100 TB': {
    ...launch,
    originals: 80000,
    retained: 20000,
    derivatives: 0,
    parts: 0,
    direct: 100000,
    public: 0,
    hits: 0,
    other: 0,
    writes: 0,
    reads: 10,
    budget: 1500,
  },
}
export const workFields = Object.keys(fields) as Field[]
export function validateWork(w: Work) {
  if (
    !validDate(w.period) ||
    w.period < researchDate ||
    typeof w.existing !== 'boolean' ||
    typeof w.allowances !== 'boolean'
  )
    throw Error('Choose a pricing date from 16 December 2026 onwards.')
  for (const k of workFields)
    if (
      !Number.isFinite(w[k]) ||
      w[k] < 0 ||
      w[k] >
        (['hits', 'waiver', 'privateWaiver', 'growth'].includes(k)
          ? 100
          : k === 'fx'
            ? 100
            : 1e9) ||
      (k === 'fx' && w[k] === 0)
    )
      throw Error(
        'Check ' + fields[k] + '. Use non-negative values, positive FX and percentages up to 100.',
      )
}
// Round away floating point noise well below one byte or one API call.
const positive = (n: number) => Math.max(Number(n.toFixed(10)), 0)
const up = (n: number) => Math.ceil(positive(n))
function marginal(n: number, prices: number[], ranges: number[]) {
  let result = 0
  for (const [i, price] of prices.entries()) {
    const width = Math.min(n, ranges[i] ?? n)
    result += width * price
    n -= width
  }
  return result
}
export const stored = (w: Work) => w.originals + w.retained + w.derivatives + w.parts
export const misses = (w: Work) => (w.public * (100 - w.hits)) / 100
export const outbound = (w: Work) => w.direct + w.other + misses(w)
export const onNewR2 = (w: Work) => w.period >= schedule(w.existing)
export const storageRate = (p: Tariff, w: Work) =>
  p.id === 'r2' && onNewR2(w) ? p.rates.future! : p.rates.storage
export const rateBook = (changes: Revision[]) =>
  plans.map((p) => ({ ...p, rates: changes.find((c) => c.id === p.id)?.rates ?? p.rates }))
export const breakdown = [
  'Storage',
  'Outbound',
  'Requests',
  'Retrieval',
  'Early deletion',
  'CDN & other',
] as const
export function estimate(p: Tariff, w: Work) {
  validateWork(w)
  const { id, rates: r } = p
  const r2 = id === 'r2' || id === 'ia'
  const round = (n: number) => (r2 ? up(n) : n)
  const unit = p.unit === 'GiB' ? gib : 1
  const band = p.bandwidthUnit === 'GB' ? 1 : unit
  const volume = stored(w) / unit
  const size = storageRate(p, w)
  const free = w.allowances || p.billing === 'bundle' || id === 'hetzner'
  const billable = positive(volume - (free ? r.free || 0 : 0))
  const count = id === 'ibm' ? up(billable) : round(billable)
  const hours = 720
  const cap = count * (p.hourly ? hours : 1)
  let storage =
    r.next !== undefined
      ? marginal(cap, [size, r.next, r.large!], p.hourly ? [37376000, 336384000] : [51200, 460800])
      : cap * size
  if (id === 'hetzner')
    storage = (up(count * 10) / 10) * size * hours + Math.min(r.minimum!, r.floorHour! * hours)
  else if (p.billing === 'bundle') storage += r.minimum!
  else if (p.billing !== 'invoice-floor' && r.minimum !== undefined)
    storage = Math.max(storage, r.minimum)
  const origin = outbound(w)
  const waived = id === 'b2' ? (misses(w) * w.waiver + w.direct * w.privateWaiver) / 100 : 0
  // bunny.net permits free management API traffic. Viewer delivery uses the edge rate.
  // When an explicit public CDN rate is supplied, charge those bytes only in CDN & other.
  const eligible =
    id === 'bunny' ? w.direct + (w.cdn > 0 ? 0 : w.public) : positive(origin - waived)
  const included =
    (free ? (r.included ?? 0) : 0) * (id === 'hetzner' ? hours : 1) +
    ((r.multiple ?? 0) * stored(w)) / band
  const over = positive(eligible / band - included)
  const policy =
    id === 'wasabi' && over > 0
      ? 'Outbound exceeds fair use'
      : id === 'azure' && over > 500000
        ? 'Above listed bandwidth tiers'
        : ''
  const egress =
    id === 'gcs'
      ? marginal(over, [r.egress, r.e2!, r.e3!], [10240, 143360])
      : id === 'ionos'
        ? marginal(over, [r.egress, r.e2!, r.e3!, r.e4!], [8192, 40960, 102400])
        : id === 'storj'
          ? up(over) * r.egress
          : id === 'aws' || id === 'azure'
            ? marginal(
                over,
                [r.egress, r.e2!, r.e3!, r.e4!],
                id === 'azure' ? [10000, 40000, 100000, 350000] : [10240, 40960, 102400],
              )
            : (id === 'hetzner' ? up(over * 10) / 10 : over) * r.egress
  const read = round(positive(w.reads - (free ? (r.freeReads ?? 0) : 0))) * r.read
  const write = round(positive(w.writes - (free ? (r.freeWrites ?? 0) : 0))) * r.write
  // OCI shares its allowance across both classes. Prorating avoids an order bias
  // if an administrator deliberately introduces different prices per class.
  const calls = w.reads + w.writes
  const paidShare = free && r.freeRequests && calls ? positive(calls - r.freeRequests) / calls : 1
  const requests = (read + write) * paidShare + w.event * (r.event ?? 0)
  const retrieval = round(origin) * (r.retrieval ?? 0)
  const timed = ((w.removed / unit) * positive((r.days ?? 0) - w.age)) / 30
  const deletion = round(timed) * size
  if (id === 'storj') {
    // Combine retained GB-months and remaining retention before rounding the tier.
    // Place the rounding difference in capacity without charging an extra GB per object.
    storage = Math.max(0, up(count + timed) * size - deletion)
  }
  if (p.billing === 'invoice-floor') {
    // Put a single minimum adjustment in storage after adding all supplier meters.
    storage = Math.max(storage, r.minimum! - egress - requests - retrieval - deletion)
  }
  const fx = p.currency === 'EUR' ? w.fx : 1
  const fees = [storage, egress, requests, retrieval, deletion].map((x) => x * fx)
  const supplier = fees.reduce((a, b) => a + b, 0)
  const shared = w.cdn * w.public + w.shared
  return {
    p,
    fees: [...fees, shared],
    requestFees: [read * paidShare * fx, write * paidShare * fx] as [number, number],
    total: policy ? null : supplier + shared,
    policy,
    supplier: policy ? null : supplier,
    eligible,
    waived,
    included: included * band,
    over: over * band,
  }
}
export type Quote = ReturnType<typeof estimate>
export function crossover(w: Work, book: Tariff[]) {
  const b = book.find((p) => p.id === 'b2')!,
    o = book.find((p) => p.id === 'ovh')!
  if (!b.rates.egress || o.rates.egress !== 0) return
  const q = estimate(b, w),
    ov = estimate(o, w)
  const gap = ov.total! - (q.total! - q.fees[1])
  if (gap <= 0) return
  return q.included + gap / b.rates.egress
}
export function proposal(rev: Revision, book: Tariff[], w: Work) {
  const p = book.find((t) => t.id === rev.id) ?? base(rev.id)
  return [estimate(p, w), estimate({ ...p, rates: rev.rates }, w)]
}
// Forecast 30-day periods. Growth applies once per 12 periods. No speculative price hikes.
export function upgradeScenario(work: Work): Work {
  // Earlier review builds saved monthly estimates before forecast fields existed.
  const next = Object.assign({ growth: 0, setup: 0, speed: 100, exportReads: 0 }, work)
  validateWork(next)
  return next
}
export function outlook(p: Tariff, w: Work) {
  const origin = estimate(p, w)
  let first: number | null = null,
    cumulative: number | null = w.setup
  const scalable: Field[] = [
    'originals',
    'retained',
    'derivatives',
    'parts',
    'direct',
    'public',
    'other',
    'reads',
    'writes',
    'removed',
    'event',
  ]
  for (let i = 0; i < 36; i++) {
    const scale = (1 + w.growth / 100) ** Math.floor(i / 12)
    const step = {
      ...w,
      period: new Date(Date.parse(w.period) + i * 30 * 86400000).toISOString().slice(0, 10),
    }
    for (const k of scalable) step[k] = w[k] * scale
    if (!validDate(step.period) || scalable.some((k) => step[k] > 1e9)) {
      cumulative = null
      break
    }
    const { total } = estimate(p, step)
    if (total === null) {
      cumulative = null
      break
    }
    cumulative += total
    if (i === 11) first = cumulative
  }
  // Add one full non-partner export on top of the reference month, using its remaining allowances.
  const volume = w.originals + w.retained + w.derivatives
  const load = w.other + volume,
    reads = w.reads + w.exportReads
  const during = load > 1e9 || reads > 1e9 ? null : estimate(p, { ...w, other: load, reads }).total
  return {
    first,
    three: cumulative,
    volume,
    hours: w.speed ? (volume * 8000) / (w.speed * 3600) : null,
    extra: during === null || origin.total === null ? null : Math.max(0, during - origin.total),
  }
}
export function quoteCSV(book: Tariff[], work: Work, changes: Revision[]) {
  const rows = [
    ['DonLoft v0.3.3', '30 days', 'USD before tax', 'Model only'],
    ['Pricing date', work.period],
    ['Existing R2 PAYG', work.existing],
    ['Unused shared allowances', work.allowances],
    ...workFields.map((k) => [fields[k], work[k]]),
    [],
    [
      'Provider',
      'Region',
      'Reviewed on',
      'USD per month',
      'Status',
      ...breakdown,
      'Source',
      'Native currency',
      'Rates per published unit',
      'Storage unit',
      'Egress unit',
      'Origin GB',
      'Waived GB',
      'Allowance GB',
      'Metered outbound GB',
      'Billing rules',
      '12 periods USD',
      '36 periods USD',
      'Extra source export USD',
      'Export hours at input speed',
    ],
  ]
  for (const p of book) {
    const { total, policy, fees, waived, included, eligible } = estimate(p, work)
    const long = outlook(p, work)
    const rev = changes.find((c) => c.id === p.id)
    rows.push([
      p.name,
      p.region,
      rev?.checked ?? researchDate,
      total === null ? '' : total.toFixed(4),
      policy || (p.provisional && 'Provisional') || 'Estimate',
      ...fees.map((f, i) => (policy && i === 1 ? '' : f.toFixed(4))),
      rev?.source ?? p.source,
      p.currency,
      JSON.stringify(p.rates),
      p.unit + (p.hourly ? ' hour' : ' month'),
      p.bandwidthUnit ?? p.unit,
      outbound(work),
      waived,
      included,
      eligible,
      p.note,
      ...[long.first, long.three, long.extra, long.hours].map((v) =>
        v === null ? '' : v.toFixed(4),
      ),
    ])
  }
  return rows
    .map((row) => row.map((s) => '"' + String(s).replaceAll('"', '""') + '"').join(','))
    .join('\r\n')
}
