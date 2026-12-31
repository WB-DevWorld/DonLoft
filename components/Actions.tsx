import ReviewPermission from './ReviewPermission'
import { createReview, endReview, liveReview, reviewLabel } from '../lib/access'
import { type Collection, collectionUses } from '../lib/collections'
import {
  audience,
  appUses,
  handoffPatch,
  targets,
  clearAccess,
  hasHandoff,
  isPeer,
  pinnedNumber,
  purposes,
  revokeHandoff,
} from '../lib/usage'
import { peers } from './peers'
import { connected, publicAddress, type Op } from '../lib/remote'
import {
  clearAccessIntent,
  endHandoffIntent,
  endReviewIntent,
  publishIntent,
  reviewIntent,
  unpublishIntent,
} from '../lib/intents'
import { Records } from './AppsPage'
import { markOf } from '../lib/sensitive'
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
  ShieldCheck,
  Info,
  ExternalLink,
  Layers3,
} from 'lucide-react'
import { Modal, Choice, FolderArt, TypeIcon } from './Visual'
import { Item, latest, uid, bytes, stamp, versionNumber, Grant } from '../lib/types'
import { ancestry, colors, descendants, label, ownerOf } from '../lib/model'
import { logoLoss } from '../lib/logos'
export type Action =
  | 'new'
  | 'rename'
  | 'move'
  | 'copy'
  | 'send'
  | 'invite'
  | 'share'
  | 'publish'
  | 'peer'
  | 'purge'
  | 'details'
  | 'trash'
  | 'sensitive'
  | 'department'
