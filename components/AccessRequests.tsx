// Connected mode: people waiting for access to this workspace's files, and the answer to give them.
import { useCallback, useEffect, useState } from 'react'
import { Hand } from 'lucide-react'
import { ApiProblem, type AccessRequest, type ShareRole } from '../lib/api'
import type { RemoteSession } from '../lib/remote'
import { Choice } from './Visual'
import './access-requests.css'

const GIVE: Record<ShareRole, string> = {
  viewer: 'Can view',
  downloader: 'Can download',
  editor: 'Can edit',
}
const roles = Object.keys(GIVE) as ShareRole[]

export function AccessRequests(p: {
  session: RemoteSession
  notify: (message: string) => void
  /** After access was given, so that the page shows it. */
  changed: () => void
  /** Only say how many are waiting, and lead to them. */
  brief?: () => void
}) {
  const { session, notify, changed } = p
  const { api, scope } = session
  const [waiting, setWaiting] = useState<AccessRequest[]>([])
  const [give, setGive] = useState<Record<string, ShareRole>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try {
      setWaiting(await api.accessRequests(scope))
      setError('')
    } catch (e) {
      setWaiting([])
      // In a team only the people who may share decide, so the others see nothing here.
      if (!(e instanceof ApiProblem) || e.status !== 403) setError((e as Error).message)
    }
  }, [api, scope])
  useEffect(() => {
    void load()
  }, [load])
  async function answer(r: AccessRequest, role?: ShareRole) {
    setBusy(true)
    setError('')
    try {
      if (role) {
        await api.approveAccess(scope, r.id, role)
        notify(`${r.name} ${GIVE[role].toLowerCase()} ${r.itemName} now`)
        changed()
      } else {
        await api.declineAccess(scope, r.id)
        notify('Declined. ' + r.name + ' is not told.')
      }
      await load()
    } catch (e) {
      const text = (e as Error).message
      await load()
      setError(text)
    } finally {
      setBusy(false)
    }
  }
  if (p.brief)
    return waiting.length ? (
      <div className="hint ar-brief">
        <span>
          {waiting.length === 1
            ? `${waiting[0]!.name} is asking for access to ${waiting[0]!.itemName}.`
            : waiting.length + ' requests for access are waiting for you.'}
        </span>
        <button className="btn" onClick={p.brief}>
          Answer
        </button>
      </div>
    ) : null
  if (!waiting.length && !error) return null
  return (
    <section className="ar" aria-labelledby="ar-title">
      <h2 id="ar-title">
        <Hand aria-hidden="true" /> Asking for access ({waiting.length})
      </h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <ul>
        {waiting.map((r) => {
          const role = give[r.id] ?? r.role
          return (
            <li key={r.id}>
              <div>
                <b>{r.name}</b> wants to{' '}
                {r.role === 'viewer' ? 'view' : r.role === 'editor' ? 'edit' : 'download'}{' '}
                {r.itemKind === 'folder' ? 'everything in ' : ''}
                <b>{r.itemName}</b>
                <small>
                  {r.email ?? 'Email not verified, so make sure you know who this is'}
                  {r.currentRole && ' · ' + GIVE[r.currentRole].toLowerCase() + ' it now'}
                </small>
                {r.message && <q>{r.message}</q>}
              </div>
              <span className="ar-answer">
                <Choice
                  label={'What to give ' + r.name}
                  value={GIVE[role]}
                  options={roles.map((x) => GIVE[x])}
                  onChange={(v) =>
                    setGive({ ...give, [r.id]: roles.find((x) => GIVE[x] === v) ?? role })
                  }
                />
                <button
                  className="btn primary"
                  disabled={busy}
                  aria-label={`Give ${r.name} access to ${r.itemName}`}
                  onClick={() => void answer(r, role)}
                >
                  Give access
                </button>
                <button
                  className="btn"
                  disabled={busy}
                  aria-label={`Decline ${r.name}, ${r.itemName}`}
                  onClick={() => void answer(r)}
                >
                  Decline
                </button>
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
