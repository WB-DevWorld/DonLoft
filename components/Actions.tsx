import { liveReview } from '../lib/access'
import {
  audience,
  clearAccess,
  hasHandoff,
  isPeer,
  pinnedNumber,
  purposes,
  revokeHandoff,
} from '../lib/usage'
import type { Peer } from '../lib/usage'
import './access-v2.css'
import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Globe2,
  Link2,
  LockKeyhole,
  Trash2,
  UsersRound,
  LayoutGrid,
  FolderOpen,
  ImagePlus,
  ShieldCheck,
  Info,
  ExternalLink,
  Box,
  BookOpen,
  ScanText,
  Layers3,
} from 'lucide-react'
import { Modal, Choice, FolderArt, TypeIcon } from './Visual'
import { Item, latest, uid, bytes, stamp, Grant } from '../lib/types'
import { ancestry, colors, descendants, label } from '../lib/model'
export type Action =
  | 'new'
  | 'rename'
  | 'move'
  | 'copy'
  | 'share'
  | 'publish'
  | 'peer'
  | 'purge'
  | 'details'
  | 'trash'
type Props = {
  mode: Action
  all: Item[]
  chosen: Item[]
  close: () => void
  apply: (value: string, extra?: string) => void
  patch: (props: Partial<Item>, msg: string) => boolean | void
  preferredApp?: string
}
const icons = {
  MindMesh: ScanText,
  ResearchFlow: BookOpen,
  POII: Layers3,
  'AIM PIM': Box,
  Records: FolderOpen,
  Matlao: ImagePlus,
}
export const peers = (Object.keys(purposes) as Peer[]).map((name) => ({
  name,
  text: purposes[name],
  icon: icons[name],
}))
export function Actions({ mode, all, chosen, close, apply, patch, preferredApp }: Props) {
  const x = chosen[0],
    v = x && latest(x)
  const [value, set] = useState(
    mode === 'rename' ? x.name : mode === 'details' ? x.tags?.join(', ') || '' : '',
  )
  const [color, setColor] = useState(x?.color || colors[0]),
    [app, setApp] = useState(isPeer(preferredApp) ? preferredApp : ''),
    [consent, approve] = useState(''),
    [msg, say] = useState('')
  const appScope = app && v && x ? [x.space, x.id, v.id, app].join('/') : ''
  const alreadyUsed = !!(app && x && hasHandoff(x, app))
  const text = chosen.length === 1 ? x.name : chosen.length + ' items'
  const heading = {
    new: 'New folder',
    rename: 'Rename',
    move: 'Move to',
    copy: 'Copy to',
    share: 'Manage access',
    publish: 'Public access',
    peer: 'Use in another app',
    purge: 'Delete forever?',
    details: 'Details',
    trash: 'Move to Trash?',
  }[mode]
  const form = (children: React.ReactNode, button: string, disabled = false, danger = false) => (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        try {
          if (mode === 'peer' && (!appScope || appScope !== consent || alreadyUsed)) return
          apply(value, mode === 'peer' ? app : color)
        } catch (e) {
          say((e as Error).message)
        }
      }}
    >
      {children}
      {msg && (
        <p role="alert" className="error">
          {msg}
        </p>
      )}
      <footer>
        <button type="button" className="btn" onClick={close}>
          Cancel
        </button>
        <button disabled={disabled} className={'btn ' + (danger ? 'danger' : 'primary')}>
          {button}
        </button>
      </footer>
    </form>
  )
  const accessMode = mode === 'share' || mode === 'publish' || mode === 'peer'
  if (accessMode && (!x || x.trash || x.from || !v || x.folder)) {
    return (
      <Modal title="File unavailable" close={close}>
        <p>Open an available file you own in Private to manage access.</p>
        <footer>
          <button className="btn" onClick={close}>
            Close
          </button>
        </footer>
      </Modal>
    )
  }
  const affected =
    mode === 'trash' || mode === 'purge'
      ? descendants(
          all.filter((item) => !!item.trash === (mode === 'purge')),
          chosen.map((item) => item.id),
        )
      : []
  const affectedVersions = affected.reduce((sum, item) => sum + item.versions.length, 0)
  const affectedAccess = affected.filter((item) => audience(item).length > 0).length
  const block =
    mode === 'move' || mode === 'copy'
      ? descendants(
          all,
          chosen.map((x) => x.id),
        ).map((y) => y.id)
      : []
  const dest = block.length ? all.filter((y) => y.folder && !y.trash && !block.includes(y.id)) : []
  return (
    <Modal title={heading} close={close} wide={accessMode}>
      {accessMode ? (
        <div className="dl-access-file">
          <span>
            <TypeIcon x={x} />
          </span>
          <div>
            <strong>{x.name}</strong>
            <small>
              {label(x.space)} · Version {x.versions.length} · {bytes(v!.size)}
            </small>
          </div>
        </div>
      ) : (
        mode !== 'new' && <p className="context">{text}</p>
      )}
      {(mode === 'new' || mode === 'rename') &&
        form(
          <>
            <label className="field">
              Name
              <input
                autoFocus
                placeholder={mode === 'new' ? 'Untitled folder' : 'Name'}
                value={value}
                maxLength={255}
                onFocus={(e) =>
                  e.target.setSelectionRange(
                    0,
                    !x?.folder && value.lastIndexOf('.') > 0 ? value.lastIndexOf('.') : value.length,
                  )
                }
                onChange={(e) => {
                  set(e.target.value)
                  say('')
                }}
              />
            </label>
            {(mode === 'new' || x.folder) && (
              <div className="swatches">
                {colors.map((c, i) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={['Blue', 'Gold', 'Violet', 'Teal', 'Pink'][i]}
                    aria-pressed={color === c}
                    style={{ background: c }}
                    onClick={() => setColor(c)}
                  >
                    {color === c && <Check />}
                  </button>
                ))}
              </div>
            )}
          </>,
          mode === 'new' ? 'Create folder' : 'Save',
          !value.trim(),
        )}
      {block.length > 0 &&
        form(
          <div className="picker">
            {[null, ...dest].map((y) => (
              <button
                key={y?.id || 'root'}
                type="button"
                aria-pressed={value === (y?.id || '')}
                className={value === (y?.id || '') ? 'picked' : ''}
                onClick={() => set(y?.id || '')}
              >
                {y ? <FolderArt color={y.color} /> : <LockKeyhole />}
                <span>
                  {y
                    ? ancestry(all, y.id)
                        .map((f) => f.name)
                        .join(' / ')
                    : 'Private'}
                </span>
                {value === (y?.id || '') && <Check />}
              </button>
            ))}
          </div>,
          mode === 'copy' ? 'Copy here' : 'Move here',
          mode === 'move' && chosen.every((y) => y.parent === (value || null)),
        )}
      {mode === 'trash' &&
        form(
          <div className="dl-access-impact">
            {affected.length > chosen.length && (
              <p>
                Includes {affected.length - chosen.length} nested{' '}
                {affected.length - chosen.length === 1 ? 'item' : 'items'}.
              </p>
            )}
            {affectedAccess > 0 && (
              <p>
                <strong>
                  {affectedAccess} {affectedAccess === 1 ? 'file has' : 'files have'} active access.
                </strong>{' '}
                Moving to Trash removes invitations, links, publications and app previews. People keep
                any copies they downloaded.
              </p>
            )}
            <p>
              You can restore these items from Trash. Restored files stay private. You’ll need to pin
              them again for offline access.
            </p>
          </div>,
          'Move to Trash',
          false,
          true,
        )}
      {mode === 'purge' &&
        form(
          <div className="dl-access-impact">
            <p>
              This permanently removes {affected.length} {affected.length === 1 ? 'item' : 'items'}
              {affectedVersions
                ? ' and ' +
                  affectedVersions +
                  (affectedVersions === 1 ? ' saved version' : ' saved versions')
                : ''}{' '}
              from this browser, including any files inside selected folders. You cannot undo this.
            </p>
            <p>Separate copies and previous downloads remain.</p>
          </div>,
          'Delete forever',
          false,
          true,
        )}
      {(mode === 'share' || mode === 'publish') && (
        <AccessInspector
          key={mode + x.id}
          item={x}
          publishOnly={mode === 'publish'}
          patch={patch}
          close={close}
        />
      )}
      {mode === 'peer' &&
        form(
          <div className="dl-access dl-access-peer">
            <h3>Choose a destination</h3>
            <div className="dl-peer-grid">
              {peers.map(({ name, text, icon: I }) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={app === name}
                  onClick={() => {
                    if (app !== name) approve('')
                    setApp(name)
                    say('')
                  }}
                >
                  <I size={20} />
                  <span>
                    <strong>{name}</strong>
                    <small>{text}</small>
                  </span>
                  {name === app && <Check size={16} />}
                </button>
              ))}
            </div>
            <div className="dl-access-note">
              <Info size={17} />
              <span>Local preview. No file is sent, no AI runs and no credits are used.</span>
            </div>
            {alreadyUsed ? (
              <p role="status">
                {app} already has a preview for version {x.versions.length}. Revoke it in Manage access.
              </p>
            ) : (
              isPeer(app) && (
                <>
                  <div className="dl-grant-scope">
                    <strong>
                      {app} · {purposes[app]}
                    </strong>
                    <p>
                      Only version {x.versions.length} in {label(x.space)}. Future edits are excluded.
                      Revoke this preview in Manage access.
                    </p>
                  </div>
                  <label className="confirm">
                    <input
                      type="checkbox"
                      required
                      checked={consent === appScope}
                      onChange={(e) => approve(e.target.checked ? appScope : '')}
                    />
                    <span>Allow {app} to use this version for this purpose.</span>
                  </label>
                </>
              )
            )}
          </div>,
          'Simulate handoff',
          !appScope || appScope !== consent || alreadyUsed,
        )}
      {mode === 'details' &&
        form(
          <>
            <div className="details dl-access-details">
              {[
                [
                  'Location',
                  [label(x.space), ...ancestry(all, x.parent).map((f) => f.name)].join(' / '),
                ],
                ['Modified', stamp(x.date)],
                ['Size', v ? bytes(v.size) : descendants(all, [x.id]).length - 1 + ' items'],
                ['Owner', x.from || (x.space === 'personal' ? 'You' : label(x.space))],
                ...(!x.folder && !x.from
                  ? [
                      [
                        'People',
                        x.grants?.map((g) => g.email + ' · ' + g.role).join(', ') || 'Owner only',
                      ],
                      [
                        'Review link',
                        liveReview(x)
                          ? 'Latest version until ' + dateTime(x.expires!)
                          : x.link
                            ? 'Expired'
                            : 'Off',
                      ],
                      [
                        'Publication',
                        pinnedNumber(x)
                          ? 'Pinned to v' + pinnedNumber(x) + ' · Latest v' + x.versions.length
                          : x.publicId
                            ? 'Unavailable'
                            : 'Off',
                      ],
                      ['App previews', x.apps?.join(' / ') || 'None'],
                      ['Versions', String(x.versions.length)],
                    ]
                  : []),
              ].map(([k, t]) => (
                <div key={k}>
                  <span>{k}</span>
                  {t}
                </div>
              ))}
            </div>
            <label className="field">
              Tags
              <input
                value={value}
                onChange={(e) => set(e.target.value)}
                placeholder="Separate tags with commas"
              />
            </label>
          </>,
          'Save tags',
        )}
    </Modal>
  )
}
function dateTime(t: number) {
  return new Date(t).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}

