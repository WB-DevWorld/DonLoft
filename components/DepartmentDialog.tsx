'use client'
// Connected mode: a folder of a team that only some of its members can open, and who they are.
import { useEffect, useState } from 'react'
import type { Department, TeamMember } from '../lib/api'
import { logoLoss } from '../lib/logos'
import type { RemoteSession } from '../lib/remote'
import { Modal } from './Visual'
import './access-v2.css'
import './team.css'

type Access = 'none' | 'viewer' | 'editor'

export default function DepartmentDialog({
  session: { api, scope: open, team },
  scope = team?.scope ?? open,
  folder,
  logos = 0,
  close,
  done,
}: {
  session: RemoteSession
  scope?: string
  /** An existing department or folder. Without it, a new one. */
  folder?: { id: string; name: string }
  /** How many client pages show a picture in it as their logo. */
  logos?: number
  close: () => void
  done: (message: string) => void
}) {
  const [name, setName] = useState('')
  const [people, setPeople] = useState<TeamMember[]>()
  /** The department as it is now. Undefined while it is a plain folder or a new one. */
  const [was, setWas] = useState<Department>()
  const [access, setAccess] = useState<Record<string, Access>>({})
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const id = folder?.id
  useEffect(() => {
    let here = true
    Promise.all([api.team(scope), id ? api.departments(scope) : []]).then(
      ([t, all]) => {
        if (!here) return
        const now = all.find((d) => d.folderId === id)
        setPeople(t.members.filter((m) => ['owner', 'editor', 'viewer'].includes(m.access)))
        setWas(now)
        setAccess(Object.fromEntries(now?.members.map((m) => [m.id, m.access]) ?? []))
      },
      (e: Error) => here && setError(e.message),
    )
    return () => {
      here = false
    }
  }, [api, scope, id])

  const others = people?.filter((m) => m.access !== 'owner') ?? []
  const managers = people?.filter((m) => m.access === 'owner') ?? []
  const losing = was?.members.filter((m) => (access[m.id] ?? 'none') === 'none') ?? []
  async function run(what: () => Promise<unknown>, message: string) {
    setBusy(true)
    setError('')
    try {
      await what()
      done(message)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const save = () => {
    const members = others.flatMap((m) => {
      const a = access[m.id] ?? 'none'
      return a === 'none' ? [] : [{ id: m.id, access: a }]
    })
    return folder
      ? run(
          () => api.saveDepartment(scope, folder.id, members),
          was ? 'Saved who can open ' + folder.name : folder.name + ' is a department now',
        )
      : run(
          () => api.addDepartment(scope, name.trim(), members),
          'Made the department ' + name.trim(),
        )
  }
  const problem = error && (
    <p role="alert" className="error">
      {error}
    </p>
  )
  if (opening && folder)
    return (
      <Modal title={'Open ' + folder.name + ' to the whole team?'} close={close}>
        <p>
          Everyone in the workspace will see this folder and all its files, with the access they
          have in the rest of the workspace. The files stay where they are.
        </p>
        {problem}
        <footer>
          <button className="btn" onClick={() => setOpening(false)}>
            Back
          </button>
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              void run(
                () => api.openDepartment(scope, folder.id),
                'The whole team can open ' + folder.name,
              )
            }
          >
            Open to everyone
          </button>
        </footer>
      </Modal>
    )
  return (
    <Modal
      title={
        folder ? (was ? folder.name : 'Make ' + folder.name + ' a department') : 'New department'
      }
      close={close}
      wide
    >
      <form
        className="dl-access tm-department"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <p>
          Only the people you choose here can open a department. Nobody else in the team sees the
          folder or its files.
        </p>
        {!folder && (
          <label className="field">
            Name
            <input
              required
              pattern=".*\S.*"
              value={name}
              maxLength={255}
              onChange={(e) => setName(e.target.value)}
              placeholder="Finance"
            />
          </label>
        )}
        <section aria-label="Who can open it">
          <h3>Who can open it</h3>
          {!people && !error && <p role="status">Loading members…</p>}
          {people && !others.length && (
            <p>Everyone in this workspace is a manager. You can add people when they join.</p>
          )}
          <ul className="tm-choices">
            {others.map((m) => (
              <li key={m.id}>
                <span>{m.name}</span>
                <select
                  aria-label={'Access for ' + m.name}
                  value={access[m.id] ?? 'none'}
                  disabled={busy}
                  onChange={(e) => setAccess({ ...access, [m.id]: e.target.value as Access })}
                >
                  <option value="none">No access</option>
                  <option value="viewer">Can view</option>
                  <option value="editor">Can edit</option>
                </select>
              </li>
            ))}
          </ul>
          {managers.length > 0 && (
            <p>Managers can always open and edit it: {managers.map((m) => m.name).join(', ')}.</p>
          )}
        </section>
        {folder && people && !was && (
          <p>
            <strong>Everyone you leave out loses this folder when you save.</strong> Review links
            and unused invitations they made for its files end too.
          </p>
        )}
        {folder && people && !was && logos > 0 && <p>{logoLoss(logos)}</p>}
        {losing.length > 0 && (
          <p>
            <strong>{losing.map((m) => m.name).join(', ')}</strong> will lose this folder when you
            save. Review links and unused invitations they made for its files end too.
          </p>
        )}
        {problem}
        <footer>
          {was && (
            <button
              type="button"
              className="dl-private"
              disabled={busy}
              onClick={() => setOpening(true)}
            >
              Open to the whole team
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !people}>
            {was ? 'Save' : 'Make department'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