type Props = {
  mode: Action
  all: Item[]
  chosen: Item[]
  close: () => void
  apply: (value: string, extra?: string) => void
  /** Save a change to the file. `intents` names the server commands it means. */
  patch: (props: Partial<Item>, msg: string, intents?: Op[]) => boolean | void
  /** A change is on its way to the server. */
  saving: boolean
  /** What went wrong with the latest change once the server has answered, or ''. */
  settled: () => Promise<string>
  preferredApp?: string
  collections?: Collection[]
  /** Connected mode: the server's people panel, in place of the local one. */
  people?: React.ReactNode
  /** Connected mode: the file's review links on the server, in place of the local one. */
  links?: React.ReactNode
  /** Connected mode: links with several files that hold it. */
  sent?: React.ReactNode
  /** Connected mode: the other ways to send it, above the public page. */
  ways?: React.ReactNode
  /** Connected mode: how the file's public page is found and shown. */
  page?: React.ReactNode
}
export function Actions({
  mode,
  all,
  chosen,
  close,
  apply,
  patch,
  saving,
  settled,
  preferredApp,
  collections = [],
  people,
  links,
  sent,
  ways,
  page,
}: Props) {
  const x = chosen[0],
    v = x && latest(x)
  const [value, set] = useState(
    mode === 'rename' ? x.name : mode === 'details' ? x.tags?.join(', ') || '' : '',
  )
  const [color, setColor] = useState(x?.color || colors[0]),
    [app, setApp] = useState(isPeer(preferredApp) ? preferredApp : ''),
    [target, setTarget] = useState(isPeer(preferredApp) ? targets[preferredApp] : ''),
    [term, setTerm] = useState('7 days'),
    [consent, approve] = useState(''),
    [msg, say] = useState('')
  const appScope =
    isPeer(app) && v && x && target.trim()
      ? JSON.stringify([x.space, x.id, v.id, app, target.trim(), term, purposes[app]])
      : ''
  const alreadyUsed = !!(app && x && hasHandoff(x, app, target))
  const text = chosen.length === 1 ? x.name : chosen.length + ' items'
  const heading = {
    new: 'New folder',
    rename: 'Rename',
    move: 'Move to',
    copy: 'Copy to',
    send: 'Send',
    invite: 'Send',
    share: 'Manage access',
    publish: ways ? 'Send' : x?.publicId ? 'Manage publication' : 'Publish',
    peer: 'Use in another app',
    purge: 'Delete forever?',
    details: 'Details',
    trash: 'Move to Trash?',
    sensitive: 'Sensitive document',
    department: 'Department',
  }[mode]
  const form = (children: React.ReactNode, button: string, disabled = false, danger = false) => (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        try {
          if (mode === 'peer') {
            if (!appScope || appScope !== consent || alreadyUsed) return
            if (
              patch(
                handoffPatch(x, app, target, parseInt(term)),
                'Simulated ' +
                  app +
                  ' handoff · ' +
                  target.trim() +
                  ' · ' +
                  x.name +
                  ' v' +
                  x.versions.length,
              ) === false
            ) {
              say('Could not save this handoff. Check local storage and try again.')
              return
            }
            close()
            return
          }
          apply(value, color)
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
  if (accessMode && (!x || x.trash || x.from || (x.folder ? mode !== 'share' || !connected : !v))) {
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
  const logos = affected.reduce((n, item) => n + (item.logos ?? 0), 0)
  const kept = affected.filter((item) => item.kept)
  const affectedVersions = affected.reduce((sum, item) => sum + item.versions.length, 0)
  const affectedAccess = affected.filter(
    (item) => audience(item).length > 0 || collectionUses(collections, item.id).length > 0,
  ).length
  // Real apps that can still download something here. The preview's pretend ones are counted above.
  const appsUsing = affected.flatMap((file) =>
    appUses(file)
      .filter((use) => use.live && use.status === 'Active')
      .map((use) => ({ file, use })),
  )
  const block =
    mode === 'move' || mode === 'copy'
      ? descendants(
          all,
          chosen.map((x) => x.id),
        ).map((y) => y.id)
      : []
  /** Moving to where everything is already. */
  const nowhere = mode === 'move' && chosen.every((y) => y.parent === (value || null))
  const dest = block.length
    ? all.filter((y) => y.folder && !y.trash && y.edit !== false && !block.includes(y.id))
    : []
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
              {label(x.space)} ·{' '}
              {v ? 'Version ' + versionNumber(x) + ' · ' + bytes(v.size) : 'Folder'}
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
                required
                pattern=".*\S.*"
                placeholder={mode === 'new' ? 'Untitled folder' : 'Name'}
                value={value}
                maxLength={255}
                onFocus={(e) =>
                  e.target.setSelectionRange(
                    0,
                    !x?.folder && value.lastIndexOf('.') > 0
                      ? value.lastIndexOf('.')
                      : value.length,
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
        )}
      {block.length > 0 &&
        form(
          <>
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
            </div>
            {nowhere && (
              <p role="status">
                {chosen.length === 1 ? 'It is' : 'They are'} here already. Choose another folder.
              </p>
            )}
          </>,
          mode === 'copy' ? 'Copy here' : 'Move here',
          nowhere,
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
                Moving to Trash removes invitations, links, publications, collection entries and app
                previews. People keep any copies they downloaded.
              </p>
            )}
            {logos > 0 && <p>{logoLoss(logos)}</p>}
            {appsUsing.length > 0 && (
              <>
                <p>
                  <strong>
                    {appsUsing.length === 1 ? 'An app still uses' : 'Apps still use'} what you are
                    deleting.
                  </strong>{' '}
                  They won’t be able to download it any more, even if you restore it:
                </p>
                <ul>
                  {appsUsing.slice(0, 5).map(({ file, use }) => (
                    <li key={use.id}>
                      {use.app}: {file.name}
                      {use.records && (
                        <>
                          , used for <Records of={use.records} />
                        </>
                      )}
                    </li>
                  ))}
                </ul>
                {appsUsing.length > 5 && <p>And {appsUsing.length - 5} more.</p>}
              </>
            )}
            <p>
              You can restore these items from Trash. Restored files are private until you share
              them again. If you kept them offline, make them available offline again.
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
              {connected ? 'from DonLoft' : 'from this browser'}, including any files inside
              selected folders. You cannot undo this.
            </p>
            <p>Separate copies and previous downloads remain.</p>
            {kept.length > 0 && (
              <p>
                <strong>
                  {kept.length === 1
                    ? '“' + kept[0].name + '” must be kept'
                    : kept.length + ' of these files must be kept'}
                  {kept.length === 1 && typeof kept[0].kept === 'number'
                    ? ' until ' + dateTime(kept[0].kept)
                    : ''}
                  .
                </strong>{' '}
                Until then it can stay in Trash, but it can’t be deleted forever.
              </p>
            )}
          </div>,
          'Delete forever',
          kept.length > 0,
          true,
        )}
      {mode === 'publish' && ways}
      {(mode === 'share' || mode === 'publish') && (
        <AccessInspector
          key={mode + x.id}
          item={x}
          collections={collections}
          publishOnly={mode === 'publish'}
          patch={patch}
          saving={saving}
          settled={settled}
          close={close}
          people={people}
          links={links}
          sent={sent}
          page={page}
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
                    if (app !== name) {
                      approve('')
                      setTarget(targets[name])
                    }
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
            {isPeer(app) && (
              <div className="dl-peer-target">
                <label className="field">
                  Destination name
                  <input
                    type="text"
                    required
                    autoComplete="off"
                    maxLength={80}
                    placeholder={targets[app]}
                    value={target}
                    onChange={(e) => {
                      setTarget(e.target.value)
                      approve('')
                      say('')
                    }}
                  />
                </label>
                <div className="field">
                  Expires in
                  <Choice
                    label="App access expires in"
                    value={term}
                    onChange={(choice) => {
                      setTerm(choice)
                      approve('')
                    }}
                    options={['1 day', '7 days', '30 days', '90 days']}
                  />
                </div>
              </div>
            )}
            {alreadyUsed ? (
              <p role="status">
                This destination already uses version {x.versions.length}. Choose another
                destination or stop the current use in Manage access.
              </p>
            ) : (
              isPeer(app) && (
                <>
                  <div className="dl-grant-scope">
                    <strong>
                      {app} · {purposes[app]}
                    </strong>
                    <p>
                      {target.trim() || 'Enter a destination'} · {label(x.space)} · v
                      {x.versions.length} only · {term}. Future edits are excluded. Stop it in
                      Manage access.
                    </p>
                  </div>
                  <label className="confirm">
                    <input
                      type="checkbox"
                      required
                      disabled={!appScope}
                      checked={!!appScope && consent === appScope}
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
                ['Owner', x.space === 'personal' && !x.from ? 'You' : ownerOf(x)],
                ...(x.sensitive ? [['Sensitive', markOf(x)]] : []),
                ...(x.kept
                  ? [
                      [
                        'Must be kept',
                        x.kept === 'open' ? 'Until further notice' : 'Until ' + dateTime(x.kept),
                      ],
                    ]
                  : []),
                ...(!x.folder && !x.from
                  ? [
                      [
                        'People',
                        x.grants?.map((g) => g.email + ' · ' + g.role).join(', ') ||
                          (x.space === 'personal' ? 'Owner only' : 'Workspace members only'),
                      ],
                      [
                        'Review link',
                        liveReview(x)
                          ? reviewLabel(x) + ' until ' + dateTime(x.expires!)
                          : x.link
                            ? Number(x.expires) <= Date.now()
                              ? 'Expired'
                              : 'Unavailable'
                            : 'Off',
                      ],
                      [
                        'Publication',
                        pinnedNumber(x)
                          ? 'Pinned to v' + pinnedNumber(x) + ' · Latest v' + versionNumber(x)
                          : x.publicId
                            ? 'Unavailable'
                            : 'Off',
                      ],
                      [
                        'App access',
                        appUses(x)
                          .map(
                            (a) =>
                              (a.live ? `${a.app} v${a.revision}` : a.entry) + ' · ' + a.status,
                          )
                          .join(' / ') || 'None',
                      ],
                      [
                        'Collections',
                        collectionUses(collections, x.id)
                          .map((a) => a.title)
                          .join(', ') || 'None',
                      ],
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
export function dateTime(t: number) {
  return new Date(t).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  })
}

export function LocalLink({
  token,
  published = false,
  at = 'review',
}: {
  token: string
  published?: boolean
  /** The page that opens it. */
  at?: 'review' | 'client'
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle')
  useEffect(() => {
    if (state !== 'copied') return
    const timer = setTimeout(() => setState('idle'), 2500)
    return () => clearTimeout(timer)
  }, [state])
  const url =
    connected && published
      ? publicAddress(token)
      : location.origin + location.pathname + (published ? '#public/' : '#' + at + '/') + token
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
          Select and copy the{connected ? '' : ' local'} link
          <input readOnly autoFocus value={url} onFocus={(e) => e.target.select()} />
        </label>
      )}
    </>
  )
}

export const reviewChoices = {
  'Only this version': 'pinned',
  'Follow edits': 'latest',
  'Follow published versions': 'approved',
} as const

function AccessInspector({
  collections,
  item: x,
  publishOnly,
  patch,
  saving,
  settled,
  close,
  people,
  links,
  sent,
  page,
}: Pick<Props, 'patch' | 'saving' | 'settled' | 'close' | 'people' | 'links' | 'sent' | 'page'> & {
  item: Item
  publishOnly: boolean
  collections: Collection[]
}) {
  const shared = x.grants || []
  const current = versionNumber(x)
  const pinned = pinnedNumber(x)
  const renamed = Boolean(x.publicId && x.publishedName && x.publishedName !== x.name)
  const [address, setAddress] = useState('')
  const [role, setRole] = useState('Viewer')
  const [expiry, setExpiry] = useState('7 days')
  const [comments, allowComments] = useState(false)
  const [policy, changePolicy] = useState('Only this version')
  const selectedMode = reviewChoices[policy as keyof typeof reviewChoices]
  const publishedUses = collectionUses(
    collections.filter((c) => c.space === x.space),
    x.id,
  )
  const grants = appUses(x)
  const pinnedReview = versionNumber(x, x.reviewVersion ?? '')
  const [error, fail] = useState('')
  const [feedback, say] = useState('')
  const [confirm, setConfirm] = useState('')
  const scope = JSON.stringify([
    x.id,
    x.grants,
    x.link,
    x.publicId,
    x.publishedVersion,
    x.apps,
    publishedUses,
  ])
  const routes = audience(x)
  if (publishedUses.length)
    routes.push(
      publishedUses.length + (publishedUses.length === 1 ? ' collection' : ' collections'),
    )
  const review = liveReview(x)
  const done = useRef<HTMLButtonElement>(null)
  const makePrivate = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const openCheck = !publishOnly && routes.length > 0 && confirm === scope
  useEffect(() => {
    if (openCheck) cancel.current?.focus()
  }, [openCheck])
  function update(next: Partial<Item>, message: string, intents?: Op[]) {
    setConfirm('')
    fail('')
    if (patch(next, message, intents) === false) {
      say('Unable to save. Reopen the file and try again.')
      return false
    }
    // On a server the change is only true once the server has agreed. The message at the bottom of
    // the dialog then says so, or says why not.
    if (connected) {
      say('Saving…')
      void settled().then(() => say(''))
    } else say(message)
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
      {people === undefined && !connected && (
        <div className="dl-access-note">
          <ShieldCheck size={18} />
          <span>
            Local preview. No invitations are sent. Links work only in this browser profile.
          </span>
        </div>
      )}
      {!publishOnly && (
        <>
          {people}
          {people === undefined && (
            <section aria-label="People with access">
              <h3>
                <UsersRound /> People with access
              </h3>
              <p>Viewers can read and download. Editors can also add versions.</p>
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
                        {
                          grants: shared.map((y) =>
                            y === g ? { ...y, role: r as Grant['role'] } : y,
                          ),
                        },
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
                      update(
                        { grants: shared.filter((y) => y !== g) },
                        'Removed access for ' + g.email,
                      )
                    }
                  >
                    <Trash2 size={16} />
                    Remove
                  </button>
                </div>
              ))}
            </section>
          )}

          {!x.folder && !x.sensitive && sent}
          {!x.folder && !x.sensitive && links}
          {!x.folder && x.sensitive && (
            <section aria-label="Links">
              <h3>
                <Link2 /> Links and public page
              </h3>
              <p>
                {markOf(x)}. Files like this can’t have a link that anyone can open, or a public
                page.
              </p>
            </section>
          )}
          {!x.folder && !x.sensitive && links === undefined && (
            <section aria-label="Review link">
              <div className="dl-access-row">
                <h3>
                  <Link2 /> Review link
                </h3>
                {!!x.link && (
                  <button
                    className="dl-revoke"
                    onClick={() =>
                      update(endReview(), 'Withdrew the review link', endReviewIntent(x))
                    }
                  >
                    {review ? 'Withdraw link' : 'Clear link'}
                  </button>
                )}
              </div>
              {review ? (
                <>
                  <p>
                    <strong>{reviewLabel(x)}</strong> ·{' '}
                    {x.reviewMode === 'pinned'
                      ? 'Version ' + pinnedReview + ' only. Future edits stay private.'
                      : x.reviewMode === 'approved'
                        ? 'Currently v' +
                          pinned +
                          '. Changes when you update the publication. Unpublishing ends this review.'
                        : 'Currently v' +
                          current +
                          '. All future edits, including drafts, are visible.'}
                  </p>
                  {x.reviewMode !== 'approved' && x.reviewName && x.reviewName !== x.name && (
                    <p>Reviewers see “{x.reviewName}”.</p>
                  )}
                  <p>
                    {x.reviewRoom && x.reviewMode === 'pinned'
                      ? 'Comments enabled. Each new link starts a separate discussion.'
                      : 'Viewing and download only.'}
                  </p>
                  <div className="dl-expires">Expires {dateTime(x.expires!)}</div>
                  {saving ? <p>Getting the link…</p> : <LocalLink key={x.link} token={x.link!} />}
                </>
              ) : (
                <>
                  {x.link && (
                    <p>
                      {Number(x.expires) <= Date.now()
                        ? 'The previous link expired.'
                        : 'The shared version is unavailable.'}{' '}
                      Creating a link replaces it.
                    </p>
                  )}
                  <div className="dl-review-pick">
                    <Choice
                      label="Review version"
                      value={policy}
                      onChange={(policy) => {
                        changePolicy(policy)
                        allowComments(false)
                      }}
                      options={Object.keys(reviewChoices)}
                    />
                    <p aria-live="polite">
                      {selectedMode === 'pinned'
                        ? 'Share v' +
                          current +
                          ' for viewing or download. Future edits stay private.'
                        : selectedMode === 'latest'
                          ? 'Share v' +
                            current +
                            ' and all future edits, including unpublished drafts.'
                          : pinned
                            ? 'Share the published version (v' +
                              pinned +
                              '). Updates follow your public page. Unpublishing ends this review.'
                            : 'Publish a version first. Only updates to that public page will reach reviewers.'}
                    </p>
                  </div>
                  {selectedMode === 'pinned' && (
                    <ReviewPermission checked={comments} change={allowComments} />
                  )}
                  <div className="dl-access-row dl-create-link">
                    <Choice
                      value={expiry}
                      onChange={setExpiry}
                      options={['1 day', '7 days', '30 days']}
                      label="Expires in"
                    />
                    <button
                      className="btn primary"
                      disabled={selectedMode === 'approved' && !pinned}
                      onClick={() => {
                        try {
                          const days = parseInt(expiry)
                          const next = createReview(x, days, selectedMode, Date.now(), comments)
                          update(
                            next,
                            'Created review link · ' + policy,
                            reviewIntent(x, next, days),
                          )
                        } catch (err) {
                          say((err as Error).message)
                        }
                      }}
                    >
                      <Link2 />
                      Create link
                    </button>
                  </div>
                </>
              )}
            </section>
          )}
        </>
      )}
      <section aria-label="Public page" hidden={x.folder || !!x.sensitive}>
        <div className="dl-access-row">
          <h3>
            <Globe2 />
            Public page
          </h3>
          {x.publicId && (
            <button
              className="dl-revoke"
              onClick={() =>
                update(
                  {
                    publicId: undefined,
                    publishedVersion: undefined,
                    publishedName: undefined,
                    // The server ends what follows the page and keeps the other review links.
                    ...(!connected && x.reviewMode === 'approved' ? endReview() : {}),
                  },
                  'Unpublished ' +
                    x.name +
                    (!connected && x.reviewMode === 'approved'
                      ? ' and ended the linked review'
                      : ''),
                  unpublishIntent(x),
                )
              }
            >
              Unpublish
            </button>
          )}
        </div>
        {connected && review && !!x.publicId && (
          <p>Unpublishing also ends review links that follow published versions.</p>
        )}
        {!connected && review && x.reviewMode === 'approved' && (
          <p>
            <strong>Unpublishing will also end the linked review.</strong>
          </p>
        )}
        {x.publicId ? (
          pinned ? (
            <>
              <p>
                <strong>Shows version {pinned}.</strong>{' '}
                {renamed && <span>Public name is “{x.publishedName}”.</span>}{' '}
                {pinned === current
                  ? 'Future edits stay off this page until you publish them.'
                  : 'The latest version is ' +
                    current +
                    '. This link still opens version ' +
                    pinned +
                    '.'}
              </p>
              {saving ? (
                <p>Getting the link…</p>
              ) : (
                <>
                  <LocalLink key={x.publicId} published token={x.publicId} />
                  {page}
                </>
              )}
            </>
          ) : (
            <p>
              The published version is missing, so the page does not open. Publish again to fix it.
            </p>
          )
        ) : (
          <p>
            {publishOnly
              ? 'Publish version ' +
                current +
                ' to a fixed download page. Future edits stay off the page until you publish them.'
              : connected
                ? 'Not published. Choose Send in the file’s menu, then Publish, to put one version on a public page.'
                : 'Not published. Choose Publish in the file’s menu to put one version on a public page.'}
          </p>
        )}
        {publishOnly && !!x.publicId && (pinned !== current || renamed) && (
          <p>Publishing again will update this same page for everyone with the link.</p>
        )}
      </section>

      {!!publishedUses.length && (
        <section aria-label="Published collections">
          <h3>
            <Layers3 /> Published collections
          </h3>
          {publishedUses.map((use) => {
            const revision = versionNumber(x, use.versionId)
            return (
              <p key={use.id}>
                <strong>{use.title}</strong> · {revision ? 'v' + revision : 'Unavailable'}
              </p>
            )
          })}
          <p>
            Each collection has its own link. Edit it in Collections to remove this file from one
            collection.
          </p>
        </section>
      )}
      {!publishOnly && !!grants.length && (
        <section aria-label="App access">
          <h3>
            <LayoutGrid /> App access
          </h3>
          {grants.map((use) => {
            const active = use.status === 'Active'
            const action = active ? 'Stop' : 'Remove'
            return (
              <div key={use.id} className="dl-access-row dl-used-app">
                <div className="grow">
                  <strong>
                    {use.app} · {use.target}
                  </strong>
                  <small>
                    {use.purpose} · v{use.revision}
                  </small>
                  <small>
                    <b className={active ? 'dl-grant-active' : ''}>{use.status}</b>
                    {use.expires > 0
                      ? ' · ' + (active ? 'Expires ' : '') + dateTime(use.expires)
                      : ''}
                  </small>
                </div>
                <button
                  className="dl-revoke"
                  aria-label={action + ' ' + use.app + ' v' + use.revision + ' · ' + use.target}
                  onClick={() =>
                    update(
                      revokeHandoff(x, use.id),
                      (active ? 'Stopped ' : 'Removed ') +
                        use.app +
                        ' v' +
                        use.revision +
                        ' · ' +
                        use.target,
                      endHandoffIntent(x, use.id),
                    )
                  }
                >
                  {action}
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
            This ends invitations, links, publications and app access for this{' '}
            {x.folder ? 'folder' : 'file'}.
            {publishedUses.length ? ' It also removes it from published collections.' : ''} Your
            versions stay in Private.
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
              onClick={() =>
                update(clearAccess(), 'Removed all access to ' + x.name, clearAccessIntent(x))
              }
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
          {publishOnly && (pinned !== current || renamed) && (
            <button
              className="btn primary"
              onClick={() =>
                update(
                  {
                    publicId: x.publicId || uid(),
                    publishedVersion: latest(x)!.id,
                    publishedName: x.name,
                  },
                  pinned === current
                    ? 'Updated public name to ' + x.name
                    : 'Published version ' + current + ' of ' + x.name,
                  publishIntent(x, latest(x)!.id),
                )
              }
            >
              {pinned === current ? 'Update public name' : 'Publish v' + current}
            </button>
          )}
        </footer>
      )}
    </div>
  )
}
