'use client'
// DonLoft's own operations on the real server (docs/31-usage-and-plans.md): health, workspaces and
// plan limits, running costs and what is known of profit. The server refuses all of it to anyone
// who is not an operator; hiding it here is only tidiness.
import { useCallback, useState, type FormEvent, type ReactNode } from 'react'
import { CircleCheck, Plus, TriangleAlert } from 'lucide-react'
import type {
  Bill,
  Operations,
  OperatorUsage,
  PlanList,
  PlanRecord,
  WeeklyTotals,
} from '../lib/api'
import { estimate } from '../lib/costs'
import {
  ago,
  attention,
  billTotals,
  costShare,
  countedFrom,
  currencies,
  dayName,
  inGB,
  jobWords,
  kindWords,
  measuredWork,
  money,
  monthName,
  monthsSince,
  parseAmount,
  parseGB,
  queueWords,
  sentBytes,
  stageWords,
  type Currency,
} from '../lib/operator'
import { plans as tariffs } from '../lib/prices'
import type { RemoteSession } from '../lib/remote'
import { bytes, type Space } from '../lib/types'
import Costs from './Costs'
import DamagedCopies from './DamagedCopies'
import { Reports, Records, Support } from './Staff'
import StorageRules from './StorageRules'
import { useServer, Waiting } from './useServer'
import { Modal } from './Visual'
import './operator.css'

type Props = {
  session: RemoteSession | null
  view: string
  space: Space
  go: (to: string) => void
  notify: (message: string) => void
}
type Api = RemoteSession['api']
type PageProps = { api: Api; go: Props['go']; notify: Props['notify'] }

const tabs = [
  ['operations', 'Health'],
  ['reports', 'Reports and blocks'],
  ['support', 'Support'],
  ['records', 'Audit records'],
  ['limits', 'Workspaces and plans'],
  ['weeks', 'Weekly use'],
  ['placement', 'Where files go'],
  ['costs', 'Costs'],
  ['profit', 'Profit'],
  ['calculator', 'Price calculator'],
] as const

export default function Operator({ session, view, space, go, notify }: Props) {
  if (!session)
    return <p className="hint">This page needs a connection to DonLoft. Try again when online.</p>
  if (!session.operator)
    return (
      <section className="op-card op-closed">
        <h2>For the people who run DonLoft</h2>
        <p>
          These pages hold the company’s own figures, abuse reports and customer support. Your
          account is not on the list of operators.
        </p>
        {session.accountId && (
          <p>
            To be added, send this AccessLobby ID to whoever manages the DonLoft server:{' '}
            <code>{session.accountId}</code>
          </p>
        )}
        <button className="btn" onClick={() => go('billing')}>
          See your own usage and plan
        </button>
      </section>
    )
  const { api } = session
  const planning = view === 'calculator' || view === 'rates' || view === 'providers'
  const shared = { api, go, notify }
  return (
    <div className="op">
      <nav className="op-tabs" aria-label="Operations">
        {tabs.map(([to, name]) => (
          <button
            key={to}
            aria-current={view === to || (planning && to === 'calculator') ? 'page' : undefined}
            onClick={() => go(to)}
          >
            {name}
          </button>
        ))}
      </nav>
      {planning ? (
        <Planning {...shared} view={view} space={space} />
      ) : view === 'reports' ? (
        <Reports {...shared} />
      ) : view === 'support' ? (
        <Support {...shared} />
      ) : view === 'records' ? (
        <Records {...shared} />
      ) : view === 'limits' ? (
        <Workspaces {...shared} />
      ) : view === 'weeks' ? (
        <WeeklyUse {...shared} />
      ) : view === 'placement' ? (
        <StorageRules {...shared} />
      ) : view === 'costs' ? (
        <RunningCosts {...shared} />
      ) : view === 'profit' ? (
        <ProfitPage {...shared} />
      ) : (
        <Health {...shared} />
      )}
    </div>
  )
}

const Figure = ({ name, children, note }: { name: string; children: ReactNode; note?: string }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
    {note && <dd className="op-aside">{note}</dd>}
  </div>
)

