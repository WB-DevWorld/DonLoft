'use client'
// Connected mode's review links: several per file, each with its own note, password and download
// limit, kept on the server.
import { useCallback, useEffect, useState } from 'react'
import { Link2, LockKeyhole } from 'lucide-react'
import { noAnswer, type Entry, type ManagedLink } from '../lib/api'
import type { RemoteSession } from '../lib/remote'
import { versionNumber, type Item } from '../lib/types'
import { pinnedNumber } from '../lib/usage'
import { LocalLink, dateTime, reviewChoices } from './Actions'
import ReviewPermission from './ReviewPermission'
import { AskForAnswer, ClientAnswers } from './LinkAnswer'
import { Choice } from './Visual'

type Props = {
  session: RemoteSession
  entry: Entry
  item: Item
  notify: (message: string) => void
  changed: () => void
}
type Limits = { label: string; password: string; max: string }
const none: Limits = { label: '', password: '', max: '' }
const times = (n: number) => (n === 1 ? '1 download' : n.toLocaleString(undefined) + ' downloads')

/** The parts of a link that can still change after it was sent. */
function LimitFields({
  value,
  change,
  hasPassword,
}: {
  value: Limits
  change: (v: Limits) => void
  hasPassword?: boolean
}) {
  return (
    <>
      <label className="field">
        Your own note
        <input
          maxLength={80}
          autoComplete="off"
          placeholder="Who this link is for (optional)"
          value={value.label}
          onChange={(e) => change({ ...value, label: e.target.value })}
        />
      </label>
      <label className="field">
        {hasPassword ? 'New password' : 'Password'}
        <input
          type="text"
          minLength={6}
          maxLength={128}
          autoComplete="off"
          spellCheck={false}
          placeholder={
            hasPassword ? 'Leave empty to keep the one it has' : 'At least 6 characters (optional)'
          }
          value={value.password}
          onChange={(e) => change({ ...value, password: e.target.value })}
        />
        <small>Send it separately from the link. It is not shown again.</small>
      </label>
      <label className="field">
        Download limit
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={100000}
          step={1}
          placeholder="No limit"
          value={value.max}
          onChange={(e) => change({ ...value, max: e.target.value })}
        />
        <small>
          Viewing the file counts as a download. The same browser counts once an hour for each
          version.
        </small>
      </label>
    </>
  )
}

