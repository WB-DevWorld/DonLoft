'use client'
// Connected mode's Team page. AccessLobby says which organization a person belongs to; the
// organization's owners and administrators open a workspace for it and decide who may do what.
// Personal workspaces never appear here: a team can't see its members' own files.
import { useCallback, useEffect, useState } from 'react'
import {
  Building2,
  ExternalLink,
  FolderPlus,
  RefreshCw,
  ShieldCheck,
  UserRound,
  UsersRound,
} from 'lucide-react'
import {
  configuredApi,
  signInUrl,
  type Department,
  type Held,
  type Responsible,
  type Team as TeamDetails,
  type TeamMember,
  type TeamSettings,
  type TeamStatus,
} from '../lib/api'
import type { RemoteSession, TeamSpace } from '../lib/remote'
import type { Space } from '../lib/types'
import DepartmentDialog from './DepartmentDialog'
import { Modal } from './Visual'
import './team.css'

const roleWords = { owner: 'Owner', administrator: 'Administrator', member: 'Member' } as const
const accessWords = {
  owner: 'Manager',
  editor: 'Can edit',
  viewer: 'Can view',
  pending: 'Waiting for approval',
  declined: 'No access',
} as const
const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

const some = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? '' : 's'}`] : [])
/** "3 files, 1 folder and 2 file requests", or nothing. */
const holds = (h: Held) =>
  [
    ...some(h.files, 'file'),
    ...some(h.folders, 'folder'),
    ...some(h.requests, 'file request'),
    ...some(h.shares, 'outside share'),
  ]
    .join(', ')
    .replace(/, ([^,]*)$/, ' and $1')

type Props = {
  session: RemoteSession | null
  space: Space
  notify: (message: string) => void
  /** The person's team workspace, or nothing when it is closed to them. */
  changed: (team?: TeamSpace) => void
  /** Folders came, went or opened. */
  filesChanged: () => void
  /** Go to the team's files. */
  open: () => void
}

export default function Team(props: Props) {
  if (!props.session)
    return <p className="hint">Team workspaces need a connection. Try again when you’re online.</p>
  return <Status {...props} session={props.session} />
}

function Status({
  session,
  space,
  notify,
  changed,
  filesChanged,
  open,
}: Props & { session: RemoteSession }) {
  const { api } = session
  const [status, setStatus] = useState<TeamStatus>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const settle = useCallback(
    (t: TeamStatus) => {
      setStatus(t)
      setError('')
      const w = t.workspace
      const access = w?.access
      if (w && t.organization && t.confirmed && access !== 'pending' && access !== 'declined')
        changed({ scope: w.scopeId, name: t.organization.name, role: access! })
      else if (t.confirmed || t.state !== 'chosen') changed(undefined)
    },
    // `changed` only updates what the page shows, and is made anew on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const check = useCallback(async () => {
    setBusy(true)
    try {
      settle(await api.teamStatus())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }, [api, settle])
  useEffect(() => {
    void check()
    // Back from choosing an organization on AccessLobby in another tab.
    const back = () => document.visibilityState === 'visible' && void check()
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [check])

  async function create() {
    setBusy(true)
    try {
      const t = await api.openTeam()
      settle(t)
      notify('The ' + t.organization?.name + ' workspace is ready')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const again = (
    <button className="btn" disabled={busy} onClick={check}>
      <RefreshCw size={16} /> Check again
    </button>
  )
  const choose = (text: string) =>
    status?.chooseUrl && (
      <a className="btn primary" href={status.chooseUrl} target="_blank" rel="noreferrer">
        {text} <ExternalLink size={16} />
      </a>
    )
  const problem = error && (
    <p role="alert" className="tm-error">
      {error}
    </p>
  )
  if (!status)
    return (
      <div className="tm">
        {problem ? (
          <>
            {problem}
            {again}
          </>
        ) : (
          <p role="status">Checking your organization…</p>
        )}
      </div>
    )

  const o = status.organization
  const access = status.workspace?.access
  const inside = access === 'owner' || access === 'editor' || access === 'viewer'

  // What to say when there is no workspace to show, and the one thing to do about it.
  let card: { title: string; text: string; action?: React.ReactNode } | undefined
  if (status.problem === 'sign_in')
    card = {
      title: 'Sign in again to use your team',
      text: 'DonLoft could not confirm your organization with this sign-in. Your personal files are not affected.',
      action: (
        <a className="btn primary" href={signInUrl(configuredApi, '/#team')}>
          Sign in again
        </a>
      ),
    }
  else if (status.problem === 'unsupported')
    card = {
      title: 'Team workspaces are not ready yet',
      text: 'AccessLobby can’t tell DonLoft about organizations yet. Your personal files are not affected.',
    }
  else if (status.problem)
    card = {
      title: 'AccessLobby can’t be reached',
      text: 'DonLoft checks your organization with AccessLobby before opening team files, and there was no answer. Your personal files are not affected.',
    }
  else if (status.state === 'ended')
    card = {
      title: 'You’re no longer in that organization',
      text: 'Its files stay with it, and you can’t open them any more. Your personal files are still yours.',
      action: choose('Choose another organization'),
    }
  else if (status.state === 'none')
    card = {
      title: 'You use DonLoft without an organization',
      text: 'To share a workspace with colleagues, choose your organization on AccessLobby and come back here.',
      action: choose('Choose an organization'),
    }
  else if (!o)
    card = {
      title: 'Work with your team',
      text: 'A team workspace holds files that belong to your organization. Choose which organization you use with DonLoft on AccessLobby, then come back here.',
      action: choose('Choose your organization'),
    }
  else if (o.status === 'suspended')
    card = {
      title: o.name + ' is suspended',
      text: 'Its workspace is closed until the organization is active again in AccessLobby. Nothing has been deleted.',
    }
  else if (status.canCreate)
    card = {
      title: 'Open a workspace for ' + o.name,
      text: 'Files here will belong to ' + o.name + ', whoever adds them. You choose who gets in.',
      action: (
        <button className="btn primary" disabled={busy} onClick={create}>
          <Building2 size={17} /> Open workspace
        </button>
      ),
    }
  else if (!status.workspace)
    card = {
      title: o.name + ' has no workspace yet',
      text: 'An owner or administrator of ' + o.name + ' can open one from this page.',
    }
  else if (access === 'pending')
    card = {
      title: 'Waiting for approval',
      text: 'You belong to ' + o.name + '. A manager of its workspace needs to let you in.',
    }
  else if (access === 'declined')
    card = {
      title: 'You don’t have access to this workspace',
      text: 'A manager of the ' + o.name + ' workspace can give you access.',
    }

  if (card || !inside || !o)
    return (
      <div className="tm">
        <section className="tm-empty">
          <UsersRound aria-hidden="true" />
          <h2>{card?.title}</h2>
          <p>{card?.text}</p>
          <div className="tm-actions">
            {card?.action}
            {!status.canCreate && again}
          </div>
          {problem}
        </section>
        <Privacy />
      </div>
    )
  return (
    <div className="tm">
      <section className="tm-card tm-head">
        <span className="tm-mark" aria-hidden="true">
          <Building2 />
        </span>
        <div>
          <h2>{o.name}</h2>
          <p>
            {accessWords[access]} · {roleWords[o.role]} in AccessLobby
          </p>
        </div>
        {space === 'cetech' ? (
          <span className="tm-here">You’re in this workspace</span>
        ) : (
          <button className="btn primary" onClick={open}>
            Open team files
          </button>
        )}
      </section>
      {problem}
      <Members session={session} scope={status.workspace!.scopeId} name={o.name} notify={notify} />
      <Departments
        session={session}
        scope={status.workspace!.scopeId}
        manager={access === 'owner'}
        {...{ notify, filesChanged }}
      />
      <Privacy name={o.name} />
      {status.chooseUrl && (
        <p className="tm-foot">
          <a href={status.chooseUrl} target="_blank" rel="noreferrer">
            Use DonLoft with a different organization
          </a>
        </p>
      )}
    </div>
  )
}

/** Folders that only some members can open. Members who are in none see nothing here. */
function Departments({
  session,
  scope,
  manager,
  notify,
  filesChanged,
}: {
  session: RemoteSession
  scope: string
  manager: boolean
  notify: (message: string) => void
  filesChanged: () => void
}) {
  const { api } = session
  const [list, setList] = useState<Department[]>()
  const [error, setError] = useState('')
  const [editing, edit] = useState<Department | 'new'>()
  const load = useCallback(async () => {
    try {
      setList(await api.departments(scope))
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [api, scope])
  useEffect(() => {
    void load()
  }, [load])
  if (!manager && !list?.length && !error) return null
  return (
    <section className="tm-card" aria-labelledby="tm-departments">
      <h2 id="tm-departments">Departments</h2>
      <p>Folders that only their own members and the managers can open.</p>
      {error && (
        <p role="alert" className="tm-error">
          {error}{' '}
          <button className="textbtn" onClick={load}>
            Try again
          </button>
        </p>
      )}
      {!!list?.length && (
        <ul>
          {list.map((d) => (
            <li key={d.folderId}>
              <span className="tm-person">
                <span className="tm-initial" aria-hidden="true">
                  <Building2 size={16} />
                </span>
                <span>
                  <b>{d.name}</b>
                  <small>
                    {d.members.length
                      ? d.members.map((m) => m.name).join(', ')
                      : 'Only the managers'}
                  </small>
                </span>
              </span>
              {manager ? (
                <button
                  className="btn"
                  aria-label={'Change who can open ' + d.name}
                  onClick={() => edit(d)}
                >
                  Change
                </button>
              ) : (
                <span className="tm-access">{accessWords[d.access]}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {manager && (
        <div className="tm-actions tm-add">
          <button className="btn" onClick={() => edit('new')}>
            <FolderPlus size={17} /> New department
          </button>
        </div>
      )}
      {editing && (
        <DepartmentDialog
          session={session}
          scope={scope}
          folder={editing === 'new' ? undefined : { id: editing.folderId, name: editing.name }}
          close={() => edit(undefined)}
          done={(message) => {
            edit(undefined)
            notify(message)
            void load()
            filesChanged()
          }}
        />
      )}
    </section>
  )
}

function Privacy({ name }: { name?: string }) {
  return (
    <section className="tm-note">
      <ShieldCheck size={18} aria-hidden="true" />
      <p>
        <b>Personal stays personal.</b> {name ?? 'An organization'} never sees files in your
        Personal workspace. Files added to a team workspace belong to the organization and stay
        there when a member leaves.
      </p>
    </section>
  )
}

function Members({
  session: { api },
  scope,
  name,
  notify,
}: {
  session: RemoteSession
  scope: string
  name: string
  notify: (message: string) => void
}) {
  const [team, setTeam] = useState<TeamDetails>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, remove] = useState<TeamMember>()
  const [held, setHeld] = useState<Responsible[]>([])
  // Who takes over from whom: a member's ID by the other's.
  const [heir, setHeir] = useState<Record<string, string>>({})
  const load = useCallback(async () => {
    try {
      const next = await api.team(scope)
      setTeam(next)
      // Only managers see who looks after what.
      setHeld(next.role === 'owner' ? await api.responsibilities(scope) : [])
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [api, scope])
  useEffect(() => {
    void load()
  }, [load])
  async function act(run: () => Promise<unknown>, message: string) {
    setBusy(true)
    try {
      await run()
      notify(message)
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const allow = (m: TeamMember, access: 'viewer' | 'editor') =>
    act(
      () => api.teamMember(scope, m.id, access),
      m.name + (access === 'editor' ? ' can edit files' : ' can view files'),
    )
  const set = (change: Partial<TeamSettings>) =>
    act(() => api.teamSettings(scope, change), 'Workspace rules saved')

  if (!team)
    return error ? (
      <p role="alert" className="tm-error">
        {error}{' '}
        <button className="textbtn" onClick={load}>
          Try again
        </button>
      </p>
    ) : (
      <p role="status">Loading members…</p>
    )
  const manager = team.role === 'owner'
  const waiting = team.members.filter((m) => m.access === 'pending')
  const members = team.members.filter((m) => m.access !== 'pending')
  const inside = members.filter((m) => m.access !== 'declined').length
  const heirs = members.filter((m) => m.access === 'owner' || m.access === 'editor')
  const takeOver = (from: { id: string; name: string }) => (
    <select
      aria-label={'Who takes over from ' + from.name}
      value={heir[from.id] ?? ''}
      disabled={busy}
      onChange={(e) => setHeir({ ...heir, [from.id]: e.target.value })}
    >
      <option value="">Choose a person</option>
      {heirs
        .filter((m) => m.id !== from.id)
        .map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
            {m.you ? ' (you)' : ''}
          </option>
        ))}
    </select>
  )
  const left = held.filter((h) => h.left)
  const leaving = removing && held.find((h) => h.id === removing.id)
  const person = (m: TeamMember) => (
    <span className="tm-person">
      <span className="tm-initial" aria-hidden="true">
        {m.name ? m.name.slice(0, 1).toUpperCase() : <UserRound size={16} />}
      </span>
      <span>
        <b>
          {m.name}
          {m.you && ' (you)'}
        </b>
        <small>
          {m.organizationRole ? roleWords[m.organizationRole] + ' of ' + name : 'Member'}
          {m.confirmedAt && !m.you && ' · last confirmed ' + day(m.confirmedAt)}
        </small>
      </span>
    </span>
  )
  return (
    <>
      {error && (
        <p role="alert" className="tm-error">
          {error}
        </p>
      )}
      {waiting.length > 0 && (
        <section className="tm-card tm-waiting" aria-labelledby="tm-waiting">
          <h2 id="tm-waiting">Waiting for you ({waiting.length})</h2>
          <p>AccessLobby says these people belong to {name}. Let in the ones who need its files.</p>
          <ul>
            {waiting.map((m) => (
              <li key={m.id}>
                {person(m)}
                <span className="tm-actions">
                  <button
                    className="btn primary"
                    disabled={busy}
                    aria-label={'Can edit: ' + m.name}
                    onClick={() => allow(m, 'editor')}
                  >
                    Can edit
                  </button>
                  <button
                    className="btn"
                    disabled={busy}
                    aria-label={'Can view: ' + m.name}
                    onClick={() => allow(m, 'viewer')}
                  >
                    Can view
                  </button>
                  <button
                    className="textbtn"
                    disabled={busy}
                    aria-label={'Decline ' + m.name}
                    onClick={() =>
                      act(() => api.teamMember(scope, m.id, 'none'), 'Declined ' + m.name)
                    }
                  >
                    Decline
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {left.length > 0 && (
        <section className="tm-card" aria-labelledby="tm-left">
          <h2 id="tm-left">Needs someone new</h2>
          <p>
            These people are no longer in the workspace. What they looked after belongs to {name}.
            Choose who looks after it now.
          </p>
          <ul>
            {left.map((h) => (
              <li key={h.id}>
                <span className="tm-person">
                  <span className="tm-initial" aria-hidden="true">
                    {h.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span>
                    <b>{h.name}</b>
                    <small>{holds(h)}</small>
                  </span>
                </span>
                <span className="tm-actions">
                  {takeOver(h)}
                  <button
                    className="btn"
                    disabled={busy || !heir[h.id]}
                    aria-label={'Hand over from ' + h.name}
                    onClick={() =>
                      void act(() => api.takeOver(scope, h.id, heir[h.id]!), 'Handed over')
                    }
                  >
                    Hand over
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="tm-card" aria-labelledby="tm-members">
        <h2 id="tm-members">Members ({inside})</h2>
        <p>
          {manager
            ? 'People from ' +
              name +
              ' appear here after they choose it on AccessLobby and open DonLoft.'
            : 'Managers decide who can view and edit.'}
        </p>
        <ul>
          {members.map((m) => (
            <li key={m.id}>
              {person(m)}
              {manager && m.access !== 'owner' ? (
                <select
                  aria-label={'Access for ' + m.name}
                  value={m.access}
                  disabled={busy}
                  onChange={(e) => {
                    const next = e.target.value
                    if (next === 'declined') remove(m)
                    else void allow(m, next as 'viewer' | 'editor')
                  }}
                >
                  <option value="editor">Can edit</option>
                  <option value="viewer">Can view</option>
                  <option value="declined">No access</option>
                </select>
              ) : (
                <span className="tm-access">{accessWords[m.access]}</span>
              )}
            </li>
          ))}
        </ul>
      </section>
      {manager && (
        <section className="tm-card" aria-labelledby="tm-rules">
          <h2 id="tm-rules">Rules</h2>
          <label>
            <span>When someone from {name} opens DonLoft</span>
            <select
              value={team.settings.newMembers}
              disabled={busy}
              onChange={(e) =>
                void set({ newMembers: e.target.value as TeamSettings['newMembers'] })
              }
            >
              <option value="approve">A manager lets them in</option>
              <option value="viewer">They can view right away</option>
              <option value="editor">They can edit right away</option>
            </select>
          </label>
          <label>
            <span>Who can share files outside {name}</span>
            <select
              value={team.settings.outsideSharing}
              disabled={busy}
              onChange={(e) =>
                void set({ outsideSharing: e.target.value as TeamSettings['outsideSharing'] })
              }
            >
              <option value="managers">Managers only</option>
              <option value="editors">Everyone who can edit</option>
            </select>
          </label>
        </section>
      )}
      {removing && (
        <Modal title={'Remove ' + removing.name + '?'} close={() => remove(undefined)}>
          <p>
            {removing.name} loses access to the {name} workspace now. Files they added stay here.
            Review links they made stop working, and so do files shared with them. Public pages stay
            published.
          </p>
          {leaving && (
            <label className="tm-heir">
              <span>
                {removing.name} looks after {holds(leaving)}. Who takes over? You can also choose
                later.
              </span>
              {takeOver(removing)}
            </label>
          )}
          <footer>
            <button className="btn" onClick={() => remove(undefined)}>
              Cancel
            </button>
            <button
              className="btn danger"
              disabled={busy}
              onClick={() => {
                const m = removing
                remove(undefined)
                const to = leaving && heir[m.id]
                void act(async () => {
                  await api.teamMember(scope, m.id, 'none')
                  // If only this fails, the page still lists what needs someone new.
                  if (to) await api.takeOver(scope, m.id, to)
                }, 'Removed ' + m.name)
              }}
            >
              Remove access
            </button>
          </footer>
        </Modal>
      )}
    </>
  )
}
