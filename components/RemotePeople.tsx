'use client'
// Connected mode's "Manage access" for people: invitation links and named grants on the server.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, History, Link2, ShieldCheck, Trash2, UsersRound } from 'lucide-react'
import type { Access, EndedShare, Entry, Invite } from '../lib/api'
import type { RemoteSession } from '../lib/remote'
import type { Item } from '../lib/types'
import { EndedRows } from './EndedSharing'
import './access-v2.css'

type Props = {
  session: RemoteSession
  entry: Entry
  item: Item
  notify: (message: string) => void
  changed: () => void
}

const devices = (n: number) => (n === 1 ? '1 device' : n + ' devices')
const MAIL = {
  waiting: 'email on its way',
  sent: 'emailed',
  failed: 'the email could not be delivered, send the link yourself',
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

export default function RemotePeople({ session, entry, item, notify, changed }: Props) {
  const [access, setAccess] = useState<Access[]>([])
  const [ended, setEnded] = useState<EndedShare[]>([])
  const [anyone, setAnyone] = useState(false)
  const [invites, setInvites] = useState<Invite[]>([])
  const [label, setLabel] = useState('')
  const [made, setMade] = useState<{ link: string; invite: Invite }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const { api, scope } = session
  // A team owns its files, not the person who added them.
  const team = session.space === 'cetech' ? session.team : undefined
  const people = access.filter((x) => x.state === 'active')
  const waiting = access.filter((x) => x.state !== 'active' && x.waitingDevices)
  // Finished withdrawals stay on record. An older version replaced by "Give latest" is not one.
  const finished = access.filter(
    (x) =>
      x.state !== 'active' &&
      !x.waitingDevices &&
      !access.some((y) => y.principalId === x.principalId && y.state === 'active'),
  )
  const versionNumber = (id: string) => item.versions.findIndex((v) => v.id === id) + 1

  const load = useCallback(async () => {
    try {
      const [a, i, e] = await Promise.all([
        api.access(scope, entry.id),
        api.invites(scope, entry.id),
        api.endedSharing(scope, entry.id),
      ])
      setAccess(a)
      setEnded(e)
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
    if (!entry.versionId || (!anyone && !who)) return
    await act(
      async () => {
        const invite = await api.invite(
          scope,
          entry.id,
          entry.versionId!,
          anyone ? { anyone: true, ...(who ? { label: who } : {}) } : { email: who },
        )
        setMade({ link: location.origin + '/#invite/' + invite.token, invite })
        setLabel('')
      },
      anyone ? 'Link ready' : 'Invitation ready for ' + who,
    )
  }
  function again(x: EndedShare) {
    if (x.kind === 'person')
      void act(
        () => api.grant(scope, entry, x.principalId!, x.versionId!),
        'Shared with ' + x.label,
      )
    else if (x.kind === 'invite' && entry.versionId) {
      setAnyone(!x.label.includes('@'))
      setLabel(x.label)
      field.current?.focus()
    }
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
    <>
      <div className="dl-access-note">
        <ShieldCheck size={18} />
        <span>
          People you add can download the version they were given. Uploading a new version does not
          change what they see until you give them the latest.
        </span>
      </div>
      <section aria-label="Invite someone">
        <h3>
          <Link2 /> Invite someone
        </h3>
        <fieldset className="dl-who">
          <legend>Who can use the invitation</legend>
          <label>
            <input
              type="radio"
              name="who"
              checked={!anyone}
              onChange={() => {
                setAnyone(false)
                setLabel('')
              }}
            />
            <span>
              One person, by email
              <small>
                Only an AccessLobby account with this verified email can open it, even if the link
                is passed on.
              </small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="who"
              checked={anyone}
              onChange={() => {
                setAnyone(true)
                setLabel('')
              }}
            />
            <span>
              Anyone with the link
              <small>The first person to sign in with the link gets the file, whoever it is.</small>
            </span>
          </label>
        </fieldset>
        <form className="dl-invite" onSubmit={invite}>
          <input
            ref={field}
            type={anyone ? 'text' : 'email'}
            required={!anyone}
            maxLength={254}
            autoComplete="off"
            placeholder={anyone ? 'Your own note (optional)' : 'name@example.com'}
            aria-label={anyone ? 'Your own note for this link' : 'Email address to invite'}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <button className="btn primary" disabled={busy || (!anyone && !label.trim())}>
            {!anyone && session.sendsEmail ? 'Send invitation' : 'Create link'}
          </button>
        </form>
        {made && (
          <>
            <div className="dl-access-row">
              <input
                readOnly
                value={made.link}
                aria-label="Invitation link"
                onFocus={(e) => e.target.select()}
              />
              <button className="btn" onClick={() => copy(made.link)}>
                <Copy size={16} /> Copy
              </button>
            </div>
            <small role="status">
              {made.invite.emailed
                ? `We are emailing this link to ${made.invite.email}. You can also send it yourself.`
                : 'This is the only time the link is shown. Send it now.'}{' '}
              It ends on {day(made.invite.expiresAt)} if unused.
            </small>
          </>
        )}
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
            {(team?.name || session.name || '?').slice(0, 1).toUpperCase()}
          </span>
          <span className="grow">
            {team ? team.name : (session.name || 'You') + ' (you)'}
            {team && (
              <small>Added by {item.addedBy}. Everyone in the workspace can open this file.</small>
            )}
          </span>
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
                <small>can download version {n || '?'}</small>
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
              <small>
                {i.email ? 'only this email can open it' : 'anyone with the link, once'}, not used
                yet, ends {day(i.expiresAt)}
                {i.emailed && ' · ' + MAIL[i.emailed]}
              </small>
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
          <p className="muted">
            {team
              ? 'Nobody outside the workspace can open it here.'
              : 'Only you can open this file here.'}
          </p>
        )}
      </section>
      {!!waiting.length && (
        <section aria-label="Withdrawn">
          <div className="dl-access-row">
            <h3>
              <Trash2 /> Withdrawn
            </h3>
            <button className="btn" disabled={busy} onClick={() => void load()}>
              Check again
            </button>
          </div>
          <p>
            They can no longer open the file. A device confirms the next time DonLoft is open there.
            Copies they saved themselves cannot be taken back, and DonLoft cannot see them.
          </p>
          {waiting.map((g) => (
            <div className="dl-person" key={g.id}>
              <span className="dl-initial" aria-hidden="true">
                {(g.name || '?').slice(0, 1).toUpperCase()}
              </span>
              <span className="grow">
                {g.name || 'Someone'}
                <small>
                  Version {versionNumber(g.versionId) || '?'}{' '}
                  {g.state === 'expired' ? 'ended' : 'withdrawn'}, waiting for{' '}
                  {devices(g.waitingDevices!)}
                </small>
              </span>
            </div>
          ))}
        </section>
      )}
      {!!finished.length && (
        <details className="dl-past">
          <summary>Access that has ended ({finished.length})</summary>
          <p>
            They can no longer open the file in DonLoft. Copies they saved themselves cannot be
            taken back, and DonLoft cannot see them.
          </p>
          {finished.map((g) => (
            <div className="dl-person" key={g.id}>
              <span className="dl-initial" aria-hidden="true">
                {(g.name || '?').slice(0, 1).toUpperCase()}
              </span>
              <span className="grow">
                {g.name || 'Someone'}
                <small>
                  Version {versionNumber(g.versionId) || '?'}{' '}
                  {g.state === 'expired' ? 'ended' : 'withdrawn'}
                  {g.endedAt && ' on ' + day(g.endedAt)}
                  {g.openedDevices
                    ? ' · removed from ' + devices(g.openedDevices)
                    : ' · no DonLoft copy to remove'}
                </small>
              </span>
            </div>
          ))}
        </details>
      )}
      {!!ended.length && (
        <section aria-label="Shared before Trash">
          <div className="dl-access-row">
            <h3>
              <History /> Shared before Trash
            </h3>
            <button
              className="btn"
              disabled={busy}
              onClick={() => act(() => api.forgetEnded(scope, entry.id), 'List cleared')}
            >
              Clear list
            </button>
          </div>
          <p>Restoring kept the file private. Share it again only where you still want to.</p>
          <EndedRows
            rows={ended.filter((x) => x.kind === 'person' || x.kind === 'invite')}
            busy={busy}
            again={again}
          />
          {ended
            .filter((x) => x.kind !== 'person' && x.kind !== 'invite')
            .map((x) => (
              <p key={x.id}>
                {x.kind === 'review'
                  ? 'It had a review link. Make a new one below.'
                  : x.kind === 'public'
                    ? 'It had a public page. Publish it again from its menu.'
                    : `It was in the published collection ${x.label}. Add it again in Collections.`}
              </p>
            ))}
        </section>
      )}
    </>
  )
}