function LocalLink({ token, published = false }: { token: string; published?: boolean }) {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle')
  useEffect(() => {
    if (state !== 'copied') return
    const timer = setTimeout(() => setState('idle'), 2500)
    return () => clearTimeout(timer)
  }, [state])
  const url = location.origin + location.pathname + (published ? '#public/' : '#review/') + token
  return (
    <>
      <div className="dl-link-controls">
        <a target="_blank" href={url} rel="noreferrer">
          <ExternalLink size={16} />
          Open preview
        </a>
        <button
          className="btn"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url)
              setState('copied')
            } catch {
              setState('manual')
            }
          }}
        >
          {state === 'copied' ? <Check /> : <Copy />}
          <span aria-live="polite">{state === 'copied' ? 'Copied' : 'Copy link'}</span>
        </button>
      </div>
      {state === 'manual' && (
        <label className="field dl-manual-link">
          Select and copy the local link
          <input readOnly autoFocus value={url} onFocus={(e) => e.target.select()} />
        </label>
      )}
    </>
  )
}

function AccessInspector({
  item: x,
  publishOnly,
  patch,
  close,
}: Pick<Props, 'patch' | 'close'> & { item: Item; publishOnly: boolean }) {
  const shared = x.grants || []
  const current = x.versions.length
  const pinned = pinnedNumber(x)
  const [address, setAddress] = useState('')
  const [role, setRole] = useState('Viewer')
  const [expiry, setExpiry] = useState('7 days')
  const [error, fail] = useState('')
  const [feedback, say] = useState('')
  const [confirm, setConfirm] = useState('')
  const scope = JSON.stringify([x.id, x.grants, x.link, x.publicId, x.publishedVersion, x.apps])
  const routes = audience(x)
  const review = liveReview(x)
  const done = useRef<HTMLButtonElement>(null)
  const makePrivate = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const openCheck = !publishOnly && routes.length > 0 && confirm === scope
  useEffect(() => {
    if (openCheck) cancel.current?.focus()
  }, [openCheck])
  function update(next: Partial<Item>, message: string) {
    setConfirm('')
    fail('')
    if (patch(next, message) === false) {
      say('Unable to save. Reopen the file and try again.')
      return false
    }
    say(message)
    // Revocation and publication can remove the control the keyboard user just activated.
    requestAnimationFrame(() => {
      if (done.current && !done.current.closest('dialog')?.contains(document.activeElement))
        done.current.focus()
    })
    return true
  }
  function addPerson(e: React.FormEvent) {
    e.preventDefault()
    const email = address.trim().toLowerCase()
    if (shared.some((g) => g.email.toLowerCase() === email)) {
      fail('Already added. Change their role below.')
      return
    }
    if (
      update(
        { grants: [...shared, { email, role: role as Grant['role'] }] },
        'Added ' + email + ' as ' + role.toLowerCase(),
      )
    )
      setAddress('')
  }
  return (
    <div className="dl-access">
      <div className="dl-access-note">
        <ShieldCheck size={18} />
        <span>Local preview. No invitations are sent. Links work only in this browser profile.</span>
      </div>
      {!publishOnly && (
        <>
          <section aria-label="People with access">
            <h3>
              <UsersRound /> People with access
            </h3>
            <form className="dl-invite" onSubmit={addPerson}>
              <input
                type="email"
                required
                placeholder="Email address"
                aria-label="Email address"
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value)
                  fail('')
                }}
              />
              <Choice
                value={role}
                onChange={setRole}
                label="Permission"
                options={['Viewer', 'Editor']}
              />
              <button className="btn primary" disabled={!address.trim()}>
                Add
              </button>
            </form>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <div className="dl-person dl-owner">
              <img className="avatar" src="/media/emmanuel.jpg" alt="" />
              <span className="grow">{x.space === 'personal' ? 'Emmanuel (you)' : 'CETECH'}</span>
              <span className="muted">Owner</span>
            </div>
            {shared.map((g) => (
              <div className="dl-person" key={g.email}>
                <span className="dl-initial" aria-hidden="true">
                  {g.email.slice(0, 1).toUpperCase()}
                </span>
                <span className="grow">{g.email}</span>
                <Choice
                  label={'Role for ' + g.email}
                  value={g.role}
                  onChange={(r) =>
                    update(
                      { grants: shared.map((y) => (y === g ? { ...y, role: r as Grant['role'] } : y)) },
                      'Updated access for ' + g.email,
                    )
                  }
                  options={['Viewer', 'Editor']}
                />
                <button
                  className="dl-revoke"
                  aria-label={'Remove ' + g.email}
                  title={'Remove ' + g.email}
                  onClick={() =>
                    update({ grants: shared.filter((y) => y !== g) }, 'Removed access for ' + g.email)
                  }
                >
                  <Trash2 size={16} />
                  Remove
                </button>
              </div>
            ))}
          </section>

          <section aria-label="Review link">
            <div className="dl-access-row">
              <h3>
                <Link2 /> Review link
              </h3>
              {review && (
                <button
                  className="dl-revoke"
                  onClick={() => update({ link: undefined, expires: undefined }, 'Revoked review link')}
                >
                  Revoke link
                </button>
              )}
            </div>
            <p>The link opens the latest version for viewing or download and follows future edits.</p>
            {review ? (
              <>
                <div className="dl-expires">Expires {dateTime(x.expires!)}</div>
                <LocalLink key={x.link} token={x.link!} />
              </>
            ) : (
              <>
                {x.link && <p>The previous link expired. A new link will have a different address.</p>}
                <div className="dl-access-row dl-create-link">
                  <Choice
                    value={expiry}
                    onChange={setExpiry}
                    options={['1 day', '7 days', '30 days']}
                    label="Expires in"
                  />
                  <button
                    className="btn"
                    onClick={() =>
                      update(
                        { link: uid(), expires: Date.now() + parseInt(expiry) * 86400000 },
                        'Created review link',
                      )
                    }
                  >
                    <Link2 />
                    Create link
                  </button>
                </div>
              </>
            )}
          </section>
        </>
      )}
      <section aria-label="Public page">
        <div className="dl-access-row">
          <h3>
            <Globe2 />
            Public page
          </h3>
          {x.publicId && (
            <button
              className="dl-revoke"
              onClick={() =>
                update({ publicId: undefined, publishedVersion: undefined }, 'Unpublished ' + x.name)
              }
            >
              Unpublish
            </button>
          )}
        </div>
        {x.publicId ? (
          pinned ? (
            <>
              <p>
                <strong>Pinned to version {pinned}.</strong>{' '}
                {pinned === current
                  ? 'Future edits stay off this page until you publish them.'
                  : 'The latest version is ' +
                    current +
                    '. This link still opens version ' +
                    pinned +
                    '.'}
              </p>
              <LocalLink key={x.publicId} published token={x.publicId} />
            </>
          ) : (
            <p>The pinned version is missing. The page is unavailable.</p>
          )
        ) : (
          <p>
            {publishOnly
              ? 'Publish version ' +
                current +
                ' to a fixed download page. Future edits stay off the page until you publish them.'
              : 'Unpublished. Use Publish in the file menu to pin one version.'}
          </p>
        )}
        {publishOnly && !!x.publicId && pinned !== current && (
          <p>Publishing again will update this same page for everyone with the link.</p>
        )}
      </section>

      {!publishOnly && !!x.apps?.length && (
        <section aria-label="App access">
          <h3>
            <LayoutGrid /> App access
          </h3>
          {x.apps.map((entry, i) => {
            const [name, purpose] = entry.split(' · ')
            return (
              <div key={entry + i} className="dl-access-row dl-used-app">
                <div className="grow">
                  <strong>{name}</strong>
                  {purpose && <small>{purpose}</small>}
                </div>
                <button
                  className="dl-revoke"
                  aria-label={'Revoke ' + name}
                  onClick={() => update(revokeHandoff(x, entry), 'Revoked ' + name + ' preview')}
                >
                  Revoke
                </button>
              </div>
            )
          })}
        </section>
      )}
      <p className="dl-keep">Removing access does not delete copies already downloaded.</p>
      {feedback && (
        <p className="dl-access-feedback" role="status">
          {feedback}
        </p>
      )}
      {openCheck ? (
        <div className="dl-privacy-check">
          <strong>Remove all access?</strong>
          <p>{routes.join(' · ')}</p>
          <p>
            This revokes every invitation, link, publication and app preview for this file. Your versions
            stay in Private.
          </p>
          <footer>
            <button
              ref={cancel}
              className="btn"
              onClick={() => {
                setConfirm('')
                requestAnimationFrame(() => makePrivate.current?.focus())
              }}
            >
              Cancel
            </button>
            <button
              className="btn danger"
              onClick={() => update(clearAccess(), 'Removed all access to ' + x.name)}
            >
              Remove all
            </button>
          </footer>
        </div>
      ) : (
        <footer>
          {!publishOnly && routes.length > 0 && (
            <button ref={makePrivate} className="dl-private" onClick={() => setConfirm(scope)}>
              <LockKeyhole size={16} />
              Make private
            </button>
          )}
          <button ref={done} className="btn" onClick={close}>
            Done
          </button>
          {publishOnly && pinned !== current && (
            <button
              className="btn primary"
              onClick={() =>
                update(
                  { publicId: x.publicId || uid(), publishedVersion: latest(x)!.id },
                  'Published version ' + current + ' of ' + x.name,
                )
              }
            >
              Publish v{current}
            </button>
          )}
        </footer>
      )}
    </div>
  )
}