function Health({ api, go, notify }: PageProps) {
  const read = useCallback(() => api.operations(), [api])
  const { data: o, error, reload } = useServer<Operations>(read)
  if (!o) return <Waiting {...{ error, reload }} />
  const problems = attention(o)
  return (
    <>
      <section className={'op-card op-state' + (problems.length ? ' op-warn' : '')}>
        <div className="op-heading">
          <h2>
            {problems.length ? (
              <TriangleAlert aria-hidden="true" />
            ) : (
              <CircleCheck aria-hidden="true" />
            )}
            {problems.length ? 'Needs attention' : 'Everything is working'}
          </h2>
          <button className="btn" onClick={reload}>
            Check again
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {problems.length > 0 && (
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        {o.openReports > 0 && (
          <button className="textbtn" onClick={() => go('reports')}>
            Open the reports
          </button>
        )}
        <small>Checked {new Date(o.asOf).toLocaleTimeString()}</small>
      </section>
      <dl className="op-figures">
        <Figure name="People">{o.people.toLocaleString()}</Figure>
        <Figure name="Workspaces">{o.workspaces.toLocaleString()}</Figure>
        <Figure name="Stored" note={bytes(o.storage.allowedBytes) + ' promised in limits'}>
          {bytes(o.storage.usedBytes)}
        </Figure>
        <Figure name="Uploads begun" note="In the last 7 days">
          {o.uploads.reduce((n, u) => n + u.count, 0).toLocaleString()}
        </Figure>
      </dl>
      <section className="op-card">
        <h2>Where files are kept</h2>
        <div className="op-scroll" tabIndex={0} role="region" aria-label="Where files are kept">
          <table className="op-table">
            <thead>
              <tr>
                <th scope="col">Storage</th>
                <th scope="col">Files</th>
                <th scope="col">Size</th>
                <th scope="col">Previews</th>
                <th scope="col">Free</th>
              </tr>
            </thead>
            <tbody>
              {o.accounts.map((a) => (
                <tr key={a.id}>
                  <th scope="row">
                    {a.adapter === 'disk' ? 'This server’s disk' : a.id}
                    <small>
                      {a.use === 'new'
                        ? 'New files go here'
                        : a.use === 'rules'
                          ? 'Files a rule sends here'
                          : a.use === 'reading'
                            ? 'Older files are read from here'
                            : 'Not set up now'}
                    </small>
                  </th>
                  <td>{a.files.toLocaleString()}</td>
                  <td>{bytes(a.fileBytes)}</td>
                  <td>{bytes(a.previewBytes)}</td>
                  <td>
                    {a.freeBytes === undefined
                      ? 'No fixed size'
                      : bytes(a.freeBytes) + ' of ' + bytes(a.totalBytes!)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="op-note">
          Copies of a file share its bytes, so this can be less than the total people are counted
          for. A server’s disk may be shared with other apps.
        </p>
        {o.accounts.map((a) => (
          <p className="op-note" key={a.id}>
            {a.adapter === 'disk' ? 'This server’s disk' : a.id}:{' '}
            {a.health &&
              (a.health.failures
                ? 'failed its last check' + (a.health.error ? ' (' + a.health.error + ')' : '')
                : 'worked at ' +
                  new Date(a.health.at).toLocaleTimeString() +
                  ' in ' +
                  a.health.milliseconds.toLocaleString() +
                  ' ms') + '; '}
            {a.check
              ? a.check.leftovers
                ? a.check.leftovers.toLocaleString() +
                  ' stored without a record, ' +
                  bytes(a.check.leftoverBytes) +
                  '. Nothing deletes these. Checked ' +
                  new Date(a.check.at).toLocaleString() +
                  '.'
                : 'everything stored has a record. Checked ' +
                  new Date(a.check.at).toLocaleString() +
                  '.'
              : 'not compared with the records yet. This happens once a day.'}{' '}
            {a.reread
              ? a.reread.copies.toLocaleString() +
                (a.reread.copies === 1 ? ' copy' : ' copies') +
                ' read again in the last 90 days.'
              : 'No files read again yet.'}
          </p>
        ))}
      </section>
      <DamagedCopies
        {...{ api, notify }}
        label={(id) =>
          o.accounts.find((a) => a.id === id)?.adapter === 'disk' ? 'this server’s disk' : id
        }
      />
      <div className="op-columns">
        <section className="op-card">
          <h2>Uploads, last 7 days</h2>
          {!o.uploads.length && <p>None.</p>}
          <dl className="op-list">
            {o.uploads.map((u) => (
              <div key={u.stage}>
                <dt>{stageWords[u.stage] ?? u.stage}</dt>
                <dd>{u.count.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="op-card">
          <h2>Background work</h2>
          <dl className="op-list">
            {o.queues.map((q) => (
              <div key={q.name}>
                <dt>{queueWords(q.name)}</dt>
                <dd>
                  {q.waiting ? q.waiting.toLocaleString() + ' waiting' : 'Nothing waiting'}
                  {q.failed ? ', ' + q.failed.toLocaleString() + ' failed' : ''}
                </dd>
              </div>
            ))}
          </dl>
          <details className="op-more">
            <summary>Timed jobs ({o.jobs.length})</summary>
            <dl className="op-list">
              {o.jobs.map((j) => (
                <div key={j.name}>
                  <dt>{jobWords(j.name)}</dt>
                  <dd>
                    {j.failures
                      ? 'Failing' + (j.lastError ? ': ' + j.lastError : '')
                      : j.finishedSecondsAgo === undefined
                        ? 'Not run yet'
                        : ago(j.finishedSecondsAgo)}
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        </section>
      </div>
    </>
  )
}

const shortDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

function WeeklyUse({ api }: PageProps) {
  const read = useCallback(() => api.weeklyTotals(), [api])
  const { data, error, reload } = useServer<WeeklyTotals>(read)
  if (!data) return <Waiting {...{ error, reload }} />
  return (
    <section className="op-card">
      <h2>What people do each week</h2>
      <div className="op-scroll" tabIndex={0} role="region" aria-label="What people do each week">
        <table className="op-table">
          <thead>
            <tr>
              <th scope="col">Week from</th>
              <th scope="col">Sent for the first time</th>
              <th scope="col">Sent again</th>
              <th scope="col">Opened</th>
              <th scope="col">Answered</th>
              <th scope="col">Paying and stayed</th>
            </tr>
          </thead>
          <tbody>
            {data.weeks.map((w) => (
              <tr key={w.from}>
                <th scope="row">
                  <span className="op-day">{shortDay(w.from)}</span>
                  {!w.complete && <small>so far</small>}
                </th>
                <td>{w.firstSends.toLocaleString()}</td>
                <td>
                  {w.sentAgain.toLocaleString()}
                  {!w.sentAgainFinal && w.firstSends > 0 && <small>so far</small>}
                </td>
                <td>{w.opened === null ? 'Not counted' : w.opened.toLocaleString()}</td>
                <td>{w.answered.toLocaleString()}</td>
                <td>Not known</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="op-note">
        Sent for the first time: people who shared or published something for the first time. Sent
        again: how many of those did so on a later day, within 14 days. Opened: links, invitations
        and public pages opened for the first time, by anyone, the sender included. Opened links are
        counted from {dayName(data.openedSince)}. Answered: files and links that a visitor commented
        on, approved or wants changed, and file requests that received files.
      </p>
      <p className="op-note">
        Only totals: DonLoft shows no names of people or files here. When someone closes their
        account, their part of these numbers goes too. Paying customers are not known until DonLoft
        receives payment records.
      </p>
    </section>
  )
}

export const ownerOf = (w: OperatorUsage['workspaces'][number]) =>
  w.kind === 'personal' ? (w.owner ?? 'Unnamed person') : w.label
const kindOf = (w: { kind: string; owner: string | null }) =>
  w.kind === 'personal'
    ? 'Personal'
    : w.kind === 'application'
      ? 'App' + (w.owner ? ' of ' + w.owner : '')
      : 'Team'

function Workspaces({ api, notify }: PageProps) {
  const read = useCallback(async () => {
    const [usage, plans] = await Promise.all([api.allUsage(), api.plans()])
    return { usage, plans }
  }, [api])
  const { data, error, reload } = useServer<{ usage: OperatorUsage; plans: PlanList }>(read)
  const [term, find] = useState('')
  const [editing, edit] = useState<PlanRecord | 'new'>()
  const [limiting, limit] = useState(false)
  const [busy, setBusy] = useState('')
  if (!data) return <Waiting {...{ error, reload }} />
  const { usage, plans } = data
  const standard = 'Standard (' + bytes(plans.standard.storageBytes) + ')'
  const rows = usage.workspaces.filter((w) =>
    (ownerOf(w) + ' ' + w.label).toLowerCase().includes(term.trim().toLowerCase()),
  )
  async function assign(scopeId: string, planId: string) {
    setBusy(scopeId)
    try {
      await api.assignPlan(scopeId, planId || null)
      await reload()
      notify('Plan changed')
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  return (
    <>
      <section className="op-card">
        <div className="op-heading">
          <h2>Plans</h2>
          <button className="btn" onClick={() => edit('new')}>
            <Plus /> Add plan
          </button>
        </div>
        <p>
          A plan sets how much a workspace may store and its largest file. Uploads past a limit are
          refused; files already stored stay readable. Prices are not kept here, because Shop and
          MoneyMove take payments.
        </p>
        <dl className="op-list">
          <div>
            <dt>
              Standard
              <small>For every workspace without a plan. Set on the server.</small>
            </dt>
            <dd>
              {bytes(plans.standard.storageBytes)}, files up to{' '}
              {bytes(plans.standard.maxUploadBytes)}, {inTrash(plans.standard.trashDays)}
            </dd>
          </div>
          {plans.items.map((p) => (
            <div key={p.id}>
              <dt>
                {p.name}
                <small>
                  {p.workspaces.toLocaleString()} {p.workspaces === 1 ? 'workspace' : 'workspaces'}
                </small>
              </dt>
              <dd>
                {bytes(p.storageBytes)}, files up to{' '}
                {bytes(Math.min(p.maxUploadBytes ?? Infinity, plans.standard.maxUploadBytes))},{' '}
                {inTrash(p.trashDays ?? plans.standard.trashDays)}{' '}
                <button className="textbtn" aria-label={'Change ' + p.name} onClick={() => edit(p)}>
                  Change
                </button>
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="op-card">
        <h2>Links and public pages</h2>
        <p>
          Everyone can download through these without signing in, so each workspace has a daily
          limit that keeps costs in hand. At the limit its links and pages pause until midnight UTC.
          Signed-in members are not affected.
        </p>
        <dl className="op-list">
          <div>
            <dt>
              Daily limit
              <small>The same for every workspace.</small>
            </dt>
            <dd>
              {plans.publicDailyBytes ? bytes(plans.publicDailyBytes) + ' a day' : 'No limit'}{' '}
              <button
                className="textbtn"
                aria-label="Change the daily limit"
                onClick={() => limit(true)}
              >
                Change
              </button>
            </dd>
          </div>
        </dl>
      </section>
      <section className="op-card">
        <div className="op-heading">
          <h2>Workspaces</h2>
          <input
            type="search"
            aria-label="Find a workspace"
            placeholder="Find by name"
            value={term}
            onChange={(e) => find(e.target.value)}
          />
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="op-scroll" tabIndex={0} role="region" aria-label="Workspaces">
          <table className="op-table">
            <thead>
              <tr>
                <th scope="col">Workspace</th>
                <th scope="col">Stored now</th>
                <th scope="col">Downloaded this month</th>
                <th scope="col">Plan</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.scopeId}>
                  <th scope="row">
                    {ownerOf(w)}
                    <small>{kindOf(w)}</small>
                  </th>
                  <td className={w.usedBytes >= w.limitBytes * 0.9 ? 'op-high' : undefined}>
                    {bytes(w.usedBytes)} of {bytes(w.limitBytes)}
                  </td>
                  <td>{bytes(w.sentBytes)}</td>
                  <td>
                    <select
                      aria-label={'Plan for ' + ownerOf(w)}
                      value={w.planId ?? ''}
                      disabled={busy === w.scopeId}
                      onChange={(e) => assign(w.scopeId, e.target.value)}
                    >
                      <option value="">{w.kind === 'organization' ? 'Standard' : standard}</option>
                      {plans.items.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({bytes(p.storageBytes)})
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <p>No workspace matches.</p>}
        <p className="op-note">
          {usage.workspaceCount > usage.workspaces.length &&
            `The ${usage.workspaces.length} largest of ${usage.workspaceCount.toLocaleString()} are listed. `}
          {countedFrom(usage.month, usage.transfersSince)} File names are never shown here.
        </p>
      </section>
      {editing && (
        <PlanEditor
          api={api}
          plan={editing === 'new' ? undefined : editing}
          server={plans.standard}
          close={() => edit(undefined)}
          saved={async (message) => {
            edit(undefined)
            notify(message)
            await reload()
          }}
        />
      )}
      {limiting && (
        <PublicLimitEditor
          api={api}
          now={plans.publicDailyBytes}
          close={() => limit(false)}
          saved={async () => {
            limit(false)
            notify('Daily limit saved')
            await reload()
          }}
        />
      )}
    </>
  )
}

function PublicLimitEditor({
  api,
  now,
  close,
  saved,
}: {
  api: Api
  now: number
  close: () => void
  saved: () => Promise<void>
}) {
  const [amount, setAmount] = useState(now ? inGB(now) : '')
  const [none, setNone] = useState(!now)
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    const dailyBytes = none ? 0 : parseGB(amount)
    if (dailyBytes === undefined || (!none && !dailyBytes))
      return fail('Give the limit in GB, such as 50, or choose No limit.')
    setBusy(true)
    fail('')
    try {
      await api.savePublicLimit(dailyBytes)
      await saved()
    } catch (e) {
      fail((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title="Change the daily limit" close={close}>
      <form className="op-form" onSubmit={submit}>
        <label>
          GB a day for each workspace
          <input
            autoFocus
            inputMode="decimal"
            disabled={none}
            value={none ? '' : amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label className="op-check">
          <input type="checkbox" checked={none} onChange={(e) => setNone(e.target.checked)} />
          No limit
        </label>
        <p>
          {none
            ? 'Without a limit, one popular or attacked link can cost any amount.'
            : 'It applies at once. What was already sent today counts.'}
        </p>
        {error && (
          <p role="alert" className="op-problem">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            Save limit
          </button>
        </footer>
      </form>
    </Modal>
  )
}

const inTrash = (days: number | null) =>
  days === null
    ? 'Trash is never emptied'
    : days.toLocaleString() + (days === 1 ? ' day' : ' days') + ' in Trash'

function PlanEditor({
  api,
  plan,
  server,
  close,
  saved,
}: {
  api: Api
  plan?: PlanRecord
  server: PlanList['standard']
  close: () => void
  saved: (message: string) => Promise<void>
}) {
  // One ID for this dialog, so pressing Save again after a lost answer makes one plan.
  const [id] = useState(() => plan?.id ?? crypto.randomUUID())
  const [name, setName] = useState(plan?.name ?? '')
  const [storage, setStorage] = useState(plan ? inGB(plan.storageBytes) : '')
  const [largest, setLargest] = useState(plan?.maxUploadBytes ? inGB(plan.maxUploadBytes) : '')
  const [hideInvitation, hide] = useState(plan?.hideInvitation ?? false)
  const [kept, setKept] = useState(plan?.trashDays ? String(plan.trashDays) : '')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(work: () => Promise<unknown>, message: string) {
    setBusy(true)
    fail('')
    try {
      await work()
      await saved(message)
    } catch (e) {
      fail((e as Error).message)
      setBusy(false)
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    const storageBytes = parseGB(storage)
    const maxUploadBytes = largest.trim() ? parseGB(largest) : null
    if (storageBytes === undefined) return fail('Give the storage in GB, such as 10 or 2.5.')
    if (maxUploadBytes === undefined || maxUploadBytes === 0)
      return fail('Give the largest file in GB, such as 2.5, or leave it empty.')
    const trashDays = kept.trim() ? Number(kept) : null
    if (trashDays !== null && !(Number.isInteger(trashDays) && trashDays >= 1 && trashDays <= 3650))
      return fail('Give the days in Trash as a whole number from 1 to 3650, or leave it empty.')
    void run(
      () =>
        api.savePlan(id, {
          name: name.trim(),
          storageBytes,
          maxUploadBytes,
          trashDays,
          hideInvitation,
        }),
      'Plan saved',
    )
  }
  const lowered = plan && (parseGB(storage) ?? plan.storageBytes) < plan.storageBytes
  return (
    <Modal title={plan ? 'Change plan' : 'Add plan'} close={close}>
      <form className="op-form" onSubmit={submit}>
        <label>
          Name
          <input
            required
            autoFocus
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Storage (GB)
          <input
            required
            inputMode="decimal"
            value={storage}
            onChange={(e) => setStorage(e.target.value)}
          />
        </label>
        <label>
          Largest file (GB)
          <input inputMode="decimal" value={largest} onChange={(e) => setLargest(e.target.value)} />
          <small>Empty means the server’s limit, {bytes(server.maxUploadBytes)}.</small>
        </label>
        <label>
          Days in Trash
          <input inputMode="numeric" value={kept} onChange={(e) => setKept(e.target.value)} />
          <small>
            Empty means the server’s number: {inTrash(server.trashDays)}. Items already in Trash
            never get less time than they were promised.
          </small>
        </label>
        <label className="confirm">
          <input
            type="checkbox"
            checked={hideInvitation}
            onChange={(e) => hide(e.target.checked)}
          />
          <span>Leave “Send your own files like this” off the links they send</span>
        </label>
        {plan && plan.workspaces > 0 && (
          <p>
            {plan.workspaces.toLocaleString()}{' '}
            {plan.workspaces === 1 ? 'workspace has' : 'workspaces have'} this plan and will change
            at once.
            {lowered && ' Any that hold more keep their files but cannot add new ones.'}
          </p>
        )}
        {error && (
          <p role="alert" className="op-problem">
            {error}
          </p>
        )}
        <footer>
          {plan && plan.workspaces === 0 && (
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={() => run(() => api.deletePlan(plan.id), 'Plan deleted')}
            >
              Delete plan
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            Save plan
          </button>
        </footer>
      </form>
    </Modal>
  )
}

/** One month's measured usage and recorded bills, shared by Costs and Profit. */
function useMonth(api: Api) {
  const [month, choose] = useState(() => new Date().toISOString().slice(0, 7))
  const read = useCallback(async () => {
    const [usage, bills] = await Promise.all([api.allUsage(month), api.bills(month)])
    return { usage, bills }
  }, [api, month])
  const server = useServer<{ usage: OperatorUsage; bills: Bill[] }>(read)
  const picker = (first: string) => (
    <label className="op-month">
      Month
      <select value={month} onChange={(e) => choose(e.target.value)}>
        {[...new Set([...monthsSince(first), month])].map((m) => (
          <option key={m} value={m}>
            {monthName(m)}
          </option>
        ))}
      </select>
    </label>
  )
  return { ...server, picker }
}
const Totals = ({ bills }: { bills: Bill[] }) => {
  const totals = billTotals(bills)
  return totals.length ? (
    <>{totals.map((t) => money(t.minor, t.currency)).join(' + ')}</>
  ) : (
    <>None recorded</>
  )
}

function RunningCosts({ api, go, notify }: PageProps) {
  const { data, error, reload, picker } = useMonth(api)
  const [editing, edit] = useState<Bill | 'new'>()
  if (!data) return <Waiting {...{ error, reload }} />
  const { usage, bills } = data
  const sent = sentBytes(usage.totals.transfers)
  return (
    <>
      <div className="op-heading">
        <p>
          What DonLoft used, measured by the server, and the bills recorded for it. Bills are typed
          in from invoices.
        </p>
        {picker(usage.firstMonth)}
      </div>
      {error && <p role="alert">{error}</p>}
      <dl className="op-figures">
        <Figure name="Bills">
          <Totals bills={bills} />
        </Figure>
        <Figure name="Stored on average">{bytes(usage.totals.averageBytes)}</Figure>
        <Figure name="Added">{bytes(usage.totals.addedBytes)}</Figure>
        <Figure name="Sent out">{bytes(sent)}</Figure>
      </dl>
      <section className="op-card">
        <div className="op-heading">
          <h2>Bills for {monthName(usage.month)}</h2>
          <button className="btn primary" onClick={() => edit('new')}>
            <Plus /> Add bill
          </button>
        </div>
        {!bills.length && <p>No bill is recorded for this month, so its cost is not known yet.</p>}
        <dl className="op-list">
          {bills.map((b) => (
            <div key={b.id}>
              <dt>
                {b.supplier}
                {b.note && <small>{b.note}</small>}
              </dt>
              <dd>
                {money(b.amountMinor, b.currency)}{' '}
                <button
                  className="textbtn"
                  aria-label={'Change ' + b.supplier}
                  onClick={() => edit(b)}
                >
                  Change
                </button>
              </dd>
            </div>
          ))}
        </dl>
        {billTotals(bills).length > 1 && (
          <p className="op-note">Different currencies are kept apart, not converted.</p>
        )}
      </section>
      <section className="op-card">
        <h2>What was sent out</h2>
        {!usage.totals.transfers.length && <p>Nothing counted in this month.</p>}
        <dl className="op-list">
          {usage.totals.transfers.map((t) => (
            <div key={t.kind}>
              <dt>{kindWords[t.kind]}</dt>
              <dd>
                {bytes(t.bytes)} in {t.requests.toLocaleString()}{' '}
                {t.requests === 1 ? 'request' : 'requests'}
              </dd>
            </div>
          ))}
        </dl>
        <p className="op-note">{countedFrom(usage.month, usage.transfersSince)}</p>
        <button className="textbtn" onClick={() => go('calculator')}>
          Compare what storage providers would charge for this
        </button>
      </section>
      {editing && (
        <BillEditor
          api={api}
          bill={editing === 'new' ? undefined : editing}
          month={usage.month}
          close={() => edit(undefined)}
          saved={async (message) => {
            edit(undefined)
            notify(message)
            await reload()
          }}
        />
      )}
    </>
  )
}

function BillEditor({
  api,
  bill,
  month,
  close,
  saved,
}: {
  api: Api
  bill?: Bill
  month: string
  close: () => void
  saved: (message: string) => Promise<void>
}) {
  const [id] = useState(() => bill?.id ?? crypto.randomUUID())
  const [supplier, setSupplier] = useState(bill?.supplier ?? '')
  const [note, setNote] = useState(bill?.note ?? '')
  const [amount, setAmount] = useState(bill ? (bill.amountMinor / 100).toFixed(2) : '')
  const [currency, setCurrency] = useState<Currency>(bill?.currency ?? 'EUR')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(work: () => Promise<unknown>, message: string) {
    setBusy(true)
    fail('')
    try {
      await work()
      await saved(message)
    } catch (e) {
      fail((e as Error).message)
      setBusy(false)
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    const amountMinor = parseAmount(amount)
    if (!amountMinor) return fail('Give the amount as a number, such as 15.49.')
    const body = { id, month, supplier: supplier.trim(), note: note.trim(), currency, amountMinor }
    void run(() => api.saveBill(body), 'Bill saved')
  }
  return (
    <Modal title={(bill ? 'Change bill' : 'Add bill') + ' for ' + monthName(month)} close={close}>
      <form className="op-form" onSubmit={submit}>
        <label>
          Supplier
          <input
            required
            autoFocus
            maxLength={80}
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
          />
        </label>
        <div className="op-pair">
          <label>
            Amount
            <input
              required
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            Currency
            <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
              {currencies.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Note (optional)
          <input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          <small>
            Such as the invoice number. For a server shared with other apps, enter DonLoft’s part.
          </small>
        </label>
        {error && (
          <p role="alert" className="op-problem">
            {error}
          </p>
        )}
        <footer>
          {bill && (
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={() => run(() => api.removeBill(bill.id), 'Bill removed')}
            >
              Remove bill
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            Save bill
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function ProfitPage({ api, go }: PageProps) {
  const { data, error, reload, picker } = useMonth(api)
  if (!data) return <Waiting {...{ error, reload }} />
  const { usage, bills } = data
  const totals = billTotals(bills)
  const rows = usage.workspaces.filter((w) => w.averageBytes > 0)
  return (
    <>
      <div className="op-heading">
        <p>
          DonLoft takes no payments. Shop and MoneyMove will, and neither sends DonLoft its income
          yet, so profit cannot be worked out.
        </p>
        {picker(usage.firstMonth)}
      </div>
      {error && <p role="alert">{error}</p>}
      <dl className="op-figures">
        <Figure name="Income" note="Not connected to Shop yet">
          Not known
        </Figure>
        <Figure name="Bills">
          <Totals bills={bills} />
        </Figure>
        <Figure name="Profit" note="Needs income first">
          Not known
        </Figure>
      </dl>
      <section className="op-card">
        <h2>What each workspace costs</h2>
        {!totals.length ? (
          <>
            <p>Record this month’s bills to see what each workspace costs.</p>
            <button className="btn" onClick={() => go('costs')}>
              Go to Costs
            </button>
          </>
        ) : !rows.length ? (
          <p>Nothing was stored in this month, so the bills cannot be divided.</p>
        ) : (
          <>
            <p>
              The bills divided by how much each workspace stored on average. A workspace has to
              bring in at least this much to cover its part.
            </p>
            <div
              className="op-scroll"
              tabIndex={0}
              role="region"
              aria-label="What each workspace costs"
            >
              <table className="op-table">
                <thead>
                  <tr>
                    <th scope="col">Workspace</th>
                    <th scope="col">Stored on average</th>
                    <th scope="col">Share</th>
                    <th scope="col">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((w) => {
                    const share = costShare(w, usage.totals.averageBytes)
                    return (
                      <tr key={w.scopeId}>
                        <th scope="row">{ownerOf(w)}</th>
                        <td>{bytes(w.averageBytes)}</td>
                        <td>{(share * 100).toFixed(1)}%</td>
                        <td>
                          {totals
                            .map((t) => money(Math.round(t.minor * share), t.currency))
                            .join(' + ')}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="op-note">
              {!usage.complete && 'The month is still running, so shares will move. '}
              Amounts are rounded to the cent.
            </p>
          </>
        )}
      </section>
    </>
  )
}

/** The calculator and public price list, started from this month's measured usage. */
function Planning({ api, go, notify, view, space }: PageProps & { view: string; space: Space }) {
  const read = useCallback(async () => {
    const [usage, o] = await Promise.all([api.allUsage(), api.operations()])
    return measuredWork(
      usage,
      o.accounts.reduce((n, a) => n + a.previewBytes, 0),
    )
  }, [api])
  const { data: work, error, reload } = useServer(read)
  if (!work) return <Waiting {...{ error, reload }} />
  const b2 = estimate(
    tariffs.find((t) => t.id === 'b2')!,
    work,
  ).total
  return (
    <>
      <p className="op-note">
        Estimates from public price lists, not bills. The calculator starts with this month’s
        measured usage scaled to 30 days
        {b2 !== null && `, which Backblaze B2 would charge about $${b2.toFixed(2)} for`}. The other
        workloads are examples.
      </p>
      <Costs
        space={space}
        notify={notify}
        measured={work}
        view={view === 'calculator' ? 'costs' : (view as 'rates' | 'providers')}
        go={(to) => go(to === 'costs' ? 'calculator' : to)}
      />
    </>
  )
}
