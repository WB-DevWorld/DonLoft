'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Download,
  ExternalLink,
  Eye,
  FilePenLine,
  Globe2,
  Images,
  Link2,
  LockKeyhole,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { Item, Space, bytes, latest, stamp, uid } from '../lib/types'
import { category, label } from '../lib/model'
import { sourceLine } from '../lib/about'
import { download } from '../lib/download'
import {
  Collection,
  Edition,
  Pin,
  eligible,
  galleryFor,
  pinnedItems,
  withdraw,
  writeEdition,
} from '../lib/collections'
import { Logo, Modal, smallSample, Thumb, TypeIcon } from './Visual'
import Preview from './Preview'
import { connected, publicAddress, type RemoteSession } from '../lib/remote'
import PageSettings from './PageSettings'
import './collections.css'
import { ReportLink } from './Report'

type Props = {
  items: Item[]
  space: Space
  collections: Collection[]
  save: (all: Collection[], message: string) => boolean
  notify: (message: string) => void
  /** Connected mode: the workspace on the server. */
  session?: RemoteSession | null
  /** A change is on its way to the server: what it makes has no address yet. */
  saving?: boolean
}
type Edit = { id: string; value: Edition; initial?: Collection }
const count = (n: number) => n + ' file' + (n === 1 ? '' : 's')
const pinned = (x: Item, versionId = latest(x)!.id): Pin => ({
  itemId: x.id,
  versionId,
  name: x.name,
})
const link = (token: string) =>
  connected ? publicAddress(token) : location.origin + location.pathname + '#gallery/' + token
const noop = () => {}

function Mosaic({ files }: { files: Item[] }) {
  return (
    <div className={'dlc-cover dlc-size' + Math.min(files.length, 3)}>
      {files.length === 0 && <Images size={34} />}
      {files.slice(0, 3).map((x) => (
        <div className="dlc-photo" key={x.id}>
          <Thumb x={x} />
        </div>
      ))}
    </div>
  )
}

