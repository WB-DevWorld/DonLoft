'use client'
// Connected mode's "Manage access" for people: invitation links and named grants on the server.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, FolderOpen, History, Link2, ShieldCheck, Trash2, UsersRound } from 'lucide-react'
import type { Access, EndedShare, Entry, Inherited, Invite, ShareRole } from '../lib/api'
import type { RemoteSession } from '../lib/remote'
import { markOf, MAX_SHARE_DAYS } from '../lib/sensitive'
import { versionNumber, type Item } from '../lib/types'
import { EndedRows } from './EndedSharing'
import { Choice } from './Visual'
import './access-v2.css'

type Props = {
  session: RemoteSession
  entry: Entry
  item: Item
  /** The department it is in. */
  department?: string
  notify: (message: string) => void
  changed: () => void
}

const devices = (n: number) => (n === 1 ? '1 device' : n + ' devices')
const MAIL = {
  waiting: 'email on its way',
  sent: 'emailed',
  failed: 'the email could not be delivered, send the link yourself',
}

const ROLES: Record<ShareRole, string> = {
  viewer: 'Can view',
  downloader: 'Can download',
  editor: 'Can edit',
}
const roleOf = (name: string) =>
  (Object.keys(ROLES) as ShareRole[]).find((r) => ROLES[r] === name) ?? 'downloader'
const LATEST = 'Always the latest version'
/** What a role means, without promising more than it does. */
const meaning = (role: ShareRole, folder: boolean) =>
  role === 'viewer'
    ? 'They can look at it in DonLoft, which offers no download. That does not stop someone from copying what is on their screen.'
    : role === 'downloader'
      ? 'They can open it and download a copy to keep.'
      : folder
        ? 'They can also add files and folders, rename them and upload new versions. What they add is yours and uses your storage. They cannot delete anything.'
        : 'They can also upload new versions. Those are yours and use your storage.'

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

