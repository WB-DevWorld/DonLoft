'use client'
// Abuse reports, blocks, support and audit records for the people who run DonLoft
// (docs/32-moderation.md). The server leaves out names and contents of private files, and records
// every report opened, lookup and decision.
import { useCallback, useState, type FormEvent, type ReactNode } from 'react'
import { Ban, Search } from 'lucide-react'
import type {
  AuditRecord,
  Lookup,
  Report,
  ReportReason,
  SupportFile,
  SupportWorkspace,
  Takedown,
} from '../lib/api'
import {
  auditGroups,
  auditReason,
  auditWords,
  ownerMessage,
  reasonChoices,
  reasonWords,
  targetWords,
  uploadAdvice,
  viaWords,
} from '../lib/moderation'
import { stageWords } from '../lib/operator'
import type { RemoteSession } from '../lib/remote'
import { bytes } from '../lib/types'
import { useServer, Waiting } from './useServer'
import { Modal } from './Visual'

type Api = RemoteSession['api']
type PageProps = { api: Api; go: (to: string) => void; notify: (message: string) => void }
type Target = Pick<Takedown, 'kind' | 'workspaceId' | 'targetId'>

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const workspaceName = (w: SupportWorkspace) =>
  w.kind === 'personal' ? (w.owner?.name || 'Unnamed person') + ', personal' : w.label

const Facts = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="op-list">
    {rows
      .filter(([, value]) => value !== undefined && value !== '')
      .map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
  </dl>
)
const stateWords = {
  active: 'Open',
  suspended: 'Suspended',
  closing: 'Closing: its owner asked to close their account',
  closed: 'Closed',
}
const workspaceFacts = (w: SupportWorkspace): [string, ReactNode][] => [
  ['Workspace', workspaceName(w)],
  ['Workspace ID', <code key="id">{w.id}</code>],
  ['State', stateWords[w.state]],
  ['Stored', bytes(w.usedBytes) + ' of ' + bytes(w.limitBytes)],
  ['Since', when(w.createdAt)],
]
function fileFacts(f: SupportFile): [string, ReactNode][] {
  const open = f.openTo
  return [
    ['Kind', f.kind === 'folder' ? 'Folder' : f.mediaType || 'File, no version yet'],
    ['Size', f.bytes === undefined ? undefined : bytes(f.bytes)],
    [
      'State',
      f.state === 'trashed'
        ? 'In Trash since ' + when(f.trashedAt!)
        : f.state === 'purged'
          ? 'Deleted for good'
          : f.kind === 'file' && !f.readable
            ? 'Its current version cannot be read from storage'
            : 'In place',
    ],
    ['Versions', f.versions],
    [
      'Shared with',
      open &&
        [
          count(open.people, 'person', 'people'),
          count(open.links, 'link', 'links'),
          count(open.apps, 'app', 'apps'),
        ].join(', '),
    ],
    ['Added', when(f.createdAt)],
    ['Last changed', when(f.updatedAt)],
  ]
}