function Display({
  title,
  description,
  files,
  standalone,
}: {
  title: string
  description: string
  files: Item[]
  standalone?: boolean
}) {
  const Heading = standalone ? 'h1' : 'h2'
  const [view, setView] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const visible = files.find((x) => latest(x)?.id === view)
  const [filter, setFilter] = useState('All')
  const types = ['All', ...new Set(files.map(category))]
  const active = types.includes(filter) ? filter : 'All'
  const selection = files.filter((x) => active === 'All' || category(x) === active)
  return (
    <div className="dlc-display">
      <div className="dlc-caption">
        <small>
          <Images size={17} /> {count(files.length)}
        </small>
        <Heading>{title || 'Untitled collection'}</Heading>
        {description && <p>{description}</p>}
        {files.length > 1 && (
          <button
            className="btn"
            disabled={busy}
            onClick={async () => {
              setError('')
              setBusy(true)
              try {
                // Only the recipient projection goes into the ZIP. Keep duplicate basenames distinct.
                const numbered = files.map((x, i) => ({
                  ...x,
                  name: String(i + 1).padStart(2, '0') + '-' + x.name,
                }))
                await download(numbered, numbered)
              } catch {
                setError(
                  'Could not build this ZIP. For large sets or missing data, download files separately.',
                )
              } finally {
                setBusy(false)
              }
            }}
          >
            <Download /> {busy ? 'Preparing ZIP…' : 'Download all'}
          </button>
        )}
        {error && (
          <p className="red" role="alert">
            {error}
          </p>
        )}
      </div>
      {types.length > 2 && (
        <div className="dlc-types">
          {types.map((t) => (
            <button key={t} aria-pressed={active === t} onClick={() => setFilter(t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      <div className="dlc-cards">
        {selection.map((x) => (
          <article key={x.id}>
            <button
              className="dlc-photo"
              aria-label={'Preview ' + x.name}
              onClick={() => setView(latest(x)!.id)}
            >
              <Thumb x={x} />
            </button>
            <div className="dlc-card-line">
              <TypeIcon x={x} />
              <button className="dlc-file" onClick={() => setView(latest(x)!.id)}>
                <span>{x.name}</span>
                <small>{bytes(latest(x)!.size)}</small>
              </button>
              <button
                className="icon"
                aria-label={'Download ' + x.name}
                onClick={async () => {
                  setError('')
                  try {
                    await download([x], [x])
                  } catch {
                    setError(
                      'Could not download ' +
                        x.name +
                        (connected ? '. Try again.' : ' from this browser.'),
                    )
                  }
                }}
              >
                <Download />
              </button>
            </div>
            {sourceLine(latest(x)?.about) && (
              <p className="dlc-source">{sourceLine(latest(x)?.about)}</p>
            )}
          </article>
        ))}
      </div>
      {visible && (
        <Preview
          item={visible}
          readOnly
          notify={setError}
          onClose={() => setView('')}
          onRestore={noop}
          onPeer={noop}
          onShare={noop}
          onUpload={noop}
          onStar={noop}
        />
      )}
    </div>
  )
}

export function Gallery({
  items,
  collections,
  token,
  go,
}: Pick<Props, 'items' | 'collections'> & { token: string; go: (dest: string) => void }) {
  const published = galleryFor(collections, items, token)
  return (
    <main className="dlc-gallery">
      <header>
        <button aria-label="DonLoft home" onClick={() => go('welcome')}>
          <Logo />
        </button>
        <small>
          <Globe2 size={16} /> {connected ? 'Shared collection' : 'Collection preview'}
        </small>
      </header>
      {published ? (
        <Display standalone key={token} {...published} />
      ) : (
        <div className="dlc-caption">
          <LockKeyhole size={30} />
          <h1>Collection unavailable</h1>
          <p>
            {connected
              ? 'This collection may have been withdrawn, or the link is mistyped.'
              : 'This collection may have been withdrawn. Preview links only work in the browser profile that created them.'}
          </p>
          <button className="btn" onClick={() => go('welcome')}>
            Go to DonLoft
          </button>
        </div>
      )}
      {published && (
        <footer>
          {connected
            ? 'Shared with DonLoft. The owner can withdraw this link at any time.'
            : 'This gallery is a local preview. Files can be downloaded in this browser profile.'}
          {connected && (
            <ReportLink
              what="collection"
              path={'gallery/' + token}
              files={published.files.map((f) => ({ versionId: f.versions[0]!.id, name: f.name }))}
            />
          )}
        </footer>
      )}
    </main>
  )
}

export function Collections({ items, space, collections, save, notify, saving, session }: Props) {
  const [editing, edit] = useState<Edit>()
  const [query, search] = useState('')
  const [error, setError] = useState('')
  const [preview, showPreview] = useState(false)
  const [confirm, ask] = useState<{ item: Collection; action: 'withdraw' | 'delete' | 'link' }>()
  const saved = collections
    .filter((c) => c.space === space)
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const available = items.filter((x) => eligible(x, space))
  const original = editing?.initial
  const draft = editing?.value
  const input = useRef<HTMLInputElement>(null)
  const fileRefs = useRef<HTMLDivElement>(null)
  const conflict = (c: Collection) =>
    JSON.stringify(c) !== JSON.stringify(saved.find((current) => current.id === c.id))
  const stale = !!original && conflict(original)
  // A link just made gets its real address from the server: follow it. Other questions are only
  // still valid while the collection is as it was when they were asked.
  const linked =
    confirm?.action === 'link' ? saved.find((c) => c.id === confirm.item.id && c.published) : null
  const confirmed = linked
    ? { item: linked, action: 'link' as const }
    : confirm && confirm.action !== 'link' && !conflict(confirm.item)
      ? confirm
      : undefined
  useEffect(() => {
    if (!preview && editing) {
      window.scrollTo(0, 0)
      input.current?.focus({ preventScroll: true })
    }
  }, [editing?.id, preview])
  const change = (fields: Partial<Edition>) => {
    if (!editing) return
    setError('')
    edit({ ...editing, value: { ...editing.value, ...fields } })
  }
  const begin = (c?: Collection) => {
    const source = c?.draft || c?.published
    edit({
      id: c?.id || uid(),
      initial: c,
      value: {
        title: source?.title || '',
        description: source?.description || '',
        pins: source?.pins || [],
      },
    })
    showPreview(false)
    search('')
    setError('')
  }
  const end = () => {
    window.scrollTo(0, 0)
    edit(undefined)
    setError('')
    showPreview(false)
  }
  const commit = (publish: boolean) => {
    if (!editing || stale) return
    try {
      const c = writeEdition(editing.id, space, editing.value, items, publish, original)
      const all = [c, ...collections.filter((x) => x.id !== c.id || x.space !== space)]
      if (
        save(all, (publish ? 'Published collection ' : 'Saved draft ') + editing.value.title.trim())
      ) {
        end()
        if (publish) ask({ item: c, action: 'link' })
      } else
        setError(
          connected
            ? 'Could not save your changes. Check your connection and try again.'
            : 'Changes could not be saved. Check this browser’s storage and retry.',
        )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Review your selection.')
    }
  }
  const permissions = (action: 'withdraw' | 'delete', item: Collection) => {
    if (conflict(item)) return
    const rest = collections.filter((c) => c.id !== item.id || c.space !== space)
    const all = action === 'withdraw' ? [withdraw(item), ...rest] : rest
    if (
      save(
        all,
        (action === 'withdraw' ? 'Withdrew collection ' : 'Deleted draft ') +
          (item.published || item.draft)?.title,
      )
    )
      ask(undefined)
  }
  if (editing && draft) {
    const files = pinnedItems(draft.pins, space, available)
    const missing = files.length !== draft.pins.length
    const folderNames = new Map(items.filter((x) => x.folder).map((x) => [x.id, x.name]))
    const chosenIds = new Set(draft.pins.map((pin) => pin.itemId))
    const filtered = available.filter((x) =>
      x.name.toLowerCase().includes(query.trim().toLowerCase()),
    )
    const ready = !!draft.title.trim() && !!draft.pins.length && !missing && !stale
    // Beside a button that cannot be pressed stands what it waits for.
    const lacks = missing
      ? 'Remove the files that are no longer available. Then you can save or publish.'
      : !draft.title.trim() && !draft.pins.length
        ? 'Add a title to save a draft. To publish, choose files too.'
        : !draft.title.trim()
          ? 'Add a title to save or publish.'
          : !draft.pins.length
            ? 'Choose at least one file to publish.'
            : ''
    const remove = (id: string) => change({ pins: draft.pins.filter((p) => p.itemId !== id) })
    const move = (i: number, direction: number) => {
      const pins = draft.pins.slice()
      pins.splice(i + direction, 0, ...pins.splice(i, 1))
      change({ pins })
    }
    return (
      <section className="dlc-wrap">
        <div className="dlc-tools dlc-stick">
          <button className="textbtn" onClick={() => (preview ? showPreview(false) : end())}>
            <ArrowLeft size={17} />
            {preview ? 'Back to editor' : 'Cancel changes'}
          </button>
          <div className="dlc-actions">
            <button
              className="btn"
              disabled={!draft.title.trim() || missing || stale}
              onClick={() => commit(false)}
            >
              Save draft
            </button>
            {preview ? (
              <button className="btn primary" disabled={!ready} onClick={() => commit(true)}>
                <Globe2 />
                {original?.published ? 'Publish changes' : 'Publish collection'}
              </button>
            ) : (
              <button
                className="btn primary"
                disabled={!ready}
                onClick={() => {
                  showPreview(true)
                  window.scrollTo(0, 0)
                }}
              >
                <Eye />
                Review & publish
              </button>
            )}
          </div>
        </div>
        {error && (
          <p className="red" role="alert">
            {error}
          </p>
        )}
        {!stale && !preview && lacks && <p role="status">{lacks}</p>}
        {stale ? (
          <p role="alert">
            This collection changed in another tab. Cancel changes and reopen the collection.
          </p>
        ) : preview ? (
          <>
            <div className="dlc-callout">
              <Globe2 size={20} />
              <div>
                <b>Check the recipient view</b>
                <p>
                  {original?.published ? 'Publishing will update the existing link. ' : ''}
                  {connected
                    ? 'Anyone with this link can preview and download these versions, without signing in. Future edits stay private until you publish them.'
                    : 'Anyone with this link in this browser profile can preview and download these versions. Future edits stay private. Nothing goes online.'}
                </p>
              </div>
            </div>
            <Display
              files={files}
              title={draft.title.trim()}
              description={draft.description.trim()}
            />
          </>
        ) : (
          <div className="dlc-editor">
            <div className="dlc-details">
              <h2>{original ? 'Edit collection' : 'New collection'}</h2>
              <small>
                {label(space)} ·{' '}
                {original?.published
                  ? 'The link stays unchanged until you publish again.'
                  : 'Only you can see this draft.'}
              </small>
              <label>
                Collection title
                <input
                  ref={input}
                  value={draft.title}
                  maxLength={80}
                  placeholder="Summer lookbook"
                  onChange={(e) => change({ title: e.target.value })}
                />
              </label>
              <label>
                Description <small>(optional)</small>
                <textarea
                  rows={2}
                  maxLength={420}
                  placeholder="Introduce your collection"
                  value={draft.description}
                  onChange={(e) => change({ description: e.target.value })}
                />
              </label>
              <h3>
                Selected files · <span aria-live="polite">{draft.pins.length}</span>
              </h3>
              {draft.pins.length === 0 ? (
                <div className="dlc-empty-selection">
                  <Images size={24} />
                  <p>Choose files from Private. Their order and versions are yours to set.</p>
                  <button
                    className="textbtn"
                    onClick={() => fileRefs.current?.querySelector('input')?.focus()}
                  >
                    Browse files
                  </button>
                </div>
              ) : (
                draft.pins.map((pin, i) => {
                  const x = available.find((y) => y.id === pin.itemId),
                    f = files.find((y) => y.id === pin.itemId)
                  return (
                    <div key={pin.itemId} className="dlc-selected">
                      <div className="dlc-photo">{f ? <Thumb x={f} /> : <LockKeyhole />}</div>
                      <div className="dlc-pin">
                        <strong title={pin.name}>{pin.name}</strong>
                        {!f || !x ? (
                          <small className="red">Unavailable · Remove file</small>
                        ) : x.versions.length === 1 ? (
                          <small>Version 1</small>
                        ) : (
                          <select
                            aria-label={'Version of ' + pin.name}
                            value={pin.versionId}
                            onChange={(e) =>
                              change({
                                pins: draft.pins.map((p) =>
                                  p === pin ? { ...p, versionId: e.target.value } : p,
                                ),
                              })
                            }
                          >
                            {x.versions.map((v, j) => (
                              <option key={v.id} value={v.id}>
                                Version {j + 1} · {stamp(v.date)}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                      <div className="dlc-move">
                        <button
                          className="icon"
                          aria-label={'Move up ' + pin.name}
                          disabled={i === 0}
                          onClick={() => move(i, -1)}
                        >
                          <ArrowUp />
                        </button>
                        <button
                          className="icon"
                          aria-label={'Move down ' + pin.name}
                          disabled={i === draft.pins.length - 1}
                          onClick={() => move(i, 1)}
                        >
                          <ArrowDown />
                        </button>
                        <button
                          className="icon"
                          aria-label={'Remove ' + pin.name}
                          onClick={() => remove(pin.itemId)}
                        >
                          <X />
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
            <div className="dlc-picker" ref={fileRefs}>
              <h2>Choose from Private</h2>
              <small>Only files you own in {label(space)} appear here.</small>
              <div className="dlc-search">
                <Search size={18} />
                <input
                  type="search"
                  placeholder="Find files by name"
                  aria-label="Find files by name"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </div>
              {!filtered.length && (
                <p>{available.length ? 'No matching files.' : 'Add your first file to Private.'}</p>
              )}
              <div className="dlc-grid">
                {filtered.map((x) => {
                  const chosen = chosenIds.has(x.id)
                  return (
                    <button
                      key={x.id}
                      aria-label={'Select ' + x.name}
                      aria-pressed={chosen}
                      onClick={() =>
                        chosen ? remove(x.id) : change({ pins: [...draft.pins, pinned(x)] })
                      }
                    >
                      <div className="dlc-photo">
                        <Thumb x={x} />
                        <i>{chosen ? <Check size={15} /> : <Plus size={15} />}</i>
                      </div>
                      <strong title={x.name}>{x.name}</strong>
                      <small>
                        {(x.parent && folderNames.get(x.parent)) || 'Private'} · v
                        {x.versions.length}
                      </small>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )}
      </section>
    )
  }
  return (
    <section className="dlc-wrap">
      <div className="dlc-tools">
        <p>Put files from Private together on one page. Publish it when you’re ready.</p>
        {saved.length > 0 && (
          <button className="btn primary" onClick={() => begin()}>
            <Plus />
            New collection
          </button>
        )}
      </div>
      {!saved.length ? (
        <div className="dlc-start">
          <div>
            <small>
              <Images size={17} /> {label(space)} collections
            </small>
            <h2>One link for the whole set.</h2>
            <p>
              Choose photos, documents or clips and the exact version of each. See the page as your
              visitors will before you publish it, and withdraw the link whenever you need.
            </p>
            <button className="btn primary" onClick={() => begin()}>
              <Plus />
              New collection
            </button>
          </div>
          <div className="dlc-stack" aria-hidden="true">
            {['studio', 'coast', 'hills'].map((k) => (
              <img key={k} src={smallSample('/media/' + k + '.jpg')} alt="" />
            ))}
          </div>
        </div>
      ) : (
        <div className="dlc-list">
          {saved.map((c) => {
            const e = c.draft || c.published!
            const token = c.published?.token
            return (
              <article key={c.id}>
                <Mosaic files={pinnedItems(e.pins, space, available)} />
                <div className="dlc-info">
                  <small>
                    {token ? <Globe2 size={15} /> : <FilePenLine size={15} />}
                    {token ? (c.draft ? 'Published · Draft changes' : 'Published') : 'Draft'}
                  </small>
                  <h2>{e.title}</h2>
                  <p>
                    {count(e.pins.length)} · Updated {stamp(c.updatedAt)}
                  </p>
                  {token && c.draft && (
                    <small>
                      Link still shows “{c.published?.title}” · {count(c.published!.pins.length)}
                    </small>
                  )}
                  <div className="dlc-actions">
                    <button className="btn" onClick={() => begin(c)}>
                      <FilePenLine />
                      Edit
                    </button>
                    {token ? (
                      <>
                        <button className="btn" onClick={() => ask({ item: c, action: 'link' })}>
                          <Link2 />
                          Link
                        </button>
                        <button
                          className="red"
                          onClick={() => ask({ item: c, action: 'withdraw' })}
                        >
                          Withdraw
                        </button>
                      </>
                    ) : (
                      <button
                        className="icon red"
                        aria-label={'Delete draft ' + e.title}
                        onClick={() => ask({ item: c, action: 'delete' })}
                      >
                        <Trash2 />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
      <p className="dlc-local">
        <LockKeyhole size={16} />{' '}
        {connected
          ? 'Collection links work for anyone who has them, without signing in. Withdraw a link to stop it.'
          : 'Preview links work only in this browser profile. Nothing is published on the internet.'}
      </p>
      {confirmed && (
        <Modal
          title={
            confirmed.action === 'withdraw'
              ? 'Withdraw collection?'
              : confirmed.action === 'delete'
                ? 'Delete draft?'
                : 'Collection link'
          }
          close={() => {
            ask(undefined)
            setError('')
          }}
        >
          {confirmed.action === 'link' && saving ? (
            <p role="status">Getting the link…</p>
          ) : confirmed.action === 'link' && confirmed.item.published ? (
            <>
              <p>
                Anyone with this link{connected ? '' : ' in this browser profile'} can preview and
                download {count(confirmed.item.published.pins.length)} in “
                {confirmed.item.published.title}”.
              </p>
              <input
                className="dlc-link"
                aria-label="Collection link"
                readOnly
                value={link(confirmed.item.published.token)}
                onFocus={(e) => e.target.select()}
              />
              <div className="dlc-actions">
                <a
                  className="btn"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={link(confirmed.item.published.token)}
                >
                  <ExternalLink />
                  Open gallery
                </a>
                <button
                  className="btn primary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(link(confirmed.item.published!.token))
                      ask(undefined)
                      notify('Collection link copied')
                    } catch {
                      document.querySelector<HTMLInputElement>('.dlc-link')?.select()
                      setError('Use Copy on the selected link.')
                    }
                  }}
                >
                  <Link2 />
                  Copy link
                </button>
              </div>
              {error && <p role="alert">{error}</p>}
              {session && (
                <PageSettings
                  session={session}
                  token={confirmed.item.published.token}
                  name={confirmed.item.published.title}
                  notify={notify}
                />
              )}
            </>
          ) : (
            <>
              <p>
                {confirmed.action === 'withdraw'
                  ? 'The current link will stop working. You’ll keep a draft and all originals. Existing downloaded copies stay with their recipients.'
                  : 'This removes the draft. The files in Private stay where they are.'}
              </p>
              <footer>
                <button className="btn" onClick={() => ask(undefined)}>
                  Cancel
                </button>
                <button
                  className="btn danger"
                  onClick={() =>
                    permissions(
                      confirmed.action === 'delete' ? 'delete' : 'withdraw',
                      confirmed.item,
                    )
                  }
                >
                  {confirmed.action === 'withdraw' ? 'Withdraw link' : 'Delete draft'}
                </button>
              </footer>
            </>
          )}
        </Modal>
      )}
    </section>
  )
}
