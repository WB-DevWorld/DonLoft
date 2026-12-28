import { useState, type ReactNode } from 'react'
import {
  ArrowRight,
  ArrowRightLeft,
  Check,
  CircleCheck,
  Cloud,
  CodeXml,
  Copy,
  FlaskConical,
  History,
  Play,
  RotateCcw,
  ShieldCheck,
  UsersRound,
} from 'lucide-react'
import {
  acceptSignal,
  exampleBody,
  entitlements,
  fixtures,
  initialPolicy,
  initialRoute,
  origins,
  roles,
  samples,
  simulateRoute,
  transition,
  type Client,
  type Policy,
  type RecordState,
  type Role,
  type Scenario,
  type Signal,
} from '../lib/console'
import { connected } from '../lib/remote'
import { label } from '../lib/model'
import { bytes, type Item, type Space } from '../lib/types'
import './console.css'

type Props = {
  space: Space
  page: 'Developers' | 'Team' | 'Operations'
  items: Item[]
  notify: (message: string) => void
  go: (route: string) => void
}
const captions = {
  Developers: connected
    ? 'Follow an app request from approval to withdrawal. The data is made up, and no app is told.'
    : 'Follow an app request from approval to withdrawal. No files leave your browser.',
  Team: 'Try out roles and sharing rules with sample members. Your actual permissions stay unchanged.',
  Operations: 'Test delivery failures and rollback on a sample photo. No providers are connected.',
}
function Badge({ ok = true, children }: { ok?: boolean; children: ReactNode }) {
  return (
    <span className={'lab-badge' + (ok ? '' : ' lab-muted')}>
      {ok ? <CircleCheck size={15} /> : null}
      {children}
    </span>
  )
}
function ResultList({ entries, empty }: { entries: string[]; empty: string }) {
  return (
    <section className="lab-card">
      <h2>
        <History size={18} />
        Change log
      </h2>
      {entries.length ? (
        <ol>
          {entries.map((line, i) => (
            <li key={entries.length - i}>{line}</li>
          ))}
        </ol>
      ) : (
        <p>{empty}</p>
      )}
    </section>
  )
}
export function ConsoleView(p: Props) {
  const [reset, setReset] = useState(0)
  return (
    <div className="dl-lab">
      {p.page === 'Operations' && (
        <div
          className="lab-card"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
            flexWrap: 'wrap',
            marginBottom: 18,
          }}
        >
          <div>
            <h2>
              <ShieldCheck size={18} />
              Operator tools
            </h2>
            <p>Trace storage margins and compare provider costs.</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => p.go('profit')}>
              Profitability <ArrowRight size={18} />
            </button>
            <button className="btn" onClick={() => p.go('providers')}>
              Providers
            </button>
            <button className="btn" onClick={() => p.go('costs')}>
              Storage costs <ArrowRight size={18} />
            </button>
          </div>
        </div>
      )}
      <header>
        <div>
          <span className="lab-kicker">
            <FlaskConical size={16} />
            {label(p.space)} · {connected ? 'Practice' : 'Local simulation'}
          </span>
          <p>{captions[p.page]}</p>
        </div>
        <button
          className="btn"
          onClick={() => {
            setReset((n) => n + 1)
            p.notify(connected ? 'Practice reset' : 'Simulation reset')
          }}
        >
          <RotateCcw />
          Reset
        </button>
      </header>
      <div key={p.space + p.page + reset}>
        {p.page === 'Developers' ? (
          <Developers {...p} />
        ) : p.page === 'Team' ? (
          <Team {...p} />
        ) : (
          <Operations />
        )}
      </div>
      <footer>
        <small>
          {connected ? 'This practice resets' : 'Simulations reset'} when you leave this view.
        </small>
        <div className="lab-actions">
          {(['Developers', 'Team', 'Operations'] as const)
            .filter((name) => name !== p.page)
            .map((name) => (
              <button key={name} className="textbtn" onClick={() => p.go(name.toLowerCase())}>
                {name} <ArrowRight size={15} />
              </button>
            ))}
        </div>
      </footer>
    </div>
  )
}
function Developers({ space, items, go, notify }: Props) {
  const [client, setClient] = useState<Client>('Matlao')
  const [picked, pick] = useState('')
  const files = fixtures(items, space, client)
  const file = files.find((f) => f.id === picked) ?? files[0]
  const sample = samples[client]
  return (
    <>
      <div className="lab-layout">
        <section className="lab-card">
          <h2>
            <CodeXml /> Request builder
          </h2>
          <label>
            Client application
            <select
              value={client}
              onChange={(e) => {
                setClient(e.target.value as Client)
                pick('')
              }}
            >
              {Object.keys(samples).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          {file ? (
            <label>
              {client === 'Records' ? 'Document' : 'Image'} in {label(space)}
              <select value={file.id} onChange={(e) => pick(e.target.value)}>
                {files.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} · v{f.versions.length}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div>
              <p>
                Add a {client === 'Records' ? 'PDF or text file' : 'photograph'} to this workspace
                to try a request.
              </p>
              <button className="textbtn" onClick={() => go('private')}>
                Open Private <ArrowRight size={16} />
              </button>
            </div>
          )}
          <dl>
            <div>
              <dt>Destination</dt>
              <dd>{sample.target}</dd>
            </div>
            <div>
              <dt>Action</dt>
              <dd>{sample.action}</dd>
            </div>
            <div>
              <dt>Resource</dt>
              <dd>{sample.resource}</dd>
            </div>
            {file && (
              <div>
                <dt>Source</dt>
                <dd>
                  {bytes(file.versions.at(-1)!.size)} · v{file.versions.length}
                </dd>
              </div>
            )}
          </dl>
          <p>
            Each example assumes app approval for this specific use. Changing the selection starts a
            fresh test.
          </p>
        </section>
        {file ? (
          <EventLab
            key={client + file.id + file.versions.at(-1)!.id}
            client={client}
            notify={notify}
          />
        ) : (
          <section className="lab-card">
            <h2>Waiting for a file</h2>
            <p>Only items you own are eligible.</p>
          </section>
        )}
      </div>
      <div className="lab-next">
        <button className="textbtn" onClick={() => go('apps')}>
          {connected ? 'Give a real file to an app' : 'Try the owner consent flow in Apps'}{' '}
          <ArrowRight size={16} />
        </button>
      </div>
    </>
  )
}
type Emission = Signal & { result: string; status: string; order: number }
function EventLab({ client, notify }: { client: Client; notify: Props['notify'] }) {
  const [state, setState] = useState<RecordState>({ revision: 0, status: 'Pending' })
  const [events, setEvents] = useState<Emission[]>([])
  const [filter, setFilter] = useState('All')
  const [inspected, inspect] = useState(0)
  const [response, showResponse] = useState(false)
  const last = events[0]
  const readyEvent: Signal = { revision: 1, type: 'ready' }
  function send(signal: Signal) {
    const { state: next, result } = acceptSignal(state, signal)
    const order = (last?.order ?? 0) + 1
    setState(next)
    setEvents((records) => [
      {
        revision: signal.revision,
        type: signal.type,
        status: next.status,
        result,
        order,
      },
      ...records.slice(0, 29),
    ])
    inspect(order)
    setFilter('All')
    showResponse(true)
  }
  const sample = samples[client]
  const [request] = useState(() => exampleBody(client))
  const current = events.find((event) => event.order === inspected)
  const code = JSON.stringify(
    response && current
      ? {
          use: sample.target,
          event: current.type,
          revision: current.revision,
          result: current.result,
          status: current.status,
        }
      : request,
    null,
    2,
  )
  const filtered = events.filter(
    (event) => filter === 'All' || (filter === 'Applied') === (event.result === 'Applied'),
  )
  return (
    <section className="lab-card">
      <div className="lab-between">
        <h2>{connected ? 'Try the order of events' : 'Handoff simulator'}</h2>
        <span aria-live="polite">
          <Badge ok={state.status === 'Ready'}>
            {state.status} · r{state.revision}
          </Badge>
        </span>
      </div>
      <p>
        {state.status === 'Pending'
          ? 'Send a ready event, withdraw access, then replay the earlier event.'
          : state.status === 'Withdrawn'
            ? 'New reads are blocked. A delayed ready event cannot reopen this use.'
            : 'The app can use the selected version. Retry the same event to test duplicate detection.'}
      </p>
      <div className="lab-actions">
        <button className="btn primary" onClick={() => send(readyEvent)}>
          <Play />
          {state.revision ? 'Replay ready r1' : 'Send ready r1'}
        </button>
        <button
          className="btn"
          disabled={state.status !== 'Ready'}
          onClick={() => send({ revision: 2, type: 'withdraw' })}
        >
          Withdraw r2
        </button>
      </div>
      <div className="lab-code">
        <div>
          <button aria-pressed={!response} onClick={() => showResponse(false)}>
            Example request
          </button>
          <button disabled={!current} aria-pressed={response} onClick={() => showResponse(true)}>
            Receipt
          </button>
          <button
            aria-label="Copy example JSON"
            title="Copy JSON"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code)
                notify('Copied example JSON')
              } catch {
                notify('Select the example text to copy it.')
              }
            }}
          >
            <Copy size={16} />
          </button>
        </div>
        {!response && (
          <div className="lab-route">
            POST /scopes/{'{scopeId}'}/items/{'{itemId}'}/handoffs
          </div>
        )}
        <pre>{code}</pre>
      </div>
      <small>
        Example grant for seven days with made-up IDs. Event revisions track this use independently
        of the file version.
      </small>
      <div className="lab-between">
        <h3>Event history</h3>
        <select
          aria-label={connected ? 'Filter practice events' : 'Filter simulated events'}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option>All</option>
          <option>Applied</option>
          <option>Ignored</option>
        </select>
      </div>
      <div className="lab-events" aria-live="polite">
        {filtered.length ? (
          filtered.map((e) => (
            <button
              key={e.order}
              aria-pressed={response && e.order === inspected}
              onClick={() => {
                inspect(e.order)
                showResponse(true)
              }}
            >
              <span>
                #{e.order} · {e.type} r{e.revision}
              </span>
              <Badge ok={e.result === 'Applied'}>{e.result}</Badge>
            </button>
          ))
        ) : (
          <p>{last ? 'No matching events.' : 'Receipts appear here. Select one to inspect it.'}</p>
        )}
      </div>
    </section>
  )
}

