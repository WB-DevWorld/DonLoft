import { useState, useRef } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  CircleHelp,
  Download,
  Plus,
  Search,
  SlidersHorizontal,
  Upload,
} from 'lucide-react'
import { Modal } from './Visual'
import { base, type Tariff, type Plan, researchDate } from '../lib/prices'
import { profiles } from '../lib/providers'
import {
  allocate,
  check,
  demo,
  empty,
  groupRows,
  keys,
  meters,
  parseInventory,
  parseUsage,
  poolKey,
  reprice,
  reportCSV,
  size,
  summarize,
  traffic,
  usageCSV,
  type Ledger,
  type Dimension,
  type Usage,
  type Segment,
  type Summary,
  type Bill,
} from '../lib/profit'
import { type Work, examples } from '../lib/costs'
import './profit.css'

const money = (n: number | null) =>
  n === null
    ? 'Quote needed'
    : (n / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const pct = (n: number | null) => (n === null ? '—' : n.toFixed(1) + '%')
const dims: Record<Dimension, string> = {
  app: 'Apps',
  customer: 'Customers',
  workspace: 'Workspaces',
  plan: 'Accounts',
}
const iconColor = ['#3167ee', '#8861ce', '#12988b', '#b06439', '#547298', '#6a7590']
const sum = (rows: number[]) => rows.reduce((a, b) => a + b, 0)
function tone(item: Summary, target: number) {
  return item.profit === null
    ? 'pending'
    : item.profit < 0
      ? 'loss'
      : item.margin === null
        ? 'none'
        : item.margin >= target
          ? 'good'
          : 'pending'
}
type FileOut = (name: string, content: string, mime?: string) => void
type Props = {
  book: Tariff[]
  admin: boolean
  space: string
  notify: (msg: string) => void
  exportFile: FileOut
  calculate: (id: Plan, w?: Work) => void
  view: 'profit' | 'providers'
  blank?: boolean
  openRates: (id: Plan) => void
}
type Pool = ReturnType<typeof allocate>['pools'][number]
type Screen =
  | { type: 'help' | 'data' | 'settings' }
  | { type: 'group'; seg: Segment }
  | { type: 'usage'; row: Usage; source?: string }
  | { type: 'pool'; pool: Pool }
  | { type: 'provider'; p: Tariff }
  | { type: 'confirm'; draft: Ledger; note: string }
const failure = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong.')
function Mix({ s }: { s: Summary }) {
  const values = [s.provider, s.direct, s.shared],
    labels = ['Provider', 'Other direct', 'Shared']
  return (
    <div className="pf-mix">
      {s.cost !== null && s.cost > 0 && (
        <div className="pf-track" aria-hidden>
          {values.map((v, i) => (
            <i
              key={i}
              style={{ width: ((v || 0) / s.cost!) * 100 + '%', background: iconColor[i] }}
            />
          ))}
        </div>
      )}
      <div className="pf-legend">
        {values.map((v, i) => (
          <span key={i}>
            <i style={{ background: iconColor[i] }} />
            {labels[i]} <strong>{money(v)}</strong>
          </span>
        ))}
      </div>
    </div>
  )
}
function KPIs({ s, target }: { s: Summary; target: number }) {
  return (
    <div className="pf-kpis">
      <div>
        <span>Net revenue</span>
        <b>{money(s.revenue)}</b>
      </div>
      <div>
        <span>Cost of revenue</span>
        <b>{money(s.cost)}</b>
      </div>
      <div>
        <span>Gross profit</span>
        <b className={s.profit !== null && s.profit < 0 ? 'loss' : ''}>{money(s.profit)}</b>
      </div>
      <div>
        <span>Gross margin</span>
        <b className={tone(s, target)}>{pct(s.margin)}</b>
      </div>
    </div>
  )
}
export const profitKey = (space: string) => 'dl33-profit-' + space
export default function Profit({
  view,
  admin,
  space,
  notify,
  book,
  exportFile,
  calculate,
  openRates,
  blank,
}: Props) {
  const key = profitKey(space)
  const saved = useRef<string | null>(null)
  const [data, setData] = useState<Ledger | null>(() => {
    try {
      saved.current = localStorage.getItem(key)
      if (saved.current) return check(JSON.parse(saved.current))
      // On the real server nothing starts from the sample figures.
      return blank ? { ...demo(), lines: [], bills: [] } : demo()
    } catch {
      return null
    }
  })
  const [screen, show] = useState<Screen>()
  const [err, warn] = useState('')
  const [dim, pivot] = useState<Dimension>('app')
  const [q, search] = useState('')
  const [app, focus] = useState('')
  const [risk, filter] = useState('all')
  const [sort, order] = useState('revenue')
  const [term, find] = useState('')
  const [chosen, choose] = useState('all')
  const [pending, stage] = useState<ReturnType<typeof parseInventory>>()
  const file = useRef<HTMLInputElement>(null)
  const [scenario, move] = useState<Plan>('ovh')
  const [undo, remember] = useState<Ledger>()
  const close = () => {
    show(undefined)
    warn('')
    stage(undefined)
  }
  const open = (s: Screen) => {
    warn('')
    stage(undefined)
    show(s)
  }
  if (!data)
    return (
      <section className="pf">
        <p role="alert">
          The local model could not be verified. No records have been overwritten. Check local
          storage in this browser.
        </p>
      </section>
    )
  const d = data
  // allocate() rejects an empty ledger, which is how the real server starts.
  const { items, pools, fallback }: ReturnType<typeof allocate> = d.lines.length
    ? allocate(d, book)
    : { items: [], pools: [], fallback: false }
  const options = [...new Set(items.map((r) => r.row.app))].sort()
  const total = summarize(items, d.target)
  const sel = app ? items.filter((r) => r.row.app === app) : items
  const full = groupRows(sel, dim, d.target)
  const rows = full
    .filter((r) => {
      if (risk === 'loss' && (r.profit === null || r.profit >= 0)) return false
      if (risk === 'goal' && (r.margin === null || r.margin >= d.target)) return false
      if (risk === 'free' && r.revenue > 0) return false
      if (risk === 'quote' && r.cost !== null) return false
      return (r.name + ' ' + r.context).toLowerCase().includes(q.trim().toLowerCase())
    })
    .sort((a, b) =>
      sort === 'margin'
        ? (a.margin ?? Infinity) - (b.margin ?? Infinity)
        : sort === 'cost'
          ? (b.cost ?? -1) - (a.cost ?? -1)
          : sort === 'profit'
            ? (a.profit ?? Infinity) - (b.profit ?? Infinity)
            : b.revenue - a.revenue,
    )
  const visible = rows.flatMap((r) => r.entries)
  const summary = summarize(visible, d.target)
  const trouble = rows.filter((r) => r.profit !== null && r.profit < 0)
  const pendingCount = rows.filter((r) => r.cost === null).length
  const filtered = !!(app || q || risk !== 'all')
  function reset() {
    focus('')
    search('')
    filter('all')
  }
  function review(draft: Ledger, note: string) {
    if (!admin) return
    try {
      check(draft)
      allocate(draft, book)
      open({ type: 'confirm', draft, note })
    } catch (e) {
      warn(failure(e))
    }
  }
  function save(next: Ledger) {
    if (!admin) return
    try {
      check(next)
      if (localStorage.getItem(key) !== saved.current)
        throw Error('The model changed in another tab. Reload before saving.')
      const text = JSON.stringify(next)
      localStorage.setItem(key, text)
      saved.current = text
      remember(d)
      setData(next)
      reset()
      close()
      notify('Local model saved')
    } catch (e) {
      warn(failure(e))
    }
  }
  function openPool(pool: Pool) {
    move(pool.plan === 'ovh' ? 'b2' : 'ovh')
    open({ type: 'pool', pool })
  }
  function newRow(p?: Plan, gb = 0, source?: string) {
    open({
      type: 'usage',
      source,
      row: { ...empty, plan: p || 'b2', gb, id: 'U-' + crypto.randomUUID().slice(0, 10) },
    })
  }
  function replaceUsage(row: Usage, remove = false) {
    const found = d.lines.find((r) => r.id === row.id)
    const lines = remove
      ? d.lines.filter((r) => r.id !== row.id)
      : found
        ? d.lines.map((r) => (r.id === row.id ? row : r))
        : [...d.lines, row]
    const planned = { ...d, lines }
    const changed = found && poolKey(found) !== poolKey(row)
    if (
      d.bills.some(
        (b) =>
          (poolKey(b) === poolKey(row) || (changed && poolKey(b) === poolKey(found!))) &&
          !lines.some((r) => poolKey(r) === poolKey(b)),
      )
    ) {
      warn('Clear the entered cost for this account before removing its last usage row.')
      return
    }
    review(
      planned,
      remove
        ? 'Remove this usage row from the local model.'
        : found
          ? 'Update this usage allocation.'
          : 'Add one allocation. Enter only revenue and costs that have not already been counted.',
    )
  }
  async function readFile(f: File, inventory?: Plan) {
    try {
      if (f.size > (inventory ? 8192 : 1500000))
        throw Error('File too large. Use a summary export.')
      const text = await f.text()
      if (inventory) {
        const inv = parseInventory(JSON.parse(text))
        if (inv.plan !== inventory)
          throw Error('Inventory belongs to another plan. Select its matching provider first.')
        stage(inv)
        warn('')
        return
      }
      const csv = f.name.toLowerCase().endsWith('.csv')
      const next = csv ? parseUsage(text, d) : check(JSON.parse(text))
      review(
        next,
        csv
          ? 'Replace all usage rows. Keep assumptions and remove any entered supplier charges.'
          : 'Replace the local model, including assumptions and supplier charges. The active price list stays unchanged.',
      )
    } catch (e) {
      warn(failure(e))
    }
  }
  function providerCards() {
    const matches = book.filter((p) => {
      const info = profiles[p.id]
      return (
        [p.name, p.id, p.region, info.vendor, info.protocol, info.fit]
          .join(' ')
          .toLowerCase()
          .includes(term.trim().toLowerCase()) &&
        (chosen === 'all' ||
          (chosen === 'active'
            ? pools.some((t) => t.plan === p.id)
            : chosen === 'api'
              ? ['aws', 'azure', 'akamai'].includes(p.id)
              : p.provisional))
      )
    })
    return (
      <section className="pf-directory">
        <div className="pf-heading">
          <div>
            <h2>Provider integrations</h2>
            <small>20 providers · 21 plans · Read-only inventory via local profiles</small>
          </div>
          <button className="btn" onClick={() => open({ type: 'help' })}>
            <CircleHelp />
            How it works
          </button>
        </div>
        <div className="pf-controls">
          <label className="co-search">
            <Search size={18} />
            <input
              aria-label="Find provider"
              placeholder="Provider, region or protocol"
              value={term}
              onChange={(e) => find(e.target.value)}
            />
          </label>
          <select
            aria-label="Integration filter"
            value={chosen}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="all">All plans</option>
            <option value="active">In this model</option>
            <option value="api">Public price API</option>
            <option value="review">Provisional</option>
          </select>
        </div>
        <div className="pf-grid">
          {matches.map((p) => {
            const info = profiles[p.id],
              use = pools.filter((t) => t.plan === p.id)
            return (
              <article key={p.id}>
                <div className="pf-heading">
                  <span className="pf-sign">{p.id.toUpperCase()}</span>
                  {use.length > 0 && <span className="pf-badge">In model</span>}
                </div>
                <h3>{p.name}</h3>
                <small>{p.region}</small>
                <p>{info.fit}</p>
                <small>
                  {info.protocol} ·{' '}
                  {['aws', 'akamai'].includes(p.id)
                    ? 'Live rate check'
                    : p.id === 'azure'
                      ? 'Price CLI'
                      : 'Manual rates'}
                </small>
                <button className="textbtn" onClick={() => open({ type: 'provider', p })}>
                  Open {p.name}
                  <ArrowRight size={15} />
                </button>
              </article>
            )
          })}
        </div>
        {!matches.length && (
          <p>
            No plans match.{' '}
            <button
              className="textbtn"
              onClick={() => {
                find('')
                choose('all')
              }}
            >
              Clear filters
            </button>
          </p>
        )}
      </section>
    )
  }
  const pool = screen?.type === 'pool' ? screen.pool : undefined
  const provider = screen?.type === 'provider' ? screen.p : undefined
  const proposal = pool ? reprice(d, pool.key, scenario, book) : undefined
  const seg = screen?.type === 'group' ? screen.seg : undefined
  const preview =
    screen?.type === 'confirm'
      ? summarize(allocate(screen.draft, book).items, screen.draft.target)
      : undefined
  const alert = err && (
    <p className="co-alert" role="alert">
      {err}
    </p>
  )
  const shown = rows.length > 0
  return (
    <div className="pf">
      {view === 'providers' ? (
        providerCards()
      ) : (
        <>
          <div className="pf-heading pf-title">
            <div>
              <h2>Storage profitability</h2>
              <small>
                {saved.current ? 'Local model' : 'Sample model'} · 30 days from {d.asOf} · USD
                before tax
              </small>
            </div>
            <div className="co-actions">
              <button
                className="icon"
                aria-label="How profitability works"
                onClick={() => open({ type: 'help' })}
              >
                <CircleHelp size={18} />
              </button>
              <button className="btn" onClick={() => open({ type: 'settings' })}>
                <SlidersHorizontal />
                Assumptions
              </button>
              <button className="btn" onClick={() => open({ type: 'data' })}>
                Data
              </button>
              {admin && (
                <button className="btn primary" onClick={() => newRow()}>
                  <Plus />
                  Add usage
                </button>
              )}
            </div>
          </div>
          <div className="pf-board">
            <div className="pf-heading">
              <div className="pf-scope">
                <select
                  aria-label="Application scope"
                  value={app}
                  onChange={(e) => focus(e.target.value)}
                >
                  <option value="">All applications</option>
                  {options.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
                <span>
                  {visible.length} usage rows · {fmt(summary.gb)} GB
                </span>
              </div>
              <span className="pf-badge">Target {d.target}%</span>
            </div>
            {shown ? (
              <>
                <KPIs s={summary} target={d.target} />
                <Mix s={summary} />
                <div className="pf-summary">
                  {pendingCount ? (
                    <span>
                      {pendingCount} {pendingCount === 1 ? 'group needs' : 'groups need'} a supplier
                      quote. Totals are incomplete.
                    </span>
                  ) : (
                    <span>
                      {summary.gap === 0
                        ? 'Target met at current cost.'
                        : money(summary.gap) + ' more net revenue to reach target at this cost.'}
                    </span>
                  )}
                  <span>{money(summary.internal)} internal recovery excluded</span>
                </div>
              </>
            ) : (
              <p>No results for these filters.</p>
            )}
          </div>
          <div className="pf-section">
            <div className="pf-controls">
              <div className="pf-tabs">
                {(Object.keys(dims) as Dimension[]).map((k) => (
                  <button
                    key={k}
                    aria-pressed={dim === k}
                    onClick={() => {
                      pivot(k)
                      search('')
                      filter('all')
                    }}
                  >
                    {dims[k]}
                  </button>
                ))}
              </div>
              <button
                className="textbtn"
                disabled={!shown}
                onClick={() =>
                  exportFile('margin-' + dim + '-' + d.asOf + '.csv', reportCSV(rows, dim, d))
                }
              >
                <Download size={16} />
                Export CSV
              </button>
            </div>
            <div className="pf-controls pf-filter">
              <label className="co-search">
                <Search size={16} />
                <input
                  aria-label="Search groups"
                  placeholder={'Search ' + dims[dim].toLowerCase()}
                  value={q}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
              <select
                value={risk}
                aria-label="Show groups"
                onChange={(e) => filter(e.target.value)}
              >
                <option value="all">All margins</option>
                <option value="loss">Loss-making</option>
                <option value="goal">Below target</option>
                <option value="free">No net revenue</option>
                <option value="quote">Needs a quote</option>
              </select>
              <select value={sort} aria-label="Sort by" onChange={(e) => order(e.target.value)}>
                <option value="revenue">Revenue ↓</option>
                <option value="cost">Cost ↓</option>
                <option value="profit">Profit ↑</option>
                <option value="margin">Margin ↑</option>
              </select>
              {filtered && (
                <button className="textbtn" onClick={reset}>
                  Clear filters
                </button>
              )}
            </div>
            <div className="pf-table">
              <div className="pf-line pf-label">
                <span>
                  {dims[dim]} · {rows.length}
                </span>
                <span>Revenue</span>
                <span>Cost</span>
                <span>Profit</span>
                <span>Margin</span>
                <span />
              </div>
              {rows.map((r, i) => (
                <button
                  key={r.key}
                  className="pf-line"
                  onClick={() =>
                    dim === 'plan'
                      ? openPool(pools.find((p) => p.key === r.key)!)
                      : open({ type: 'group', seg: r })
                  }
                >
                  <span className="pf-name">
                    <i style={{ background: iconColor[i % iconColor.length] }}>
                      {Array.from(r.name)[0]?.toUpperCase()}
                    </i>
                    <span>
                      <b>{r.name}</b>
                      <small>
                        {r.context ? r.context + ' · ' : ''}
                        {fmt(r.gb)} GB
                      </small>
                    </span>
                  </span>
                  <span>
                    <small>Revenue</small>
                    {money(r.revenue)}
                  </span>
                  <span>
                    <small>Cost</small>
                    {r.cost === null ? 'Quote' : money(r.cost)}
                  </span>
                  <span className={r.profit !== null && r.profit < 0 ? 'loss' : ''}>
                    <small>Profit</small>
                    {r.profit === null ? '—' : money(r.profit)}
                  </span>
                  <span className={'pf-margin ' + tone(r, d.target)}>
                    <small>Margin</small>
                    {pct(r.margin)}
                    <i aria-hidden>
                      <em style={{ width: Math.min(100, Math.abs(r.margin || 0)) + '%' }} />
                      <u style={{ left: d.target + '%' }} />
                    </i>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
            {!shown && (
              <p>
                Try another view or{' '}
                <button className="textbtn" onClick={reset}>
                  clear filters
                </button>
                .
              </p>
            )}
            <div className="pf-summary">
              <span>
                {trouble.length} loss-making · {rows.filter((r) => r.revenue <= 0).length} without
                positive revenue
              </span>
              <span>Margin uses total profit ÷ total revenue.</span>
            </div>
          </div>
          {fallback && (
            <p className="co-alert">
              No usage for the shared cost driver. Shared charges are split equally across rows.
            </p>
          )}
          <div className="pf-footer">
            <span>
              Supplier costs · {d.bills.length} entered, {pools.length - d.bills.length} estimated.
              Shared costs use{' '}
              {d.driver === 'workspace'
                ? 'equal workspace shares'
                : d.driver === 'traffic'
                  ? 'origin traffic'
                  : 'stored bytes'}
              .
            </span>
            <button className="textbtn" onClick={() => open({ type: 'help' })}>
              Method
            </button>
          </div>
        </>
      )}
      {screen?.type === 'help' && (
        <Modal title="How the model works" close={close} wide>
          <div className="pf co">
            <p>
              Use aggregate figures and aliases. Roles and data are local to this browser. No
              authenticated provider session is active.
            </p>
            <h3>One charge, several views</h3>
            <p>
              Group the same usage by customer, workspace, application or provider account. Costs
              are split before filtering. Never add these different views together. Enter earned
              storage revenue once, excluding tax, prepaid balances and internal transfers. Split a
              bundled subscription across its uses before importing.
            </p>
            <p>
              Gross profit is earned revenue less credits, provider costs, other direct costs and a
              share of common costs. Margin is undefined when net revenue is zero or negative.
              Internal recovery is shown separately.
            </p>
            <h3>Integrations</h3>
            <p>
              Use Providers to review adapter details, import measured inventory or check rates.
              Each plan supports an operator-run inventory workflow. A snapshot measures visible
              bytes, not a monthly bill. No credentials belong here. A live rate lookup only queries
              a public price catalog.
            </p>
            <p>
              Supplier estimates pool one account and plan at a time. Enter a comparable monthly
              cost under Accounts in the profitability table to replace a pool estimate. Inspect
              regional, policy and free tier assumptions before acting. A provider switch models a
              separate destination account.
            </p>
          </div>
        </Modal>
      )}
      {screen?.type === 'data' && (
        <Modal title="Model data" close={close} wide>
          <div className="co pf">
            <h3>Export</h3>
            <p>
              Use a model backup for usage, cost overrides and assumptions. Export the current price
              list separately. Grouped results are available from Export CSV.
            </p>
            <div className="co-actions">
              <button
                className="btn"
                onClick={() =>
                  exportFile('model.json', JSON.stringify(d, null, 2), 'application/json')
                }
              >
                Model JSON
              </button>
              <button className="btn" onClick={() => exportFile('usage.csv', usageCSV(d.lines))}>
                Usage CSV
              </button>
              <button
                className="btn"
                onClick={() => exportFile('template.csv', usageCSV(demo().lines.slice(0, 1)))}
              >
                CSV template
              </button>
            </div>
            {admin ? (
              <>
                <h3>Import</h3>
                <p>
                  Upload a model JSON or usage CSV with the supplied headers. Each unique ID
                  represents one allocation. Use plan codes from Providers. Amounts in USD, storage
                  and traffic in decimal GB and read/write requests in millions. Replace the example
                  row.
                </p>
                <input
                  type="file"
                  aria-label="Import model"
                  accept=".csv,.json"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void readFile(f)
                  }}
                />
                <p>Changes stay in this browser. Download a backup before replacing the model.</p>
                <div className="co-actions">
                  {undo && (
                    <button
                      className="btn"
                      onClick={() => review(undo, 'Return to the preceding saved model.')}
                    >
                      Undo last change
                    </button>
                  )}
                  <button
                    className="btn"
                    onClick={() => review(demo(), 'Replace current entries with synthetic data.')}
                  >
                    Restore sample
                  </button>
                </div>
              </>
            ) : (
              <p>Administrators can add or replace usage and supplier costs.</p>
            )}
            {alert}
          </div>
        </Modal>
      )}
      {screen?.type === 'settings' && <Settings {...{ d, admin, review, close }} error={err} />}
      {screen?.type === 'usage' && (
        <EditUsage
          {...{ d, close, book }}
          initial={screen.row}
          source={screen.source}
          submit={replaceUsage}
          error={err}
        />
      )}
      {screen?.type === 'confirm' && preview && (
        <Modal title="Review model change" close={close} wide>
          <div className="co pf">
            <p>{screen.note}</p>
            <div className="pf-pair">
              <div>
                Current model<b>{d.lines.length} rows</b>
                <small>
                  {money(total.profit)} profit · {pct(total.margin)}
                </small>
              </div>
              <div>
                Proposed model<b>{screen.draft.lines.length} rows</b>
                <small>
                  {money(preview.profit)} profit · {pct(preview.margin)}
                </small>
              </div>
            </div>
            <p>
              Applies to the complete local model. This will leave provider accounts and customer
              billing unchanged.
            </p>
            {alert}
            <footer>
              <button className="btn" onClick={close}>
                Cancel
              </button>
              <button className="btn primary" onClick={() => save(screen.draft)}>
                Apply model
              </button>
            </footer>
          </div>
        </Modal>
      )}
      {seg && (
        <Modal title={seg.name} close={close} wide>
          <div className="co pf">
            <small>
              {seg.context ? seg.context + ' · ' : ''}
              {fmt(seg.gb)} GB stored · {fmt(seg.egress)} GB from origin
            </small>
            <KPIs s={seg} target={d.target} />
            <Mix s={seg} />
            <p>
              {seg.cost === null
                ? 'A supplier quote is required.'
                : seg.revenue <= 0
                  ? 'No positive net revenue. Margin is undefined.'
                  : seg.gap === 0
                    ? 'At or above the margin target.'
                    : money(seg.gap) +
                      ' in additional net revenue would reach ' +
                      d.target +
                      '% if costs hold.'}
            </p>
            <h3>Usage and revenue</h3>
            <p>
              Each row is one share of the account bill. Select its provider to see the full pool.
            </p>
            {seg.entries.map((t) => (
              <div key={t.row.id} className="pf-entry">
                <strong>
                  {t.row.customer} / {t.row.workspace} · {t.row.app}
                </strong>
                <small>
                  {t.row.id} · {fmt(size(t.row))} GB stored · {fmt(traffic(t.row))} GB from origin
                </small>
                <p>
                  {money(t.revenue)} net revenue · {money(t.internal)} internal recovery
                </p>
                <small>
                  {money(t.provider)} provider + {money(t.direct)} direct + {money(t.shared)} shared
                </small>
                <div className="pf-heading">
                  <button
                    className="textbtn"
                    onClick={() => openPool(pools.find((p) => p.key === poolKey(t.row))!)}
                  >
                    {base(t.row.plan).name} · {t.row.account}
                    <ChevronRight size={15} />
                  </button>
                  {admin && (
                    <button className="btn" onClick={() => open({ type: 'usage', row: t.row })}>
                      Edit {t.row.id}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {pool && proposal && (
        <Modal title={pool.p.name + ' · ' + pool.account} close={close} wide>
          <div className="co pf">
            <small>
              Full account and plan · {pool.items.length} usage rows · {pool.p.region}
            </small>
            <div className="pf-pair">
              <div>
                List estimate<b>{money(pool.listed)}</b>
              </div>
              <div>
                Applied cost<b>{money(pool.used)}</b>
              </div>
            </div>
            {pool.policy && (
              <p className="co-alert">
                {pool.policy}. An entered amount does not confirm eligibility.
              </p>
            )}
            <p>
              {pool.bill
                ? 'Reference ' +
                  pool.bill.reference +
                  ' · ' +
                  (pool.listed === null
                    ? 'No listed comparison'
                    : money(pool.used! - pool.listed) + ' vs list')
                : 'Uses the active price list.'}
            </p>
            <small>{pool.p.note}</small>
            <div className="co-actions">
              <button className="textbtn" onClick={() => calculate(pool.plan, pool.input)}>
                Inspect in calculator <ArrowRight size={16} />
              </button>
            </div>
            <details>
              <summary>Allocated provider charges</summary>
              {pool.items.map((t) => (
                <div key={t.row.id} className="pf-entry">
                  <b>
                    {t.row.id} · {t.row.app} · {money(t.provider)}
                  </b>
                  <small>
                    {t.row.customer} / {t.row.workspace}
                  </small>
                  {!!t.drivers.length && (
                    <small>
                      {money(t.drivers[0])} capacity · {money(t.drivers[1])} outbound ·{' '}
                      {money(t.drivers[2])} requests · {money(sum(t.drivers.slice(3)))} other
                    </small>
                  )}
                  {admin && (
                    <button className="textbtn" onClick={() => open({ type: 'usage', row: t.row })}>
                      Edit {t.row.id}
                    </button>
                  )}
                </div>
              ))}
            </details>
            <details open>
              <summary>Model a provider switch</summary>
              <label>
                Destination plan
                <select value={scenario} onChange={(e) => move(e.target.value as Plan)}>
                  {book
                    .filter((p) => p.id !== pool.plan)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
              <div className="pf-pair">
                <div>
                  New pool cost<b>{money(proposal.pool.used)}</b>
                </div>
                <div>
                  Portfolio margin<b>{pct(proposal.after.margin)}</b>
                </div>
              </div>
              <p>
                {proposal.pool.used !== null && pool.used !== null
                  ? money(Math.abs(pool.used - proposal.pool.used)) +
                    (pool.used >= proposal.pool.used ? ' lower' : ' higher') +
                    ' every 30 days.'
                  : proposal.pool.policy || 'Comparison needs a quote.'}
              </p>
              <small>
                New, separate account at list rates. Excludes migration, redundancy and contract
                differences. No files move.
              </small>
            </details>
            {admin && <PoolCost pool={pool} d={d} review={review} />}
            {alert}
          </div>
        </Modal>
      )}
      {provider && (
        <Modal title={provider.name} close={close} wide>
          <div className="co pf">
            <small>
              {provider.region} · Plan code <b>{provider.id}</b> · {profiles[provider.id].protocol}
            </small>
            <p>{profiles[provider.id].fit}</p>
            <p className="co-alert">{profiles[provider.id].check}</p>
            <div className="co-actions">
              {[
                ['Setup', profiles[provider.id].setup],
                ['Usage', profiles[provider.id].usage],
                ['Rates', provider.source],
              ].map(([label, url]) => (
                <a key={url + label} className="co-ref" href={url} target="_blank" rel="noreferrer">
                  {label}
                  <ArrowUpRight size={14} />
                </a>
              ))}
            </div>
            <p>{provider.note}</p>
            <div className="co-actions">
              <button className="btn" onClick={() => openRates(provider.id)}>
                Review rates
              </button>
              <button className="btn" onClick={() => calculate(provider.id)}>
                Calculate
              </button>
              {admin && (
                <button className="btn" onClick={() => newRow(provider.id)}>
                  Add usage
                </button>
              )}
            </div>
            <h3>Measure visible storage</h3>
            <p>
              Use the source kit and a configured, read-only rclone profile. Run locally for one
              bucket or prefix. Listing objects may incur request fees.
            </p>
            <pre>
              node scripts/measure-storage.mjs --plan {provider.id} --remote myremote:bucket/prefix
              &gt; inventory.json
            </pre>
            <input
              ref={file}
              hidden
              type="file"
              accept=".json"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void readFile(f, provider.id)
              }}
            />
            <button className="btn" onClick={() => file.current?.click()}>
              <Upload />
              Import inventory
            </button>
            {pending && (
              <>
                <p>
                  {pending.objects.toLocaleString()} objects · {pending.bytes.toLocaleString()}{' '}
                  bytes · {pending.measuredAt.slice(0, 10)} UTC
                </p>
                <small>
                  Point-in-time estimate. Historical versions, transfers and requests are excluded.
                  Verify the monthly average before adding usage.
                </small>
                <div className="co-actions">
                  <button
                    className="btn"
                    onClick={() =>
                      calculate(provider.id, {
                        ...examples['DonLoft launch'],
                        originals: pending.bytes / 1e9,
                        retained: 0,
                        derivatives: 0,
                        parts: 0,
                        direct: 0,
                        public: 0,
                        hits: 0,
                        other: 0,
                        reads: 0,
                        writes: 0,
                      })
                    }
                  >
                    Estimate storage only
                  </button>
                  {admin && (
                    <button
                      className="btn"
                      onClick={() =>
                        newRow(
                          provider.id,
                          pending.bytes / 1e9,
                          'Visible inventory as of ' +
                            pending.measuredAt.slice(0, 10) +
                            '. Verify the period average before saving.',
                        )
                      }
                    >
                      Use in new row
                    </button>
                  )}
                </div>
              </>
            )}
            {alert}
          </div>
        </Modal>
      )}
    </div>
  )
}
type Review = (next: Ledger, note: string) => void
function Settings({
  d,
  admin,
  close,
  review,
  error,
}: {
  d: Ledger
  admin: boolean
  close: () => void
  review: Review
  error: string
}) {
  const [next, set] = useState(d)
  return (
    <Modal title="Model assumptions" close={close} wide>
      <form
        className="co pf"
        onSubmit={(e) => {
          e.preventDefault()
          if (admin) review(next, 'Recalculate every usage row with the updated assumptions.')
        }}
      >
        <fieldset disabled={!admin}>
          <div className="co-fields">
            <label>
              Pricing date
              <input
                type="date"
                min={researchDate}
                required
                value={next.asOf}
                onChange={(e) => set({ ...next, asOf: e.target.value })}
              />
            </label>
            <label>
              USD per EUR
              <input
                type="number"
                step="any"
                min={0.0001}
                max={100}
                required
                value={next.fx || ''}
                onChange={(e) => set({ ...next, fx: Number(e.target.value) })}
              />
            </label>
            <label>
              Shared cost · USD
              <input
                type="number"
                required
                step=".01"
                min="0"
                defaultValue={d.shared}
                onChange={(e) => set({ ...next, shared: Number(e.target.value) })}
              />
            </label>
            <label>
              Target margin %
              <input
                type="number"
                required
                step=".01"
                min="0"
                max="99.99"
                defaultValue={d.target}
                onChange={(e) => set({ ...next, target: Number(e.target.value) })}
              />
            </label>
          </div>
          <label>
            Allocate shared cost by
            <select
              value={next.driver}
              onChange={(e) => set({ ...next, driver: e.target.value as Ledger['driver'] })}
            >
              <option value="storage">Stored bytes</option>
              <option value="traffic">Origin traffic</option>
              <option value="workspace">Equal workspace shares</option>
            </select>
          </label>
          <label className="co-check">
            <input
              type="checkbox"
              checked={next.allowances}
              onChange={(e) => set({ ...next, allowances: e.target.checked })}
            />
            Unused free allowances available
          </label>
          <label className="co-check">
            <input
              type="checkbox"
              checked={next.existing}
              onChange={(e) => set({ ...next, existing: e.target.checked })}
            />
            R2 subscribed before 2027
          </label>
        </fieldset>
        <p>
          Shared costs can include common support, delivery services and recovery infrastructure.
          The target is an editable planning assumption.
        </p>
        {d.bills.length > 0 && (
          <p>Entered charges remain fixed. Recheck them when the pricing date or usage changes.</p>
        )}
        {error && (
          <p role="alert" className="co-alert">
            {error}
          </p>
        )}
        {admin ? (
          <footer>
            <button className="btn primary">Review assumptions</button>
          </footer>
        ) : (
          <small>Only the demo administrator can update assumptions.</small>
        )}
      </form>
    </Modal>
  )
}
function EditUsage({
  initial,
  source,
  book,
  d,
  submit,
  error,
  close,
}: {
  initial: Usage
  source?: string
  book: Tariff[]
  d: Ledger
  submit: (row: Usage, remove?: boolean) => void
  close: () => void
  error: string
}) {
  const [row, set] = useState(initial)
  const exists = d.lines.some((t) => t.id === initial.id)
  return (
    <Modal title={exists ? 'Edit usage · ' + row.id : 'Add usage'} wide close={close}>
      <form
        className="co pf"
        onSubmit={(e) => {
          e.preventDefault()
          submit(row)
        }}
      >
        {source && <p className="co-alert">{source}</p>}
        <small>
          One share of a 30-day period. Use aliases and enter the external revenue once. The same
          account label and plan share one tariff.
        </small>
        <div className="co-fields">
          {(['customer', 'workspace', 'app', 'account'] as const).map((k, i) => (
            <label key={k}>
              {['Customer', 'Workspace', 'Application', 'Account alias'][i]}
              <input
                required
                maxLength={75}
                list={'pfs-' + k}
                autoComplete="off"
                value={row[k]}
                onChange={(e) => set({ ...row, [k]: e.target.value })}
              />
              <datalist id={'pfs-' + k}>
                {[...new Set(d.lines.map((x) => x[k]))].map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
            </label>
          ))}
        </div>
        <label>
          Provider plan
          <select value={row.plan} onChange={(e) => set({ ...row, plan: e.target.value as Plan })}>
            {book.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.region}
              </option>
            ))}
          </select>
        </label>
        <h3>Usage</h3>
        <small>
          Average decimal GB, excluding retained versions. Enter origin requests after caching. M
          means millions.
        </small>
        {[keys.slice(0, 7), keys.slice(7)].map((ks, i) => (
          <div key={i}>
            {i === 1 && (
              <>
                <h3>Revenue and costs · USD</h3>
                <small>
                  Other direct costs include CDN, support, processing, payment fees or tax-exclusive
                  storage charges outside the modeled meters. Exclude charges already in provider
                  costs.
                </small>
              </>
            )}
            <div className="co-fields">
              {ks.map((k) => (
                <label key={k}>
                  {meters[k]}
                  <input
                    type="number"
                    min="0"
                    max={i === 1 ? 1e7 : k === 'hit' ? 100 : 100000}
                    required
                    step={i === 1 ? '.01' : 'any'}
                    defaultValue={row[k]}
                    onChange={(e) => set({ ...row, [k]: Number(e.target.value) })}
                  />
                </label>
              ))}
            </div>
          </div>
        ))}
        {error && (
          <p className="co-alert" role="alert">
            {error}
          </p>
        )}
        <footer>
          {exists && (
            <button className="btn" type="button" onClick={() => submit(initial, true)}>
              Remove row
            </button>
          )}
          <button className="btn primary">Review usage</button>
        </footer>
      </form>
    </Modal>
  )
}
function PoolCost({ pool, d, review }: { pool: Pool; d: Ledger; review: Review }) {
  const [ref, reference] = useState(pool.bill?.reference || '')
  const [usd, set] = useState(pool.bill?.amount.toString() || '')
  const rest = d.bills.filter((b) => poolKey(b) !== pool.key)
  function submit() {
    const bill: Bill = {
      plan: pool.plan,
      account: pool.account,
      amount: Number(usd),
      reference: ref,
    }
    review(
      { ...d, bills: [...rest, bill] },
      'Use the entered supplier amount instead of the list estimate for this pool only. The reference stays local.',
    )
  }
  return (
    <details>
      <summary>Reconcile supplier cost</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <p>
          Use one comparable effective cost for this account, plan and period. Omit tax, deposits
          and charges outside these rows. Known meter shares allocate the amount. Without a valid
          pricing breakdown, allocation uses stored bytes.
        </p>
        <label>
          Applied supplier cost · USD
          <input
            type="number"
            required
            min="0"
            max={1e7}
            step=".01"
            value={usd}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <label>
          Reference alias
          <input
            maxLength={75}
            required
            placeholder="Example · December statement"
            value={ref}
            onChange={(e) => reference(e.target.value)}
          />
        </label>
        <footer>
          {pool.bill && (
            <button
              type="button"
              className="btn"
              onClick={() => review({ ...d, bills: rest }, 'Use active list rates again.')}
            >
              Use list estimate
            </button>
          )}
          <button className="btn primary">Review cost</button>
        </footer>
      </form>
    </details>
  )
}