export default function ReviewLinks({ session, entry, item, notify, changed }: Props) {
  const { api, scope } = session
  const [links, setLinks] = useState<ManagedLink[]>()
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [policy, setPolicy] = useState('Only this version')
  const [comments, allowComments] = useState(false)
  const [asks, askForAnswer] = useState(false)
  const [expiry, setExpiry] = useState('7 days')
  const [limits, setLimits] = useState(none)
  const [editing, edit] = useState<{ id: string; limits: Limits; dropPassword: boolean }>()
  const mode = reviewChoices[policy as keyof typeof reviewChoices]
  const current = versionNumber(item)
  const pinned = pinnedNumber(item)

  // The page being withdrawn ends some links on the server, so read them again when it changes.
  const load = useCallback(async () => {
    try {
      setLinks(await api.reviewLinks(scope, entry.id))
      setStale(false)
      return true
    } catch (e) {
      setError((e as Error).message)
      setStale(true)
      return false
    }
  }, [api, scope, entry.id])
  useEffect(() => {
    void load()
  }, [load, item.publicId, item.link])
  // The list could not be read: read it again by itself once DonLoft answers.
  useEffect(() => {
    if (!stale) return
    const again = () => void load().then((ok) => ok && setError(''))
    const timer = setInterval(again, 10_000)
    window.addEventListener('online', again)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', again)
    }
  }, [stale, load])

  async function act(run: () => Promise<unknown>, message: string) {
    setBusy(true)
    setError('')
    try {
      await run()
      notify(message)
      await load()
      changed()
      return true
    } catch (e) {
      setError((e as Error).message)
      // The change may have arrived although its answer was lost, so show how things really are.
      if (noAnswer(e) && (await load())) {
        setError('DonLoft did not answer at first. This list now shows how things are.')
        changed()
      }
      return false
    } finally {
      setBusy(false)
    }
  }
  async function create(e: React.FormEvent) {
    e.preventDefault()
    const made = await act(
      () =>
        api.addReviewLink(scope, entry.id, {
          mode,
          days: parseInt(expiry),
          ...(mode === 'pinned' ? { comments } : {}),
          ...(asks ? { answers: true } : {}),
          ...(limits.label.trim() ? { label: limits.label.trim() } : {}),
          ...(limits.password ? { password: limits.password } : {}),
          ...(limits.max ? { maxDownloads: Number(limits.max) } : {}),
        }),
      'Created review link',
    )
    if (made) {
      setLimits(none)
      allowComments(false)
      askForAnswer(false)
    }
  }
  const answers = useCallback(() => api.answers(scope, entry.id), [api, scope, entry.id])
  async function save(e: React.FormEvent, was: ManagedLink) {
    e.preventDefault()
    if (!editing) return
    const { label, password, max } = editing.limits
    const saved = await act(
      () =>
        api.changeReviewLink(scope, entry.id, was.id, {
          label: label.trim(),
          ...(editing.dropPassword ? { password: null } : password ? { password } : {}),
          maxDownloads: max ? Number(max) : null,
        }),
      'Changed the review link',
    )
    if (saved) edit(undefined)
  }
  const shows = (l: ManagedLink) =>
    l.mode === 'pinned'
      ? 'Version ' + (versionNumber(item, l.versionId ?? '') || '?') + ' only'
      : l.mode === 'approved'
        ? 'Follows published versions'
        : 'Follows edits, drafts included'

  return (
    <section aria-label="Review links">
      <h3>
        <Link2 /> Review links
      </h3>
      <p>Anyone with a review link can view and download the file without an account.</p>
      {error && (
        <p role="alert" className="error">
          {error}
          {stale && links && ' This list may be out of date.'}
        </p>
      )}
      {links?.map((l) => {
        const name = l.label || 'Review link'
        const full = !!l.maxDownloads && l.downloads >= l.maxDownloads
        return (
          <article className="dl-review-link" key={l.id} aria-label={name}>
            <div className="dl-access-row">
              <strong>{name}</strong>
              <button
                className="dl-revoke"
                disabled={busy}
                aria-label={'Withdraw ' + (l.label ? 'the link for ' + l.label : 'this link')}
                onClick={() =>
                  act(() => api.endReviewLink(scope, entry.id, l.id), 'Withdrew the review link')
                }
              >
                Withdraw
              </button>
            </div>
            <p>
              {shows(l)}
              {l.comments && ' · Comments on'}
              {l.answers && ' · Asks for approval'}
              {l.hasPassword && (
                <>
                  {' · '}
                  <LockKeyhole size={13} aria-hidden="true" /> Password
                </>
              )}
            </p>
            {l.name !== item.name && l.mode !== 'approved' && <p>Reviewers see “{l.name}”.</p>}
            <p>
              {l.maxDownloads
                ? `${l.downloads.toLocaleString(undefined)} of ${times(l.maxDownloads)} used`
                : l.downloads
                  ? times(l.downloads)
                  : 'Not downloaded yet'}
              {l.lastDownloadAt && ' · Last on ' + dateTime(Date.parse(l.lastDownloadAt))}
            </p>
            {full && (
              <p>
                <strong>Limit reached.</strong> Nobody new can open it. Raise the limit to let more
                people in.
              </p>
            )}
            <div className="dl-expires">Expires {dateTime(Date.parse(l.expiresAt))}</div>
            <LocalLink token={l.token} />
            <a className="textbtn" href={'#receipt/link/' + entry.id + '/' + l.id}>
              Receipt{l.label && ' for ' + l.label}
            </a>
            {editing?.id === l.id ? (
              <form className="dl-link-limits" onSubmit={(e) => save(e, l)}>
                <LimitFields
                  value={editing.limits}
                  hasPassword={l.hasPassword}
                  change={(limits) => edit({ ...editing, limits, dropPassword: false })}
                />
                {l.hasPassword && (
                  <label className="confirm">
                    <input
                      type="checkbox"
                      checked={editing.dropPassword}
                      onChange={(e) =>
                        edit({
                          ...editing,
                          dropPassword: e.target.checked,
                          limits: { ...editing.limits, password: '' },
                        })
                      }
                    />
                    <span>Remove the password</span>
                  </label>
                )}
                <div className="dl-access-row">
                  <button type="button" className="btn" onClick={() => edit(undefined)}>
                    Cancel
                  </button>
                  <button className="btn primary" disabled={busy}>
                    Save changes
                  </button>
                </div>
              </form>
            ) : (
              <button
                className="btn"
                disabled={busy}
                aria-label={'Change password or limit of ' + name}
                onClick={() =>
                  edit({
                    id: l.id,
                    dropPassword: false,
                    limits: {
                      label: l.label ?? '',
                      password: '',
                      max: l.maxDownloads ? String(l.maxDownloads) : '',
                    },
                  })
                }
              >
                Change password or limit
              </button>
            )}
          </article>
        )
      })}
      <p>
        <a className="textbtn" href={'#receipt/link/' + entry.id}>
          Receipts of all links, ended ones too
        </a>
      </p>
      <ClientAnswers load={answers} current={entry.versionId} refresh={links} />
      <form onSubmit={create} aria-label="New review link">
        <div className="dl-review-pick">
          <Choice
            label="Review version"
            value={policy}
            onChange={(p) => {
              setPolicy(p)
              allowComments(false)
            }}
            options={Object.keys(reviewChoices)}
          />
          <p aria-live="polite">
            {mode === 'pinned'
              ? 'Share v' + current + ' for viewing or download. Future edits stay private.'
              : mode === 'latest'
                ? 'Share v' + current + ' and all future edits, including unpublished drafts.'
                : pinned
                  ? 'Share the published version (v' +
                    pinned +
                    '). Updates follow your public page. Unpublishing ends this review.'
                  : 'Publish a version first. Only updates to that public page will reach reviewers.'}
          </p>
        </div>
        {mode === 'pinned' && <ReviewPermission checked={comments} change={allowComments} />}
        <AskForAnswer checked={asks} change={askForAnswer} />
        <details className="dl-link-limits">
          <summary>Note, password and download limit</summary>
          <LimitFields value={limits} change={setLimits} />
        </details>
        <div className="dl-access-row dl-create-link">
          <Choice
            value={expiry}
            onChange={setExpiry}
            options={['1 day', '7 days', '30 days']}
            label="Expires in"
          />
          <button className="btn primary" disabled={busy || (mode === 'approved' && !pinned)}>
            <Link2 />
            {links?.length ? 'Create another link' : 'Create link'}
          </button>
        </div>
      </form>
    </section>
  )
}
