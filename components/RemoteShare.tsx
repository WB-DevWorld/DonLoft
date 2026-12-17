'use client'
// Connected mode's "Manage access" for people: invitation links and named grants on the server.
import { useCallback, useEffect, useState } from 'react'
import { Copy, Link2, ShieldCheck, Trash2, UsersRound } from 'lucide-react'
import type { Access, Entry, Invite } from '../lib/api'
import type { RemoteSession } from '../lib/remote'
import type { Item } from '../lib/types'
import { bytes, latest } from '../lib/types'
import { Modal, TypeIcon } from './Visual'
import './access-v2.css'

type Props = {
  session: RemoteSession
  entry: Entry
  item: Item
  close: () => void
  notify: (message: string) => void
  changed: () => void
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

export default function RemoteShare({ session, entry, item, close, notify, changed }: Props) {
  const [people, setPeople] = useState<(Access & { name?: string })[]>([])
  const [invites, setInvites] = useState<Invite[]>([])
  const [label, setLabel] = useState('')
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { api, scope } = session
  const versionNumber = (id: string) => item.versions.findIndex((v) => v.id === id) + 1
  const current = latest(item)

  const load = useCallback(async () => {
    try {
      const [a, i] = await Promise.all([api.access(scope, entry.id), api.invites(scope, entry.id)])
      setPeople(a.filter((x) => x.state === 'active'))
      setInvites(i.filter((x) => x.state === 'pending'))
    } catch (e) {
      setError((e as Error).message)
    }
  }, [api, scope, entry.id])
  useEffect(() => {
    void load()
  }, [load])

  async function act(run: () => Promise<unknown>, message: string) {
    setBusy(true)
    setError('')
    try {
      await run()
      notify(message)
      await load()
      changed()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function invite(e: React.FormEvent) {
    e.preventDefault()
    const who = label.trim()
    if (!who || !entry.versionId) return
    await act(async () => {
      const made = await api.invite(scope, entry.id, entry.versionId!, who)
      setLink(location.origin + '/#invite/' + made.token)
      setLabel('')
    }, 'Invitation link ready for ' + who)
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      notify('Link copied')
    } catch {
      notify('Select the link and copy it')
    }
  }

  return (
    <Modal title="Manage access" close={close} wide>
      <div className="dl-access-file">
        <span>
          <TypeIcon x={item} />
        </span>
        <div>
          <strong>{item.name}</strong>
          <small>
            Version {item.versions.length} · {current ? bytes(current.size) : ''}
          </small>
        </div>
      </div>
      <div className="dl-access">
        <div className="dl-access-note">
          <ShieldCheck size={18} />
          <span>
            People you add can download the version they were given. Uploading a new version does
            not change what they see until you update their access.
          </span>
        </div>
        <section aria-label="Invite someone">
          <h3>
            <Link2 /> Invite with a link
          </h3>
          <p>
            Make a private link for one person and send it to them. The first person to sign in with
            it gets access. It expires in 14 days if unused.
          </p>
          <form className="dl-invite" onSubmit={invite}>
            <input
              required
              maxLength={254}
              placeholder="Name or email, to remember who it is for"
              aria-label="Who the link is for"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <button className="btn primary" disabled={busy || !label.trim()}>
              Create link
            </button>
          </form>
          {link && (
            <div className="dl-access-row">
              <input
                readOnly
                value={link}
                aria-label="Invitation link"
                onFocus={(e) => e.target.select()}
              />
              <button className="btn" onClick={() => copy(link)}>
                <Copy size={16} /> Copy
              </button>
            </div>
          )}
          {link && <small>This is the only time the link is shown. Send it now.</small>}
        </section>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <section aria-label="People with access">
          <h3>
            <UsersRound /> People with access
          </h3>
          <div className="dl-person dl-owner">
            <span className="dl-initial" aria-hidden="true">
              {(session.name || '?').slice(0, 1).toUpperCase()}
            </span>
            <span className="grow">{session.name || 'You'} (you)</span>
            <span className="muted">Owner</span>
          </div>
          {people.map((g) => {
            const n = versionNumber(g.versionId)
            const behind = g.versionId !== entry.versionId
            return (
              <div className="dl-person" key={g.id}>
                <span className="dl-initial" aria-hidden="true">
                  {(g.name || '?').slice(0, 1).toUpperCase()}
                </span>
                <span className="grow">
                  {g.name || 'Someone'}
                  <small> · can download version {n || '?'}</small>
                </span>
                {behind && entry.versionId && (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      act(
                        async () => {
                          await api.grant(scope, entry, g.principalId, entry.versionId!)
                          await api.revoke(scope, entry.id, g.id)
                        },
                        'Gave ' + (g.name || 'them') + ' the latest version',
                      )
                    }
                  >
                    Give latest
                  </button>
                )}
                <button
                  className="dl-revoke"
                  disabled={busy}
                  aria-label={'Remove ' + (g.name || 'this person')}
                  onClick={() =>
                    act(
                      () => api.revoke(scope, entry.id, g.id),
                      'Removed access for ' + (g.name || 'them'),
                    )
                  }
                >
                  <Trash2 size={16} />
                  Remove
                </button>
              </div>
            )
          })}
          {invites.map((i) => (
            <div className="dl-person" key={i.id}>
              <span className="dl-initial" aria-hidden="true">
                {i.label.slice(0, 1).toUpperCase()}
              </span>
              <span className="grow">
                {i.label}
                <small> · link not used yet, expires {day(i.expiresAt)}</small>
              </span>
              <button
                className="dl-revoke"
                disabled={busy}
                aria-label={'Withdraw the link for ' + i.label}
                onClick={() =>
                  act(
                    () => api.withdrawInvite(scope, entry.id, i.id),
                    'Withdrew the link for ' + i.label,
                  )
                }
              >
                <Trash2 size={16} />
                Withdraw
              </button>
            </div>
          ))}
          {!people.length && !invites.length && (
            <p className="muted">Only you can open this file.</p>
          )}
        </section>
      </div>
      <footer>
        <button className="btn primary" onClick={close}>
          Done
        </button>
      </footer>
    </Modal>
  )
}