/** Block something. The owner reads the message; the note stays with staff. */
function BlockDialog({
  api,
  target,
  reason: suggested = 'other',
  reportId,
  close,
  saved,
}: {
  api: Api
  target: Target
  reason?: ReportReason
  reportId?: string
  close: () => void
  saved: () => Promise<void>
}) {
  const { kind } = target
  const [reason, choose] = useState<ReportReason>(suggested)
  const [message, write] = useState(ownerMessage(kind, suggested))
  const [note, keep] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!message.trim()) return fail('Write what the owner is told.')
    setBusy(true)
    fail('')
    try {
      await api.takeDown({
        ...target,
        reason,
        message: message.trim(),
        note: note.trim(),
        ...(reportId ? { reportId } : {}),
      })
      await saved()
    } catch (err) {
      fail((err as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal
      title={kind === 'workspace' ? 'Suspend this workspace?' : `Block this ${targetWords[kind]}?`}
      close={close}
    >
      <form className="op-form" onSubmit={submit}>
        <p>
          {kind === 'workspace'
            ? 'All its links and shared files close at once. Its members can still open and download their files, and change nothing.'
            : kind === 'file'
              ? 'It closes at once for everyone outside the workspace, and cannot be shared again. Its owner can still open it, and it is kept as evidence.'
              : 'Its page closes at once and cannot be opened again. The files in it stay as they are.'}{' '}
          You can lift this later.
        </p>
        <label>
          Reason
          <select
            value={reason}
            onChange={(e) => {
              const next = e.target.value as ReportReason
              // Keep what someone wrote themselves.
              if (message === ownerMessage(kind, reason)) write(ownerMessage(kind, next))
              choose(next)
            }}
          >
            {reasonChoices.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label>
          What the owner is told
          <textarea
            required
            rows={3}
            maxLength={1000}
            value={message}
            onChange={(e) => write(e.target.value)}
          />
        </label>
        <label>
          Note for staff (optional)
          <textarea rows={2} maxLength={1000} value={note} onChange={(e) => keep(e.target.value)} />
          <small>Kept in the audit record. Leave out names of files and people.</small>
        </label>
        {error && (
          <p role="alert" className="op-problem">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn danger" disabled={busy}>
            {kind === 'workspace' ? 'Suspend workspace' : 'Block ' + targetWords[kind]}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

/** Confirm lifting a block or closing a report, with a note for the audit record. */
function NoteDialog({
  title,
  text,
  action,
  run,
  close,
}: {
  title: string
  text: string
  action: string
  run: (note: string) => Promise<void>
  close: () => void
}) {
  const [note, keep] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  return (
    <Modal title={title} close={close}>
      <form
        className="op-form"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          fail('')
          try {
            await run(note.trim())
          } catch (err) {
            fail((err as Error).message)
            setBusy(false)
          }
        }}
      >
        <p>{text}</p>
        <label>
          Note for staff (optional)
          <textarea rows={2} maxLength={1000} value={note} onChange={(e) => keep(e.target.value)} />
        </label>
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
            {action}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function BlockList({
  api,
  items,
  changed,
}: {
  api: Api
  items: Takedown[]
  changed: (message: string) => Promise<void>
}) {
  const [lifting, lift] = useState<Takedown>()
  return (
    <>
      <dl className="op-list">
        {items.map((t) => (
          <div key={t.id}>
            <dt>
              {targetWords[t.kind].replace(/^./, (c) => c.toUpperCase())}: {reasonWords[t.reason]}
              <small>
                {when(t.createdAt)} by {t.by.name || 'someone'}. ID {t.targetId}
              </small>
              <small>Owner told: {t.message}</small>
            </dt>
            <dd>
              <button className="textbtn" onClick={() => lift(t)}>
                Lift
              </button>
            </dd>
          </div>
        ))}
      </dl>
      {lifting && (
        <NoteDialog
          title={lifting.kind === 'workspace' ? 'End this suspension?' : 'Lift this block?'}
          text="Links and access that existed before open again at once."
          action={lifting.kind === 'workspace' ? 'End suspension' : 'Lift block'}
          close={() => lift(undefined)}
          run={async (note) => {
            await api.liftTakedown(lifting.id, note)
            lift(undefined)
            await changed('Block lifted')
          }}
        />
      )}
    </>
  )
}

export function Reports({ api, notify }: PageProps) {
  const [state, show] = useState<'open' | 'closed'>('open')
  const [opened, open] = useState('')
  const read = useCallback(async () => {
    const [reports, blocks] = await Promise.all([api.reports(state), api.takedowns()])
    return { ...reports, blocks, state }
  }, [api, state])
  const { data, error, reload } = useServer(read)
  const [more, add] = useState<{ after: string; items: Report[]; next?: string }>()
  if (!data) return <Waiting {...{ error, reload }} />
  // Further pages belong to the first page they were read after.
  const rest = more?.after === data.nextCursor ? more : undefined
  const next = rest ? rest.next : data.nextCursor
  if (opened)
    return (
      <OneReport
        key={opened}
        id={opened}
        {...{ api, notify }}
        back={async () => {
          open('')
          await reload()
        }}
      />
    )
  return (
    <>
      <section className="op-card">
        <div className="op-heading">
          <h2>Abuse reports</h2>
          <label className="op-month">
            <select
              aria-label="Which reports"
              value={state}
              onChange={(e) => show(e.target.value as 'open' | 'closed')}
            >
              <option value="open">Waiting for a decision ({data.open})</option>
              <option value="closed">Decided</option>
            </select>
          </label>
        </div>
        {error && <p role="alert">{error}</p>}
        {data.state === state && !data.items.length && (
          <p>
            {state === 'open' ? 'No report waits for a decision.' : 'No report is decided yet.'}
          </p>
        )}
        <dl className="op-list">
          {[...data.items, ...(rest?.items ?? [])].map((r) => (
            <div key={r.id}>
              <dt>
                {reasonWords[r.reason]}
                <small>
                  {viaWords[r.via]}, {when(r.createdAt)}
                  {r.openReports > 1 && `, ${r.openReports} open reports about it`}
                  {r.outcome && (r.outcome === 'taken_down' ? ', blocked' : ', not blocked')}
                </small>
              </dt>
              <dd>
                <button
                  className="btn"
                  aria-label={`Open report: ${reasonWords[r.reason]}, ${when(r.createdAt)}`}
                  onClick={() => open(r.id)}
                >
                  Open
                </button>
              </dd>
            </div>
          ))}
        </dl>
        {next && (
          <button
            className="textbtn"
            onClick={async () => {
              try {
                const p = await api.reports(state, next)
                add({
                  after: data.nextCursor!,
                  items: [...(rest?.items ?? []), ...p.items],
                  next: p.nextCursor,
                })
              } catch (e) {
                notify((e as Error).message)
              }
            }}
          >
            Show older reports
          </button>
        )}
      </section>
      <section className="op-card">
        <h2>Blocked now</h2>
        {data.blocks.length ? (
          <BlockList
            api={api}
            items={data.blocks}
            changed={async (message) => {
              notify(message)
              await reload()
            }}
          />
        ) : (
          <p>Nothing is blocked. To block something nobody reported, find it under Support.</p>
        )}
      </section>
    </>
  )
}

function OneReport({
  id,
  api,
  notify,
  back,
}: {
  id: string
  api: Api
  notify: PageProps['notify']
  back: () => Promise<void>
}) {
  const read = useCallback(() => api.report(id), [api, id])
  const { data: r, error, reload } = useServer(read)
  const [blocking, block] = useState<Target>()
  const [dismissing, dismiss] = useState(false)
  if (!r) return <Waiting {...{ error, reload }} />
  const blocked = (kind: string, targetId: string) =>
    r.takedowns.some((t) => t.kind === kind && t.targetId === targetId)
  const target = { kind: r.kind, workspaceId: r.workspaceId, targetId: r.targetId }
  const whole = { kind: 'workspace' as const, workspaceId: r.workspaceId, targetId: r.workspaceId }
  return (
    <>
      <button className="textbtn" onClick={back}>
        Back to all reports
      </button>
      <section className="op-card">
        <h2>{reasonWords[r.reason]}</h2>
        {r.reason === 'child_safety' && (
          <p className="op-problem">
            Do not open, copy or forward it. Block it now, then report it to the authorities as the
            law requires.
          </p>
        )}
        <Facts
          rows={[
            ['What', targetWords[r.kind].replace(/^./, (c) => c.toUpperCase())],
            ['Name the reporter saw', r.name],
            ['Where', viaWords[r.via]],
            ['Reported', when(r.createdAt)],
            ['Open reports about it', r.openReports],
            ['They wrote', r.details],
            ['They can be reached at', r.contact],
          ]}
        />
        {r.link && r.reason !== 'child_safety' && (
          <div className="op-actions">
            <a className="btn" href={'#' + r.link} target="_blank" rel="noreferrer">
              Open what was reported
            </a>
          </div>
        )}
        {!r.link && r.via !== 'shared' && r.state === 'open' && (
          <p className="op-note">
            The link is private and the reporter did not let staff open it. Decide from what they
            wrote, or ask them.
          </p>
        )}
        <div className="op-actions">
          {blocked(r.kind, r.targetId) ? (
            <p>This {targetWords[r.kind]} is blocked.</p>
          ) : (
            <button className="btn danger" onClick={() => block(target)}>
              <Ban /> Block this {targetWords[r.kind]}
            </button>
          )}
          {r.workspace.state === 'active' && (
            <button className="btn" onClick={() => block(whole)}>
              Suspend the whole workspace
            </button>
          )}
          {r.state === 'open' && (
            <button className="btn" onClick={() => dismiss(true)}>
              Close without blocking
            </button>
          )}
        </div>
      </section>
      <div className="op-columns">
        <section className="op-card">
          <h2>Whose it is</h2>
          <Facts rows={workspaceFacts(r.workspace)} />
          <p className="op-note">
            {r.takedowns.length
              ? `${r.takedowns.length} blocked here now.`
              : 'Nothing else is blocked here.'}
          </p>
        </section>
        {r.file && (
          <section className="op-card">
            <h2>The file</h2>
            <Facts rows={fileFacts(r.file)} />
          </section>
        )}
      </div>
      {blocking && (
        <BlockDialog
          api={api}
          target={blocking}
          reason={r.reason}
          reportId={r.id}
          close={() => block(undefined)}
          saved={async () => {
            notify(blocking.kind === 'workspace' ? 'Workspace suspended' : 'Blocked')
            await back()
          }}
        />
      )}
      {dismissing && (
        <NoteDialog
          title="Close without blocking?"
          text={
            r.openReports > 1
              ? `All ${r.openReports} open reports about it are closed. It stays as it is.`
              : 'It stays as it is.'
          }
          action="Close report"
          close={() => dismiss(false)}
          run={async (note) => {
            await api.dismissReport(r.id, note)
            notify('Report closed')
            await back()
          }}
        />
      )}
    </>
  )
}

export function Support({ api, notify }: PageProps) {
  const [term, type] = useState('')
  const [found, find] = useState<Lookup>()
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const [asked, ask] = useState('')
  const [blocking, block] = useState<Target>()
  async function look(id: string) {
    setBusy(true)
    fail('')
    try {
      find(await api.lookUp(id))
      ask(id)
    } catch (e) {
      find(undefined)
      fail(
        (e as { status?: number }).status === 404
          ? 'Nothing here has this ID or link.'
          : (e as Error).message,
      )
    } finally {
      setBusy(false)
    }
  }
  const w = found?.workspace
  const suspended = w?.state === 'suspended'
  const target: Target | undefined =
    w && found.file?.kind === 'file'
      ? { kind: 'file', workspaceId: w.id, targetId: found.file.id }
      : w && found.place
        ? { kind: found.place.kind, workspaceId: w.id, targetId: found.place.id }
        : undefined
  const isBlocked =
    target && found?.takedowns.some((t) => t.kind === target.kind && t.targetId === target.targetId)
  return (
    <>
      <section className="op-card">
        <h2>Find what a customer asks about</h2>
        <p>
          Paste a link they sent, or the ID of a file, upload or workspace. The request ID of an
          error works too. You see states, types and sizes, never names or contents, and each lookup
          is recorded.
        </p>
        <form
          className="op-search"
          onSubmit={(e) => {
            e.preventDefault()
            void look(term.trim())
          }}
        >
          <input
            type="search"
            required
            pattern=".*\S.*"
            aria-label="Link or ID"
            placeholder="Link or ID"
            maxLength={500}
            value={term}
            onChange={(e) => type(e.target.value)}
          />
          <button className="btn primary" disabled={busy}>
            <Search /> Find
          </button>
        </form>
        {error && (
          <p role="alert" className="op-problem">
            {error}
          </p>
        )}
      </section>
      {found && w && (
        <>
          <div className="op-columns">
            {found.file && (
              <section className="op-card">
                <h2>The {found.file.kind}</h2>
                <Facts rows={fileFacts(found.file)} />
              </section>
            )}
            <section className="op-card">
              <h2>
                {found.place ? 'Whose ' + targetWords[found.place.kind] + ' it is' : 'Whose it is'}
              </h2>
              <Facts rows={workspaceFacts(w)} />
              <div className="op-actions">
                {(found.file || found.place) && (
                  <button className="btn" onClick={() => look(w.id)}>
                    See the whole workspace
                  </button>
                )}
                {target && !isBlocked && (
                  <button className="btn" onClick={() => block(target)}>
                    Block this {targetWords[target.kind]}
                  </button>
                )}
                {!suspended && w.state !== 'closed' && (
                  <button
                    className="btn"
                    onClick={() => block({ kind: 'workspace', workspaceId: w.id, targetId: w.id })}
                  >
                    Suspend workspace
                  </button>
                )}
              </div>
            </section>
          </div>
          {found.takedowns.length > 0 && (
            <section className="op-card">
              <h2>Blocked in this workspace</h2>
              <BlockList
                api={api}
                items={found.takedowns}
                changed={async (message) => {
                  notify(message)
                  await look(asked)
                }}
              />
            </section>
          )}
          <section className="op-card">
            <h2>{found.file ? 'Uploads of this file' : 'Uploads that did not finish'}</h2>
            {!found.uploads.length && <p>None.</p>}
            <dl className="op-list">
              {found.uploads.map((u) => (
                <div key={u.id}>
                  <dt>
                    {stageWords[u.stage] ?? u.stage}
                    <small>
                      {u.extension ? u.extension.toUpperCase() + ' file' : 'File'}, {bytes(u.bytes)}
                      , {when(u.createdAt)}
                    </small>
                    <small>
                      {uploadAdvice[u.stage]}
                      {u.reason ? ' Code: ' + u.reason + '.' : ''}
                    </small>
                  </dt>
                  <dd>
                    {u.partsReceived} of {u.parts} parts
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="op-card">
            <h2>Latest records</h2>
            <RecordList items={found.records} />
          </section>
        </>
      )}
      {blocking && (
        <BlockDialog
          api={api}
          target={blocking}
          close={() => block(undefined)}
          saved={async () => {
            block(undefined)
            notify(blocking.kind === 'workspace' ? 'Workspace suspended' : 'Blocked')
            await look(asked)
          }}
        />
      )}
    </>
  )
}

function RecordList({ items }: { items: AuditRecord[] }) {
  if (!items.length) return <p>None.</p>
  return (
    <dl className="op-list">
      {items.map((a) => (
        <div key={a.id}>
          <dt>
            {auditWords(a.action)}
            {auditReason(a) && <small>{auditReason(a)}</small>}
            <small>
              {a.by ? a.by.name || 'Unnamed person' : 'Nobody signed in'}
              {a.workspace && `, in ${a.workspace.label}`}
            </small>
            {a.targetId && <small>ID {a.targetId}</small>}
          </dt>
          <dd>{when(a.at)}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Records({ api, notify }: PageProps) {
  const [group, choose] = useState('')
  const [workspaceId, within] = useState('')
  const [term, type] = useState('')
  const read = useCallback(
    () =>
      api.auditRecords({
        ...(group ? { action: group } : {}),
        ...(workspaceId ? { workspaceId } : {}),
      }),
    [api, group, workspaceId],
  )
  const { data, error, reload } = useServer(read)
  const [more, add] = useState<{ after: string; items: AuditRecord[]; next?: string }>()
  const rest = data && more?.after === data.nextCursor ? more : undefined
  const next = rest ? rest.next : data?.nextCursor
  return (
    <section className="op-card">
      <h2>Audit records</h2>
      <p>Who did what, newest first. Reading them is recorded too.</p>
      <form
        className="op-search"
        onSubmit={(e) => {
          e.preventDefault()
          within(term.trim())
        }}
      >
        <select aria-label="Kind of record" value={group} onChange={(e) => choose(e.target.value)}>
          {auditGroups.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Workspace ID"
          placeholder="Workspace ID"
          pattern="[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"
          title="A workspace ID, as shown under Support"
          value={term}
          onChange={(e) => {
            type(e.target.value)
            if (!e.target.value) within('')
          }}
        />
        <button className="btn">Show</button>
      </form>
      {error && data && <p role="alert">{error}</p>}
      {data ? (
        <RecordList items={[...data.items, ...(rest?.items ?? [])]} />
      ) : (
        <Waiting {...{ error, reload }} />
      )}
      {data && next && (
        <button
          className="textbtn"
          onClick={async () => {
            try {
              const p = await api.auditRecords({
                cursor: next,
                ...(group ? { action: group } : {}),
                ...(workspaceId ? { workspaceId } : {}),
              })
              add({
                after: data.nextCursor!,
                items: [...(rest?.items ?? []), ...p.items],
                next: p.nextCursor,
              })
            } catch (e) {
              notify((e as Error).message)
            }
          }}
        >
          Show older records
        </button>
      )}
    </section>
  )
}