export default function RemotePeople({ session, entry, item, department, notify, changed }: Props) {
  const [access, setAccess] = useState<Access[]>([])
  const [above, setAbove] = useState<Inherited[]>([])
  const [role, setRole] = useState<ShareRole>('downloader')
  const [which, setWhich] = useState(LATEST)
  const folder = entry.kind === 'folder'
  const sensitive = !!item.sensitive
  const onlyThis = 'Only version ' + versionNumber(item)
  /** What an invitation gives, as chosen above it. */
  const what = {
    role,
    ...(!folder && role !== 'editor' && which !== LATEST ? { versionId: entry.versionId } : {}),
  }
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
  const numberOf = (id?: string) => (id ? versionNumber(item, id) : 0)

  const load = useCallback(async () => {
    try {
      const [a, i, e] = await Promise.all([
        api.accessAll(scope, entry.id),
        api.invites(scope, entry.id),
        api.endedSharing(scope, entry.id),
      ])
      setAccess(a.items)
      setAbove(a.inherited)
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
    if (!anyone && !who) return
    await act(
      async () => {
        const invite = await api.invite(
          scope,
          entry.id,
          what,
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
        () =>
          api.grant(scope, entry, x.principalId!, {
            role: x.role ?? 'downloader',
            versionId: x.versionId,
          }),
        'Shared with ' + x.label,
      )
    else if (x.kind === 'invite') {
      setAnyone(!sensitive && !x.label.includes('@'))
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
          {folder
            ? 'People you add get everything in this folder, also what is added later. Moving something out or to Trash ends their access to it.'
            : 'People you add get only this file. You can remove them at any time.'}{' '}
          {sensitive
            ? `Marked as sensitive (${markOf(item)}): they have it for 7 days, and DonLoft notes each time they open it.`
            : folder &&
              'Folders and files in it that are marked as sensitive stay hidden from them.'}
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
          {!sensitive && (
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
                The first person who opens the link
                <small>
                  For when you do not know the email. Whoever signs in with the link first gets the{' '}
                  {folder ? 'folder' : 'file'}, and nobody after them.
                </small>
              </span>
            </label>
          )}
        </fieldset>
        <div className="dl-what">
          <Choice
            label="What they can do"
            value={ROLES[role]}
            onChange={(r) => setRole(roleOf(r))}
            options={Object.values(ROLES)}
          />
          {!folder && role !== 'editor' && (
            <Choice
              label="Which version"
              value={which}
              onChange={setWhich}
              options={[LATEST, onlyThis]}
            />
          )}
        </div>
        <p aria-live="polite">
          {meaning(role, folder)}
          {!folder &&
            role !== 'editor' &&
            (which === LATEST
              ? ' New versions you upload reach them too.'
              : ' New versions stay with you.')}
        </p>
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
      <section aria-label="Link for people with access">
        <div className="dl-access-row">
          <h3>
            <Link2 /> Link for people with access
          </h3>
          <button
            className="btn"
            onClick={() => copy(location.origin + '/#open/' + entry.id)}
            aria-label="Copy the link for people with access"
          >
            <Copy size={16} /> Copy
          </button>
        </div>
        <p>It gives nobody access by itself. Others who open it can ask you for it.</p>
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
              <small>
                Added by {item.addedBy}.{item.keeper && ` Looked after by ${item.keeper}.`}{' '}
                {department
                  ? `Only the members of ${department} and the managers`
                  : 'Everyone in the workspace'}{' '}
                can open this {folder ? 'folder' : 'file'}.
              </small>
            )}
          </span>
          <span className="muted">Owner</span>
        </div>
        {people.map((g) => {
          const n = numberOf(g.versionId)
          const behind = !!g.versionId && g.versionId !== entry.versionId
          return (
            <div className="dl-person" key={g.id}>
              <span className="dl-initial" aria-hidden="true">
                {(g.name || '?').slice(0, 1).toUpperCase()}
              </span>
              <span className="grow">
                {g.name || 'Someone'}
                <small>
                  {folder
                    ? 'everything in this folder'
                    : g.versionId
                      ? 'version ' + (n || '?') + ' only'
                      : 'always the latest version'}
                  {g.expiresAt && ', until ' + day(g.expiresAt)}
                </small>
              </span>
              <Choice
                label={'What ' + (g.name || 'this person') + ' can do'}
                value={ROLES[g.role]}
                options={Object.values(ROLES)}
                onChange={(r) => {
                  const role = roleOf(r)
                  void act(
                    async () => {
                      // Someone who edits works on the latest version.
                      const versionId = role === 'editor' ? undefined : g.versionId
                      await api.grant(scope, entry, g.principalId, { role, versionId })
                      if (versionId !== g.versionId) await api.revoke(scope, entry.id, g.id)
                    },
                    `${g.name || 'They'} ${ROLES[role].toLowerCase()} now`,
                  )
                }}
              />
              {sensitive &&
                g.expiresAt &&
                Date.parse(g.expiresAt) < Date.now() + (MAX_SHARE_DAYS - 1) * 86_400_000 && (
                  <button
                    className="btn"
                    disabled={busy}
                    aria-label={`Give ${g.name || 'this person'} ${MAX_SHARE_DAYS} days`}
                    onClick={() =>
                      act(
                        () =>
                          api.grant(scope, entry, g.principalId, {
                            role: g.role,
                            versionId: g.versionId,
                            expiresAt: new Date(
                              Date.now() + MAX_SHARE_DAYS * 86_400_000,
                            ).toISOString(),
                          }),
                        `${g.name || 'They'} can open it for ${MAX_SHARE_DAYS} more days`,
                      )
                    }
                  >
                    Give {MAX_SHARE_DAYS} days
                  </button>
                )}
              {behind && entry.versionId && (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    act(
                      async () => {
                        await api.grant(scope, entry, g.principalId, {
                          role: g.role,
                          versionId: entry.versionId,
                        })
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
                {ROLES[i.role].toLowerCase()},{' '}
                {i.email ? 'only this email can open it' : 'the first person with the link'}, not
                used yet, ends {day(i.expiresAt)}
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
        {!people.length && !invites.length && !above.length && (
          <p className="muted">
            {team
              ? 'Nobody outside the workspace can open it here.'
              : item.sent || item.link || item.publicId
                ? 'Nobody has access by name.'
                : `Only you can open this ${folder ? 'folder' : 'file'} here.`}
          </p>
        )}
      </section>
      {!!above.length && (
        <section aria-label="Access through a folder">
          <h3>
            <FolderOpen /> Through a shared folder
          </h3>
          <p>
            These people reach it because a folder it is in is shared. Change that on the folder.
          </p>
          {above.map((g) => (
            <div className="dl-person" key={g.id}>
              <span className="dl-initial" aria-hidden="true">
                {(g.name || '?').slice(0, 1).toUpperCase()}
              </span>
              <span className="grow">
                {g.name || 'Someone'}
                <small>
                  {ROLES[g.role].toLowerCase()}, through “{g.folderName}”
                </small>
              </span>
            </div>
          ))}
        </section>
      )}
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
            They can no longer open it. A device confirms the next time DonLoft is open there.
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
                  {g.versionId ? `Version ${numberOf(g.versionId) || '?'}` : 'Latest version'}{' '}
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
                  {g.versionId ? `Version ${numberOf(g.versionId) || '?'}` : 'Latest version'}{' '}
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
          <p>Restoring kept it private. Share it again only where you still want to.</p>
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
