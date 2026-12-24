import { useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Calculator,
  ChevronRight,
  CloudDownload,
  Download,
  History,
  LockKeyhole,
  Save,
  Search,
  ShieldCheck,
  TableProperties,
  Upload,
  Wallet,
} from 'lucide-react'
import { Modal } from './Visual'
import {
  base,
  checkRevision,
  importProposal,
  labels,
  meters,
  plans,
  researchDate,
  schedule,
  type Revision,
  type Tariff,
  type Plan,
} from '../lib/prices'
import {
  outlook,
  upgradeScenario,
  breakdown,
  crossover,
  estimate,
  examples,
  fields,
  misses,
  onNewR2,
  outbound,
  proposal,
  quoteCSV,
  rateBook,
  storageRate,
  stored,
  validateWork,
  type Work,
  type Quote,
  type Field,
} from '../lib/costs'
import { fetchProposal } from '../lib/publicLookup.mjs'
import './costs.css'
import { ChartNoAxesCombined, Cable } from 'lucide-react'
import Profit, { profitKey } from './Profit'
import { priceImpact, demo, check } from '../lib/profit'
import { fetchBase } from '../lib/akamai'
import type { Space } from '../lib/types'

type Props = {
  view: 'costs' | 'rates' | 'providers' | 'profit'
  space: Space
  go: (to: string) => void
  notify: (text: string) => void
  /** Real server: this month's measured workload. The person is already known to be an operator. */
  measured?: Work
}
type Role = 'Operator' | 'Administrator'
type Saved = {
  at: string
  name: string
  work: Work
  plan: Plan
  price: number | null
  book: Revision[]
}
type Local = { log: Revision[]; saved: Saved[] }
const usd = (x: number | null) =>
  x === null ? 'Quote needed' : x.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const num = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 2 })
const rate = (p: Tariff, x: number) =>
  (p.currency === 'EUR' ? '€' : '$') + x.toLocaleString('en-US', { maximumFractionDigits: 12 })
