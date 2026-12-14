import { liveReview, sharedByMe } from '../lib/access'
import { useState } from 'react'
import {
  Check,
  Copy,
  Globe2,
  Link2,
  LockKeyhole,
  Trash2,
  UserRound,
  ExternalLink,
  Box,
  BookOpen,
  ScanText,
  Layers3,
} from 'lucide-react'
import { Modal, Choice, FolderArt } from './Visual'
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
  patch: (props: Partial<Item>, msg: string) => void
}
export const peers = [
  { name: 'MindMesh', text: 'Suggest a summary with AI', icon: ScanText },
  { name: 'ResearchFlow', text: 'Add as a source for a project', icon: BookOpen },
  { name: 'POII', text: 'Reference evidence for a decision', icon: Layers3 },
  { name: 'AIM PIM', text: 'Attach to a product record', icon: Box },
]
export function Actions({ mode, all, chosen, close, apply, patch }: Props) {
  const x = chosen[0],
    v = x && latest(x)
  const [value, set] = useState(
    mode === 'rename' ? x.name : mode === 'details' ? x.tags?.join(', ') || '' : '',
  )
  const [color, setColor] = useState(x?.color || colors[0]),
    [role, setRole] = useState('Viewer'),
    [expiry, setExpiry] = useState('7 days'),
    [app, setApp] = useState(''),
    [msg, say] = useState('')
  const text = chosen.length === 1 ? x.name : chosen.length + ' items'
  const heading = {
    new: 'New folder',
    rename: 'Rename',
    move: 'Move to',
    copy: 'Copy to',
    share: 'Share',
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
  const share = (id: string, pub = false) => {
    const url = location.origin + location.pathname + (pub ? '#public/' : '#review/') + id
    return (
      <div className="link-actions">
        <a target="_blank" href={url} rel="noreferrer">
          <ExternalLink size={17} />
          Open preview
        </a>
        <button
          className="btn"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url)
              say('Local link copied')
            } catch {
              say(url)
            }
          }}
        >
          <Copy />
          Copy link
        </button>
      </div>
    )
  }
  const shared = x?.grants || []
  const block =
    mode === 'move' || mode === 'copy'
      ? descendants(
          all,
          chosen.map((x) => x.id),
        ).map((y) => y.id)
      : []
  const dest = block.length ? all.filter((y) => y.folder && !y.trash && !block.includes(y.id)) : []
  return (
    <Modal title={heading} close={close}>
      {mode !== 'new' && <p className="context">{text}</p>}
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
          <p>
            All links and sharing permissions will be removed. You can restore the contents from Trash.
          </p>,
          'Move to Trash',
          false,
          true,
        )}
      {mode === 'purge' &&
        form(
          <p>
            The selected contents and all their versions will be permanently removed from this browser.
          </p>,
          'Delete forever',
          false,
          true,
        )}
      {mode === 'share' && (
        <>
          <p className="hint">
            Local preview only. Invitations stay here and links work only in this browser profile.
          </p>
          <form
            className="grant"
            onSubmit={(e) => {
              e.preventDefault()
              const email = value.trim().toLowerCase()
              if (shared.some((g) => g.email === email)) {
                say('Already added. Change their role below.')
                return
              }
              patch({ grants: [...shared, { email, role: role as Grant['role'] }] }, 'Added ' + email)
              set('')
              say('')
            }}
          >
            <input
              required
              type="email"
              placeholder="Email address"
              aria-label="Email address"
              value={value}
              onChange={(e) => set(e.target.value)}
            />
            <Choice value={role} onChange={setRole} label="Permission" options={['Viewer', 'Editor']} />
            <button className="btn primary">Add</button>
          </form>
          <h3>People with access</h3>
          <div className="row">
            <img className="avatar" src="/media/emmanuel.jpg" alt="" />
            Emmanuel (you)<span className="push muted">Owner</span>
          </div>
          {shared.map((g) => (
            <div className="row" key={g.email}>
              <UserRound />
              <span className="grow">{g.email}</span>
              <Choice
                label={'Role for ' + g.email}
                value={g.role}
                onChange={(r) =>
                  patch(
                    { grants: shared.map((y) => (y === g ? { ...y, role: r as Grant['role'] } : y)) },
                    'Updated access',
                  )
                }
                options={['Viewer', 'Editor']}
              />
              <button
                className="icon"
                aria-label={'Remove ' + g.email}
                onClick={() => patch({ grants: shared.filter((y) => y !== g) }, 'Removed access')}
              >
                <Trash2 />
              </button>
            </div>
          ))}
          <hr />
          <h3>Review link</h3>
          <p>View and download the latest version.</p>
          {x.link && x.expires && liveReview(x) ? (
            <>
              <div className="row">
                <Link2 />
                Expires {stamp(x.expires)}
                <button
                  className="textbtn push"
                  onClick={() => {
                    patch({ link: undefined, expires: undefined }, 'Revoked link')
                    say('Link revoked')
                  }}
                >
                  Revoke link
                </button>
              </div>
              {share(x.link)}
            </>
          ) : (
            <div className="row">
              <Choice
                value={expiry}
                label="Expires in"
                options={['1 day', '7 days', '30 days']}
                onChange={setExpiry}
              />
              <button
                className="btn primary push"
                onClick={() => {
                  patch(
                    { link: uid(), expires: Date.now() + parseInt(expiry) * 86400000 },
                    'Created review link',
                  )
                  say('')
                }}
              >
                <Link2 />
                Create link
              </button>
            </div>
          )}
          {msg && <p aria-live="polite">{msg}</p>}
          <footer>
            <button className="btn" onClick={close}>
              Done
            </button>
          </footer>
        </>
      )}
      {mode === 'publish' && (
        <>
          <p className="hint">Public access is simulated in this browser. No file leaves this device.</p>
          <p>
            Pin a specific version to a download page. Future edits stay private until you publish them.
          </p>
          {x.publicId ? (
            <>
              <div className="row">
                <Globe2 />
                Published version {x.versions.findIndex((y) => y.id === x.publishedVersion) + 1}
                <button
                  className="textbtn push"
                  onClick={() => {
                    patch({ publicId: undefined, publishedVersion: undefined }, 'Unpublished ' + x.name)
                    say('')
                  }}
                >
                  Unpublish
                </button>
              </div>
              {share(x.publicId, true)}
            </>
          ) : (
            <p>Currently unpublished</p>
          )}
          {msg && <p>{msg}</p>}
          <footer>
            <button className="btn" onClick={close}>
              Done
            </button>
            {x.publishedVersion !== v?.id && (
              <button
                className="btn primary"
                onClick={() =>
                  patch(
                    { publicId: x.publicId || uid(), publishedVersion: v?.id },
                    'Published version of ' + x.name,
                  )
                }
              >
                Publish v{x.versions.length}
              </button>
            )}
          </footer>
        </>
      )}
      {mode === 'peer' &&
        form(
          <>
            <p className="hint">
              Simulate a handoff of version {x.versions.length}. No data is sent, no AI runs and no
              credits are used.
            </p>
            <div className="picker">
              {peers.map(({ name, text, icon: I }) => (
                <button
                  key={name}
                  type="button"
                  className={app === name ? 'picked' : ''}
                  onClick={() => setApp(name)}
                >
                  <I />
                  <span>
                    <b>{name}</b>
                    <small>{text}</small>
                  </span>
                  {name === app && <Check />}
                </button>
              ))}
            </div>
            <label className="confirm">
              <input type="checkbox" required />I agree to use this version for the selected purpose.
            </label>
          </>,
          'Simulate handoff',
          !app,
        )}
      {mode === 'details' &&
        form(
          <>
            <div className="details">
              {[
                [
                  'Location',
                  [label(x.space), ...ancestry(all, x.parent).map((f) => f.name)].join(' / '),
                ],
                ['Modified', stamp(x.date)],
                ['Size', v ? bytes(v.size) : descendants(all, [x.id]).length - 1 + ' items'],
                [
                  'Access',
                  x.from
                    ? 'From ' + x.from
                    : x.publicId
                      ? 'Public'
                      : sharedByMe(x)
                        ? 'Shared'
                        : 'Private',
                ],
                ['Versions', String(x.versions.length)],
                ['App previews', x.apps?.join(', ') || 'None'],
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