const conditions = { guests: 'Guest links', publish: 'Public pages', apps: 'App approvals' }
const sampleTeam = [
  { name: 'Emmanuel', role: 'Owner' },
  { name: 'Ama Mensah', role: 'Manager' },
  { name: 'Kofi Boateng', role: 'Contributor' },
  { name: 'Nana Agyemang', role: 'Viewer' },
] as const
function Team({ space, go, notify }: Props) {
  const [assigned, setAssigned] = useState<Role[]>(sampleTeam.map((m) => m.role))
  const [chosen, choose] = useState(1)
  const [policy, setPolicy] = useState(initialPolicy)
  const [draft, setDraft] = useState(initialPolicy)
  const [draftRole, setRole] = useState<Role>('Manager')
  const [log, setLog] = useState<string[]>([])
  const who = sampleTeam[chosen]
  const current = entitlements(assigned[chosen], policy)
  const pending = entitlements(draftRole, draft)
  const rules = Object.keys(conditions) as (keyof Policy)[]
  const edits = rules.filter((k) => draft[k] !== policy[k])
  const dirty = edits.length > 0 || draftRole !== assigned[chosen]
  function discard(i: number) {
    choose(i)
    setRole(assigned[i])
    setDraft(policy)
  }
  function apply() {
    const lines = edits.map(
      (k) => conditions[k] + (draft[k] ? ' enabled' : ' disabled') + ' for eligible members',
    )
    if (draftRole !== assigned[chosen])
      lines.unshift(who.name + ' · ' + assigned[chosen] + ' → ' + draftRole)
    setLog([...lines, ...log].slice(0, 12))
    setAssigned(assigned.map((r, i) => (i === chosen ? draftRole : r)))
    setPolicy(draft)
    notify('Team simulation updated')
  }
  return (
    <>
      <div className="lab-layout">
        <section className="lab-card">
          <h2>
            <UsersRound />
            Sample members
          </h2>
          <p>
            {space === 'personal'
              ? 'Preview a team setup without sharing Personal files.'
              : 'Try roles for a sample CETECH team.'}
          </p>
          <div className="lab-members">
            {sampleTeam.map(({ name }, i) => (
              <button
                key={name}
                disabled={dirty && i !== chosen}
                aria-pressed={i === chosen}
                onClick={() => {
                  if (i !== chosen) discard(i)
                }}
              >
                <span>
                  {name
                    .split(' ')
                    .map((n) => n[0])
                    .join('')}
                </span>
                <div>
                  {name}
                  <small>{assigned[i]}</small>
                </div>
                {i === chosen && <Check size={17} />}
              </button>
            ))}
          </div>
          {dirty && <small>Apply or discard changes before selecting another member.</small>}
          <h3>Team-wide rules</h3>
          <p>Rules limit what an eligible owner or manager can approve.</p>
          {rules.map((k) => (
            <label className="lab-toggle" key={k}>
              <input
                type="checkbox"
                checked={draft[k]}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.checked })}
              />
              {conditions[k]}
            </label>
          ))}
        </section>
        <section className="lab-card">
          <div className="lab-between">
            <h2>{who.name}</h2>
            <Badge ok={!dirty}>{dirty ? 'Unsaved changes' : 'Current role'}</Badge>
          </div>
          {chosen === 0 ? (
            <p>
              The owner keeps team administration rights. Ownership transfer is outside this
              simulation.
            </p>
          ) : (
            <label>
              Role for {who.name}
              <select value={draftRole} onChange={(e) => setRole(e.target.value as Role)}>
                {roles.slice(1).map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
          )}
          <h3>
            <ShieldCheck size={18} />
            Effective permissions
          </h3>
          <div aria-live="polite">
            {(Object.keys(pending) as (keyof typeof pending)[]).map((k) => (
              <div key={k} className="lab-rule">
                <span>{k}</span>
                <span>
                  {pending[k] !== current[k] && <small>{current[k] ? 'Allow' : 'Deny'} → </small>}
                  <Badge ok={pending[k]}>{pending[k] ? 'Allow' : 'Deny'}</Badge>
                </span>
              </div>
            ))}
          </div>
          <div className="lab-actions">
            <button className="btn primary" disabled={!dirty} onClick={apply}>
              Apply simulation
            </button>
            <button className="btn" disabled={!dirty} onClick={() => discard(chosen)}>
              Discard
            </button>
          </div>
          <small>Only assigned files are in scope. No invitations are sent.</small>
          <button className="textbtn" onClick={() => go('shared')}>
            Review file access in Shared <ArrowRight size={16} />
          </button>
        </section>
      </div>
      <ResultList entries={log} empty="Applied policy and role changes appear here." />
    </>
  )
}
const providers = {
  'Private store': 'B2 · original',
  'Delivery A': 'Current route · 720 px photo',
  'Delivery B': 'R2 pilot · 720 px photo',
}
const reads = {
  private: 'Owner opens original',
  public: 'Visitor opens public image',
  restricted: 'Visitor requests original',
}
function Operations() {
  const [s, set] = useState<Scenario>(initialRoute)
  const [log, setLog] = useState<string[]>([])
  function update(next: Scenario, line: string) {
    set(next)
    setLog(
      [line + ' · Public image · ' + simulateRoute(next, 'public').source, ...log].slice(0, 12),
    )
  }
  const canVerify = !s.replica && transition(s, 'verify') !== s
  const canChange = transition(s, 'switch') !== s
  const alt = s.route === 'Delivery A' ? 'Delivery B' : 'Delivery A'
  return (
    <>
      <div className="lab-layout">
        <section className="lab-card">
          <h2>
            <Cloud />
            Route health
          </h2>
          <p>
            Simulate provider outages. The sample original stays private across both delivery
            routes.
          </p>
          {origins.map((origin) => {
            const failed = s.down.includes(origin)
            return (
              <div className="lab-provider" key={origin}>
                <div>
                  <strong>{origin}</strong>
                  <small>{providers[origin]}</small>
                </div>
                <button
                  className="btn"
                  aria-label={(failed ? 'Restore ' : 'Disconnect ') + origin}
                  onClick={() =>
                    update(
                      {
                        ...s,
                        down: failed ? s.down.filter((o) => o !== origin) : [...s.down, origin],
                      },
                      origin + (failed ? ' restored' : ' disconnected'),
                    )
                  }
                >
                  {failed ? 'Restore' : 'Disconnect'}
                </button>
                <span className={failed ? 'lab-failure' : ''}>
                  <span />
                  {failed ? 'Offline' : 'Online'}
                  {s.route === origin ? ' · Preferred' : ''}
                </span>
              </div>
            )
          })}
        </section>
        <section className="lab-card">
          <div className="lab-between">
            <h2>Delivery rehearsal</h2>
            <Badge ok={!s.withdrawn}>{s.withdrawn ? 'Withdrawn' : 'Approved · v2'}</Badge>
          </div>
          <p>
            Copy the approved image to B and verify its checksum. Switch routes, disconnect B and
            inspect the fallback.
          </p>
          <div className="lab-actions">
            <button
              className="btn"
              disabled={!canVerify}
              onClick={() => update(transition(s, 'verify'), 'Sample checksum verified')}
            >
              {s.replica ? 'Copy verified' : 'Simulate verified copy'}
            </button>
            <button
              className="btn primary"
              disabled={!canChange}
              onClick={() => update(transition(s, 'switch'), 'Preferred route changed to ' + alt)}
            >
              <ArrowRightLeft />
              {s.route === 'Delivery A' ? 'Switch to B' : 'Roll back to A'}
            </button>
          </div>
          <small>
            {s.withdrawn
              ? 'Reset the simulation to start over.'
              : !s.replica
                ? 'Both delivery routes must be online to verify the copy.'
                : !canChange
                  ? 'Reconnect ' + alt + ' before changing the preferred route.'
                  : 'Only a verified, online copy can become the preferred route.'}
          </small>
          <h3>Request outcomes</h3>
          <div aria-live="polite">
            {(Object.keys(reads) as (keyof typeof reads)[]).map((kind) => {
              const result = simulateRoute(s, kind)
              return (
                <div key={kind} className="lab-outcome">
                  <div className="lab-between">
                    <strong>{reads[kind]}</strong>
                    <Badge ok={result.served}>{result.source}</Badge>
                  </div>
                  <small>{result.description}</small>
                </div>
              )
            })}
          </div>
          <button
            className="btn"
            disabled={s.withdrawn}
            onClick={() => update(transition(s, 'withdraw'), 'Publication withdrawn')}
          >
            Simulate withdrawal
          </button>
        </section>
      </div>
      <ResultList
        entries={log}
        empty="Connection changes, routing decisions and withdrawals appear here."
      />
    </>
  )
}