const today = () => new Date().toISOString().slice(0, 10)
function exportFile(name: string, value: string, type = 'text/csv') {
  const a = document.createElement('a')
  a.download = 'DonLoft-' + name
  a.href = URL.createObjectURL(new Blob([value], { type }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1500)
}
function reference(p: Tariff) {
  return (
    <a className="co-ref" href={p.source} target="_blank" rel="noreferrer">
      Source <ArrowUpRight size={14} />
    </a>
  )
}
export default function Costs(props: Props) {
  const [role, enter] = useState<Role>()
  if (props.measured)
    return <Desk {...props} role="Administrator" exit={() => props.go('operations')} />
  if (role) return <Desk {...props} role={role} exit={() => enter(undefined)} />
  return (
    <section className="co co-entry">
      <button className="textbtn" onClick={() => props.go('operations')}>
        <ArrowLeft size={16} /> All operations
      </button>
      <div className="co-door">
        <div className="co-kicker">
          <LockKeyhole size={16} /> Internal tools · Local preview
        </div>
        <h2>
          {props.view === 'profit'
            ? 'Storage profitability'
            : props.view === 'providers'
              ? 'Provider integrations'
              : 'Storage costs'}
        </h2>
        <p>
          Explore margins, cost estimates and provider tools. Choose a role to try the sample data.
          These demo roles do not grant production access.
        </p>
        <button onClick={() => enter('Operator')}>
          <Calculator />
          <span>
            <b>Enter as operator</b>
            <small>View profitability, inspect providers and export scenarios.</small>
          </span>
          <ChevronRight />
        </button>
        <button onClick={() => enter('Administrator')}>
          <ShieldCheck />
          <span>
            <b>Enter as administrator</b>
            <small>Also edit usage, reconcile costs and update rates.</small>
          </span>
          <ChevronRight />
        </button>
        <small>
          Use aliases and public rates only. Changes stay in this browser and never affect customer
          bills or file placement.
        </small>
      </div>
    </section>
  )
}
type Edit = { rev: Revision; via?: string }
function Desk({
  view,
  space,
  go,
  notify,
  role,
  exit,
  measured,
}: Props & { role: Role; exit: () => void }) {
  const scenarios: Record<string, Work> = measured
    ? { 'DonLoft, measured this month': measured, ...examples }
    : examples
  const first = Object.keys(scenarios)[0]
  const admin = role === 'Administrator'
  const key = 'dl33-costs-' + space
  const original = useRef<string | null>(null)
  const [local, setLocal] = useState<Local | null>(() => {
    try {
      original.current = localStorage.getItem(key)
      const data: Local = JSON.parse(original.current || '{"log":[],"saved":[]}')
      if (!Array.isArray(data.log) || !Array.isArray(data.saved)) throw Error()
      data.log.forEach((r) => checkRevision(r, today()))
      data.saved.forEach((s) => {
        s.work = upgradeScenario(s.work)
        if (!base(s.plan)) throw Error()
        s.book.forEach((r) => checkRevision(r, today()))
      })
      return data
    } catch {
      return null
    }
  })
  const [work, update] = useState(scenarios[first])
  const [preset, title] = useState(first)
  const [focus, select] = useState<Plan>('b2')
  const [filter, search] = useState('')
  const [history, show] = useState(false)
  const [naming, name] = useState('')
  const [edit, open] = useState<Edit>()
  const [busy, spin] = useState(false)
  const [error, warn] = useState('')
  const [sort, order] = useState(true)
  const upload = useRef<HTMLInputElement>(null)
  const top = useRef<HTMLDivElement>(null)
  if (!local)
    return (
      <div className="co">
        <p role="alert">
          Cannot validate saved estimates. Check the device date and local storage. The original
          data is unchanged.
        </p>
        <button className="btn" onClick={exit}>
          Exit tools
        </button>
      </div>
    )
  const { log, saved } = local
  const book = rateBook(log)
  const matches = book.filter((p) =>
    (p.name + ' ' + p.region + ' ' + p.id).toLowerCase().includes(filter.trim().toLowerCase()),
  )
  const quotes = book.map((t) => estimate(t, work))
  if (sort) quotes.sort((a, b) => (a.total ?? Infinity) - (b.total ?? Infinity))
  const selected = quotes.find((q) => q.p.id === focus)!
  const peak = Math.max(...quotes.map((q) => q.total ?? 0), 0.01)
  const threshold = crossover(work, book)
  function persist(next: Local) {
    if (!admin && next.log !== log) throw Error('Administrator role required.')
    if (localStorage.getItem(key) !== original.current)
      throw Error('The catalog changed in another tab. Reload before saving.')
    const json = JSON.stringify(next)
    localStorage.setItem(key, json)
    original.current = json
    setLocal(next)
  }
  function change(patch: Partial<Work>) {
    const next = { ...work, ...patch }
    try {
      validateWork(next)
      update(next)
      title('Custom')
      warn('')
    } catch (e) {
      warn((e as Error).message)
    }
  }
  function start(p: Tariff, r?: Revision, via?: string) {
    if (!admin) return
    warn('')
    const last = log.find((c) => c.id === p.id)
    open({
      rev: r || {
        id: p.id,
        source: last?.source || p.source,
        reason: '',
        rates: p.rates,
        checked: today(),
        at: new Date().toISOString(),
      },
      via,
    })
  }
  function load(data: unknown, via: string) {
    const { proposed, ...rev } = importProposal(data, today())
    const p = book.find((t) => t.id === rev.id)!
    start(
      p,
      { ...rev, rates: { ...p.rates, ...proposed } },
      via +
        ' · ' +
        Object.keys(proposed).join(', ') +
        '. Check every remaining meter before applying.',
    )
  }
  async function lookup() {
    spin(true)
    warn('')
    try {
      load(await fetchProposal('aws'), 'AWS public catalog')
    } catch {
      warn(
        'AWS lookup unavailable. Check the provider source or import a proposal from the included price lookup script.',
      )
    } finally {
      spin(false)
    }
  }
  function restore(p: Tariff, rev?: Revision) {
    show(false)
    start(
      p,
      {
        id: p.id,
        rates: rev?.rates || base(p.id).rates,
        source: rev?.source || base(p.id).source,
        reason: rev ? 'Restore revision from ' + rev.at : 'Restore the original list',
        checked: rev?.checked || researchDate,
        at: new Date().toISOString(),
      },
      'Restore a previous price list. The history will be retained.',
    )
  }
  function group(heading: string, keys: Field[], initial = false, tip = '') {
    return (
      <details className="co-group" open={initial}>
        <summary>{heading}</summary>
        <div className="co-fields">
          {keys.map((k) => (
            <label key={k}>
              {fields[k]}
              <input
                type="number"
                step="any"
                min={k === 'fx' ? 0.0001 : 0}
                value={Number.isFinite(work[k]) ? work[k] : ''}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => change({ [k]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
        {tip && <small>{tip}</small>}
      </details>
    )
  }
  async function checkAkamai() {
    warn('')
    spin(true)
    try {
      const { minimum, source, checked } = await fetchBase()
      const p = book.find((p) => p.id === 'akamai')!
      start(
        p,
        {
          id: p.id,
          rates: { ...p.rates, minimum },
          source,
          checked,
          reason: 'Akamai API · monthly base fee check',
          at: new Date().toISOString(),
        },
        'Only the Frankfurt monthly minimum is fetched. Check remaining meters against the published plan.',
      )
    } catch {
      warn('Akamai public lookup unavailable. Check its official rates before updating.')
    } finally {
      spin(false)
    }
  }
  const expanded = view === 'providers' || view === 'profit'
  const snap = () => book.flatMap((p) => log.find((t) => t.id === p.id) || [])
  return (
    <div className="co" ref={top}>
      <div className="co-row">
        <span className="co-kicker">
          <ShieldCheck size={16} />
          {measured ? 'Planning estimates · Saved in this browser' : role + ' · Local demo'}
        </span>
        {!measured && (
          <button className="textbtn" onClick={exit}>
            Exit tools
          </button>
        )}
      </div>
      <div className="co-row co-nav">
        <div className="co-tabs pf-nav">
          {!measured && (
            <button aria-pressed={view === 'profit'} onClick={() => go('profit')}>
              <ChartNoAxesCombined />
              Profitability
            </button>
          )}
          <button aria-pressed={view === 'providers'} onClick={() => go('providers')}>
            <Cable />
            Providers
          </button>
          <button aria-pressed={view === 'costs'} onClick={() => go('costs')}>
            <Calculator />
            Calculator
          </button>
          <button aria-pressed={view === 'rates'} onClick={() => go('rates')}>
            <TableProperties />
            Price list
          </button>
        </div>
        {!expanded && (
          <div className="co-actions">
            <button className="btn" onClick={() => show(true)}>
              <History />
              History
            </button>
            {view === 'costs' ? (
              <>
                <button
                  className="btn"
                  onClick={() => name(preset === 'Custom' ? 'Custom workload' : preset)}
                >
                  <Save />
                  Save
                </button>
                <button
                  className="btn"
                  onClick={() =>
                    exportFile('estimate-' + work.period + '.csv', quoteCSV(book, work, log))
                  }
                >
                  <Download />
                  CSV
                </button>
              </>
            ) : (
              <button
                className="btn"
                onClick={() =>
                  exportFile(
                    'catalog-' + today() + '.json',
                    JSON.stringify({ checked: researchDate, book, log }, null, 2),
                    'application/json',
                  )
                }
              >
                <Download />
                Catalog
              </button>
            )}
          </div>
        )}
      </div>
      {error && (
        <p className="co-alert" role="alert">
          {error}
        </p>
      )}
      {expanded ? (
        <Profit
          key={view}
          {...{ view, space, notify, book, admin, exportFile }}
          blank={!!measured}
          calculate={(id, w) => {
            select(id)
            if (w) {
              update(w)
              title('Custom')
            }
            go('costs')
          }}
          openRates={(id) => {
            search(book.find((t) => t.id === id)!.name)
            go('rates')
          }}
        />
      ) : view === 'costs' ? (
        <>
          <div className="co-layout">
            <div className="co-panel co-form">
              <div className="co-row">
                <h2>Workload</h2>
                <button
                  className="textbtn"
                  onClick={() => {
                    title(first)
                    update(scenarios[first])
                    warn('')
                  }}
                >
                  Reset
                </button>
              </div>
              <label>
                {measured ? 'Workload' : 'Example scenario'}
                <select
                  value={preset}
                  onChange={(e) => {
                    title(e.target.value)
                    update(scenarios[e.target.value])
                    warn('')
                  }}
                >
                  {preset === 'Custom' && <option disabled>Custom</option>}
                  {Object.keys(scenarios).map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              {group('Storage', ['originals', 'retained', 'derivatives', 'parts'], true)}
              {group(
                'Delivery',
                ['direct', 'public', 'hits', 'other'],
                true,
                'Only public cache misses reach the origin. Include exports and backup transfers under processing.',
              )}
              {group(
                'Requests',
                ['writes', 'reads', 'event'],
                false,
                'Millions after caching. Include metadata and multipart calls. For B2 Class D, deduct the daily allowance before entering events.',
              )}
              {group(
                'Early deletions',
                ['removed', 'age'],
                false,
                'Monthly GB deleted before minimum retention. Use a single average age or model different cohorts separately.',
              )}
              {group(
                'Verified B2 routes',
                ['waiver', 'privateWaiver'],
                false,
                'Only waive bytes confirmed eligible by the provider. Delivery and compute charges remain separate.',
              )}
              {group(
                'Budget & overhead',
                ['fx', 'cdn', 'shared', 'budget'],
                false,
                'Use a planning exchange rate. Include backup storage, Workers, transcoding and support in other monthly costs. Zero budget hides alerts.',
              )}
              {group(
                'Forecast & exit',
                ['growth', 'setup', 'speed', 'exportReads'],
                false,
                'Apply the same annual growth to storage, bytes and request volumes. Enter effective transfer speed and estimated reads for a full export.',
              )}
              <details className="co-group" open>
                <summary>Pricing assumptions</summary>
                <label>
                  Rate date
                  <input
                    type="date"
                    value={work.period}
                    min={researchDate}
                    onChange={(e) => change({ period: e.target.value })}
                  />
                </label>
                <label className="co-check">
                  <input
                    type="checkbox"
                    checked={work.existing}
                    onChange={(e) => change({ existing: e.target.checked })}
                  />
                  R2 subscribed before 2027
                </label>
                <label className="co-check">
                  <input
                    type="checkbox"
                    checked={work.allowances}
                    onChange={(e) => change({ allowances: e.target.checked })}
                  />
                  Unused free allowances available
                </label>
                <small>
                  All entries use decimal GB. One billing month is modeled as 720 hours. Account
                  bundles and storage multiples remain in effect.
                </small>
              </details>
            </div>
            <div className="co-results">
              <Summary quote={selected} work={work} book={book} select={select} />
              <section className="co-panel co-chart">
                <div className="co-row">
                  <h2>Compare providers</h2>
                  <select
                    aria-label="Sort estimates"
                    value={sort ? 'cost' : 'list'}
                    onChange={(e) => order(e.target.value === 'cost')}
                  >
                    <option value="cost">Lowest cost</option>
                    <option value="list">Catalog order</option>
                  </select>
                </div>
                <small>USD per 30 days · Select a row for its breakdown</small>
                <div className="co-bars">
                  {quotes.map((q) => (
                    <button
                      key={q.p.id}
                      aria-pressed={focus === q.p.id}
                      onClick={() => {
                        select(q.p.id)
                        top.current
                          ?.querySelector('.co-summary')
                          ?.scrollIntoView({ block: 'nearest' })
                      }}
                    >
                      <span>
                        {q.p.name}
                        {q.p.provisional ? ' *' : ''}
                      </span>
                      <i>
                        <em
                          style={{ width: (q.total === null ? 0 : (100 * q.total) / peak) + '%' }}
                        />
                      </i>
                      <b>{usd(q.total)}</b>
                    </button>
                  ))}
                </div>
                <small>
                  * Provisional regional rate. Check contract, redundancy and policy before
                  choosing. Tax excluded.
                </small>
              </section>
              <section className="co-panel co-notes">
                <h2>Decision checks</h2>
                <p>
                  {threshold
                    ? 'At ' +
                      num(threshold) +
                      ' GB of nonpartner outbound, B2 ties OVHcloud Paris. Additional billable traffic favors Paris at these rates.'
                    : 'No positive B2 crossover with fixed OVHcloud delivery under these rates.'}
                </p>
                <p>
                  R2 Standard switches on {schedule(work.existing)}. At this workload the new rate
                  changes monthly cost by{' '}
                  <b>
                    {usd(
                      estimate(
                        book.find((p) => p.id === 'r2')!,
                        { ...work, period: '2027-03-15' },
                      ).total! -
                        estimate(
                          book.find((p) => p.id === 'r2')!,
                          {
                            ...work,
                            period: researchDate,
                          },
                        ).total!,
                    )}
                  </b>
                  .
                </p>
                <button className="textbtn" onClick={() => go('rates')}>
                  Review price list <ChevronRight size={16} />
                </button>
              </section>
            </div>
          </div>
        </>
      ) : (
        <>
          <section className="co-panel co-book">
            <div className="co-row">
              <div>
                <h2>Object storage prices</h2>
                <small>20 providers · 21 plans · Public rates before tax</small>
              </div>
              <label className="co-search">
                <Search size={17} />
                <input
                  aria-label="Search rates"
                  placeholder="Provider or region"
                  value={filter}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
            </div>
            <p>
              Compare first-tier rates in their native units. Expand each plan for limits, tiers and
              source details. Recheck after 30 days.
            </p>
            {admin ? (
              <div className="co-actions">
                <button className="btn" disabled={busy || !!edit} onClick={lookup}>
                  <CloudDownload />
                  {busy ? 'Checking…' : 'Check AWS live'}
                </button>
                <button className="btn" disabled={busy || !!edit} onClick={checkAkamai}>
                  <CloudDownload />
                  Check Akamai live
                </button>
                <button className="btn" disabled={busy} onClick={() => upload.current?.click()}>
                  <Upload />
                  Import proposal
                </button>
                <input
                  hidden
                  ref={upload}
                  type="file"
                  accept=".json"
                  onChange={async (e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (!f) return
                    try {
                      if (f.size > 16384) throw Error('Choose a proposal under 16 KB.')
                      load(JSON.parse(await f.text()), 'Imported proposal')
                    } catch (e) {
                      warn((e as Error).message)
                    }
                  }}
                />
              </div>
            ) : (
              <small>To update prices, exit tools and choose Administrator.</small>
            )}
            {admin && (
              <small>
                AWS Ireland and Akamai Frankfurt use anonymous lookups for selected public rates.
                Import AWS or Azure JSON from the source kit. All other rates use manual
                verification.
              </small>
            )}
            {matches.length === 0 && (
              <p>
                No matches.{' '}
                <button className="textbtn" onClick={() => search('')}>
                  Clear search
                </button>
              </p>
            )}
            {matches.map((p) => {
              const last = log.find((c) => c.id === p.id)
              const date = last?.checked ?? researchDate
              const due = Date.parse(today()) - Date.parse(date) > 30 * 86400000
              return (
                <article className="co-plan" key={p.id}>
                  <div className="co-rate">
                    <div>
                      <b>{p.name}</b>
                      <small>{p.region}</small>
                    </div>
                    <div>
                      <small>
                        {p.id === 'r2' && onNewR2(work) ? '2027 storage' : 'Storage'} / {p.unit}
                        {p.hourly ? '·h' : '·mo'}
                      </small>
                      <strong>{rate(p, storageRate(p, work))}</strong>
                    </div>
                    <div>
                      <small>Outbound / {p.bandwidthUnit ?? p.unit}</small>
                      <strong>{rate(p, p.rates.egress)}</strong>
                    </div>
                    <div>
                      <small>
                        {due
                          ? 'Recheck'
                          : last
                            ? 'Local review'
                            : p.provisional
                              ? 'Provisional'
                              : 'Checked'}
                      </small>
                      {date}
                    </div>
                    <div className="co-actions">
                      {reference(p)}
                      {admin && (
                        <button
                          className="btn"
                          aria-label={'Update ' + p.name}
                          disabled={busy}
                          onClick={() => start(p)}
                        >
                          Update
                        </button>
                      )}
                    </div>
                  </div>
                  <details>
                    <summary>Rates and conditions</summary>
                    <p>{p.note}</p>
                    <div className="co-fields">
                      {meters(p).map((k) => (
                        <span key={k}>
                          {labels(p)[k]} <b>{p.rates[k]}</b>
                        </span>
                      ))}
                    </div>
                    <small>
                      {p.currency} · Original rate source above.{' '}
                      {last && (
                        <a className="co-ref" href={last.source} target="_blank" rel="noreferrer">
                          Local review source ↗
                        </a>
                      )}
                    </small>
                    {admin && last && (
                      <button className="textbtn" onClick={() => restore(p)}>
                        Restore original rates
                      </button>
                    )}
                  </details>
                </article>
              )
            })}
          </section>
        </>
      )}
      {!expanded && (
        <p className="co-foot">
          Local estimates only · FX assumption €1 = {usd(work.fx)} · Customer prices and live
          routing stay unchanged.
        </p>
      )}
      {naming && (
        <SaveEstimate
          initial={naming}
          close={() => name('')}
          save={(n) => {
            persist({
              log,
              saved: [
                {
                  name: n,
                  at: new Date().toISOString(),
                  work,
                  plan: focus,
                  price: selected.total,
                  book: snap(),
                },
                ...saved,
              ],
            })
            name('')
            notify('Estimate saved in History')
          }}
        />
      )}
      {history && (
        <Modal title="History" close={() => show(false)} wide>
          <div className="co">
            <h3>Saved estimates</h3>
            {!saved.length && <p>Save a workload to keep its original estimate and rates.</p>}
            {saved.map((s, i) => (
              <div className="co-hist" key={s.at}>
                <b>
                  {s.name} · {base(s.plan).name}
                </b>
                <small>
                  {s.at.slice(0, 10)} · Saved {usd(s.price)} · Current list{' '}
                  {usd(
                    estimate(
                      book.find((p) => p.id === s.plan)!,
                      s.work,
                    ).total,
                  )}
                </small>
                <div className="co-actions">
                  <button
                    className="textbtn"
                    onClick={() => {
                      select(s.plan)
                      update(s.work)
                      title('Custom')
                      show(false)
                      go('costs')
                    }}
                  >
                    Load with current rates
                  </button>
                  <button
                    className="textbtn"
                    onClick={() =>
                      exportFile(
                        'saved-' + (i + 1) + '.csv',
                        quoteCSV(rateBook(s.book), s.work, s.book),
                      )
                    }
                  >
                    Original CSV
                  </button>
                </div>
              </div>
            ))}
            <h3>Price revisions</h3>
            {!log.length && <p>No local price updates.</p>}
            {log.map((r, i) => {
              const prev = log.slice(i + 1).find((t) => t.id === r.id)
              const p = base(r.id)
              const prior = prev?.rates ?? p.rates
              return (
                <div className="co-hist" key={r.at}>
                  <b>
                    {p.name} · {r.at.slice(0, 16).replace('T', ' ')} UTC
                  </b>
                  <small>
                    {r.reason} · Checked {r.checked} · {reference({ ...p, source: r.source })}
                  </small>
                  {meters(p)
                    .filter((k) => r.rates[k] !== prior[k])
                    .map((k) => (
                      <div key={k}>
                        {labels(p)[k]} · {prior[k]} → {r.rates[k]}
                      </div>
                    ))}
                  {admin && log.find((l) => l.id === r.id) === r && (
                    <button className="textbtn" onClick={() => restore(p, prev)}>
                      Reverse update
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </Modal>
      )}
      {admin && edit && (
        <EditPlan
          space={space}
          init={edit}
          work={work}
          book={book}
          close={() => open(undefined)}
          commit={(rev) => {
            persist({ log: [rev, ...log], saved })
            open(undefined)
            notify('Local prices updated')
          }}
        />
      )}
    </div>
  )
}
function Summary({
  quote: q,
  work: w,
  book,
  select,
}: {
  quote: Quote
  work: Work
  book: Tariff[]
  select: (id: Plan) => void
}) {
  const { p, total } = q
  const long = outlook(p, w)
  const b = estimate(
    book.find((p) => p.id === 'b2')!,
    w,
  )
  const delta = total === null ? null : total - b.total!
  return (
    <section className="co-panel co-summary">
      <div className="co-row">
        <label>
          <Wallet size={18} /> Monthly estimate
        </label>
        <select
          aria-label="Focus provider"
          value={p.id}
          onChange={(e) => select(e.target.value as Plan)}
        >
          {book.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <div className="co-amount" aria-live="polite">
        {usd(total)}
        {total !== null && <small>USD / 30 days</small>}
      </div>
      <small>
        {p.region}
        {p.id !== 'b2' && delta !== null
          ? ' · ' + usd(Math.abs(delta)) + (delta < 0 ? ' below' : ' above') + ' B2'
          : ''}
      </small>
      {q.policy && (
        <p className="co-alert">{q.policy}. Request a written quote before comparing.</p>
      )}
      {p.id === 'azure' && q.eligible > 10100 && (
        <p className="co-alert">
          Azure API and website thresholds differ. Confirm the bandwidth tiers.
        </p>
      )}
      {w.budget > 0 && total !== null && (
        <div className="co-budget">
          <span>
            <em
              style={{
                width: Math.min(100, (100 * total) / w.budget) + '%',
                background: total > w.budget ? 'var(--red)' : undefined,
              }}
            />
          </span>
          <small>
            {usd(Math.abs(total - w.budget))} {total > w.budget ? 'over' : 'left of'}{' '}
            {usd(w.budget)} budget
          </small>
        </div>
      )}
      <div className="co-stats">
        <span>
          <small>Stored GB</small>
          {num(stored(w))}
        </span>
        <span>
          <small>Origin GB</small>
          {num(outbound(w))}
        </span>
        <span>
          <small>Misses GB</small>
          {num(misses(w))}
        </span>
      </div>
      <details open>
        <summary>Cost breakdown</summary>
        {breakdown.map((k, i) => (
          <div key={k} className="co-row">
            <span>{k}</span>
            <b>{q.policy && i === 1 ? 'Quote needed' : usd(q.fees[i])}</b>
          </div>
        ))}
        <small>
          Before tax · {p.currency === 'EUR' ? 'Converted at €1 = ' + usd(w.fx) + ' · ' : ''}Pricing
          date {w.period}
        </small>
      </details>
      <details>
        <summary>Forecast &amp; exit</summary>
        <div className="co-row">
          <span>12 periods</span>
          <b>{usd(long.first)}</b>
        </div>
        <div className="co-row">
          <span>36 periods</span>
          <b>{usd(long.three)}</b>
        </div>
        <small>
          30 days per period, {w.growth}% growth every 12 periods and {usd(w.setup)} setup. Uses the
          applicable R2 rate at each period start. Fixed overhead and FX.
        </small>
        <div className="co-row">
          <span>Full export · {num(long.volume)} GB</span>
          <b>{usd(long.extra)}</b>
        </div>
        <small>
          {long.hours === null
            ? 'Set transfer speed'
            : num(long.hours) + ' hours at ' + num(w.speed) + ' Mbps'}{' '}
          · Extra source charges for one transfer this month, including {num(w.exportReads)} M extra
          reads. Excludes destination, dual storage and metadata recovery. Edit assumptions under
          Forecast &amp; exit.
        </small>
      </details>
      <details>
        <summary>Billing rules</summary>
        <p>{p.note}</p>
        {q.included > 0 && (
          <p>
            {num(q.included)} GB included · {num(q.waived)} GB waived · {num(q.over)} GB over
            allowance
          </p>
        )}
        {reference(p)}
      </details>
    </section>
  )
}
function SaveEstimate({
  initial,
  close,
  save,
}: {
  initial: string
  close: () => void
  save: (name: string) => void
}) {
  const [name, input] = useState(initial)
  const [err, set] = useState('')
  return (
    <Modal title="Save estimate" close={close}>
      <form
        className="co"
        onSubmit={(e) => {
          e.preventDefault()
          try {
            save(name.trim())
          } catch (e) {
            set((e as Error).message)
          }
        }}
      >
        <label>
          Scenario name
          <input
            autoFocus
            required
            maxLength={80}
            value={name}
            onChange={(e) => input(e.target.value)}
          />
        </label>
        <p>Keep a copy of this workload and the rates used in this browser.</p>
        {err && <p role="alert">{err}</p>}
        <footer>
          <button disabled={!name.trim()} className="btn primary">
            Save estimate
          </button>
        </footer>
      </form>
    </Modal>
  )
}
function EditPlan({
  space,
  init,
  work,
  book,
  close,
  commit,
}: {
  space: Space
  init: Edit
  work: Work
  book: Tariff[]
  close: () => void
  commit: (r: Revision) => void
}) {
  const [rev, set] = useState(init.rev)
  const [impact, setImpact] = useState<ReturnType<typeof priceImpact>>()
  const snapshot = useRef<string | null>(null)
  const [confirm, review] = useState(false)
  const [err, warn] = useState('')
  const p = book.find((t) => t.id === rev.id)!
  const keys = meters(p)
  const changes = keys.filter((k) => p.rates[k] !== rev.rates[k])
  const [prev, next] = confirm ? proposal(rev, book, work) : []
  const title = labels(p)
  return (
    <Modal wide title={(confirm ? 'Review · ' : 'Update · ') + p.name} close={close}>
      <form
        className="co"
        onSubmit={(e) => {
          e.preventDefault()
          try {
            const change = { ...rev, at: new Date().toISOString() }
            checkRevision(change, today())
            if (!confirm) {
              snapshot.current = localStorage.getItem(profitKey(space))
              const entries = snapshot.current ? check(JSON.parse(snapshot.current)) : demo()
              setImpact(priceImpact(entries, book, { ...p, rates: rev.rates }))
              review(true)
              warn('')
              e.currentTarget.closest('dialog')?.scrollTo(0, 0)
            } else {
              if (snapshot.current !== localStorage.getItem(profitKey(space)))
                throw Error('The profitability model changed. Go back to review this update again.')
              commit(change)
            }
          } catch (e) {
            warn((e as Error).message)
          }
        }}
      >
        <div className="co-row">
          <b>
            {p.region} · {p.currency}
          </b>
          {reference(p)}
        </div>
        {init.via && <p className="co-alert">{init.via}</p>}
        {!confirm ? (
          <>
            <p>{p.note}</p>
            <div className="co-fields">
              {keys.map((k) => (
                <label key={k}>
                  {title[k]}
                  <input
                    required
                    type="number"
                    min="0"
                    step="any"
                    value={Number.isFinite(rev.rates[k]) ? rev.rates[k] : ''}
                    onChange={(e) =>
                      set({
                        ...rev,
                        rates: {
                          ...rev.rates,
                          [k]: e.target.value === '' ? NaN : Number(e.target.value),
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <label>
              Public source URL
              <input
                type="url"
                required
                maxLength={800}
                value={rev.source}
                onChange={(e) => set({ ...rev, source: e.target.value })}
              />
            </label>
            <label>
              Checked on
              <input
                type="date"
                required
                max={today()}
                value={rev.checked}
                onChange={(e) => set({ ...rev, checked: e.target.value })}
              />
            </label>
            <label>
              Reason for update
              <input
                required
                minLength={4}
                maxLength={300}
                placeholder="What changed or was verified?"
                value={rev.reason}
                onChange={(e) => set({ ...rev, reason: e.target.value })}
              />
            </label>
          </>
        ) : (
          <>
            <p>
              Checked {rev.checked} · {rev.reason}
            </p>
            <a href={rev.source} className="co-ref" target="_blank" rel="noreferrer">
              {rev.source}
            </a>
            <div className="co-hist">
              {changes.length
                ? changes.map((k) => (
                    <div key={k}>
                      {title[k]} · {p.rates[k]} → <b>{rev.rates[k]}</b>
                    </div>
                  ))
                : 'No numeric changes. This records a price check.'}
            </div>
            <h3>Impact on this workload</h3>
            <p>
              {usd(prev.total)} → <b>{usd(next.total)}</b> per 30 days
            </p>
            {impact && (
              <div className="pf">
                <h3>Portfolio impact</h3>
                {impact.affected ? (
                  <>
                    <div className="pf-pair">
                      {[impact.before, impact.after].map((v, i) => (
                        <div key={i}>
                          {i ? 'Proposed' : 'Current'} gross profit
                          <b>{usd(v.profit === null ? null : v.profit / 100)}</b>
                          <small>
                            {v.margin === null
                              ? 'Margin unavailable'
                              : v.margin.toFixed(1) + '% margin'}
                          </small>
                        </div>
                      ))}
                    </div>
                    <small>
                      {impact.affected} account(s) use this plan. {impact.held} entered supplier
                      amounts stay fixed.
                    </small>
                  </>
                ) : (
                  <p>No usage is assigned to this plan in the current model.</p>
                )}
              </div>
            )}
            <p>
              This replaces the local plan for new estimates immediately. Original saved estimates
              remain available in History.
            </p>
          </>
        )}
        {err && (
          <p className="co-alert" role="alert">
            {err}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={() => (confirm ? review(false) : close())}>
            {confirm ? 'Back' : 'Cancel'}
          </button>
          <button className="btn primary">{confirm ? 'Apply locally' : 'Review update'}</button>
        </footer>
      </form>
    </Modal>
  )
}
