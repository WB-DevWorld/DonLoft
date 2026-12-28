import { useEffect, useState } from 'react'
import {
  CalendarDays,
  CircleCheck,
  Globe2,
  History,
  Image as Photo,
  Info,
  LayoutGrid,
  List,
  Search,
  ShieldCheck,
  Star,
  UsersRound,
  X,
  Boxes,
  Download,
  LockKeyhole,
  ScanLine,
  Upload,
} from 'lucide-react'
import { appUses, pinnedNumber } from '../lib/usage'
import { connected } from '../lib/remote'
import { liveReview, reviewLabel, sharedByMe } from '../lib/access'
import { collectionUses, type Collection } from '../lib/collections'
import { ancestry, category, label, mediaType, occupied, ownerOf } from '../lib/model'
import {
  advanceTrial,
  fitImage,
  mediaKinds,
  mediaRows,
  mediaScopes,
  mediaSorts,
  type Trial,
} from '../lib/media'
import {
  latest,
  stamp,
  bytes,
  versionNumber,
  type Item,
  type Activity,
  type Version,
} from '../lib/types'
import { getBlob, saveAs } from '../lib/blobs'
import { Thumb, Choice, Modal } from './Visual'
import './media.css'

type Props = {
  items: Item[]
  events: Activity[]
  collections: Collection[]
  open: (x: Item) => void
  inspect: (x: Item) => void
  access: (x: Item) => void
  peer: (x: Item) => void
  versions: (x: Item) => void
  go: (route: string) => void
  notify: (s: string) => void
}
const views = [
  ['Gallery', LayoutGrid],
  ['Compact', List],
  ['Timeline', CalendarDays],
] as const

export function Media({
  items,
  collections,
  open,
  inspect,
  mediaOrder,
  upload,
}: Props & { mediaOrder?: { current: string[] }; upload: () => void }) {
  const [view, layout] = useState('Gallery')
  const [query, search] = useState('')
  const [kind, filter] = useState(mediaKinds[0])
  const [scope, restrict] = useState(mediaScopes[0])
  const [sort, order] = useState(mediaSorts[0])
  const timeline = view === 'Timeline'
  const rows = mediaRows(
    items.map((file) => {
      const apps = appUses(file).filter((u) => u.status === 'Active')
      const groups = collectionUses(
        collections.filter((c) => c.space === file.space),
        file.id,
      )
      return {
        file,
        shared: sharedByMe(file),
        linked: !!apps.length,
        published: !!(pinnedNumber(file) || groups.length),
        keywords: [
          ...apps.flatMap((u) => [u.app, u.target, u.purpose]),
          ...groups.map((c) => c.title),
          ...ancestry(items, file.parent).map((x) => x.name),
        ],
      }
    }),
    query,
    kind,
    scope,
    timeline ? 'Newest' : sort,
  )

  useEffect(() => {
    if (mediaOrder) mediaOrder.current = rows.map(({ file }) => file.id)
  }, [mediaOrder, rows])
  // Nothing to filter yet: one clear next step instead of controls that do nothing.
  if (!items.some((x) => !x.folder && !x.trash && !x.from && mediaKinds.includes(category(x))))
    return (
      <div className="empty">
        <div>
          <Photo />
        </div>
        <h2>No photos, video or audio yet</h2>
        <p>Media you add to Private or its folders appears here.</p>
        <button className="btn primary" onClick={upload}>
          <Upload />
          Upload files
        </button>
      </div>
    )
  return (
    <section className="dlm" aria-label="Media library">
      <div className="dlm-controls">
        <div className="dlm-tabs">
          {mediaKinds.map((k) => (
            <button key={k} aria-pressed={k === kind} onClick={() => filter(k)}>
              {k}
            </button>
          ))}
        </div>
        <div className="dlm-layout">
          {views.map(([v, Icon]) => (
            <button
              key={v}
              aria-pressed={view === v}
              title={v}
              aria-label={v + ' view'}
              onClick={() => layout(v)}
            >
              <Icon size={18} />
            </button>
          ))}
        </div>
      </div>
      <div className="dlm-bar">
        <div className="dlm-search">
          <Search size={18} />
          <input
            aria-label="Search media"
            placeholder="Search by name, tag or app"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {query && (
            <button aria-label="Clear media search" onClick={() => search('')}>
              <X size={18} />
            </button>
          )}
        </div>
        <Choice label="Usage" options={mediaScopes} value={scope} onChange={restrict} />
        {!timeline && (
          <Choice label="Sort media" options={mediaSorts} value={sort} onChange={order} />
        )}
      </div>
      <div className="dlm-info">
        <small role="status">
          {rows.length} {rows.length === 1 ? 'file' : 'files'} in Private
          {timeline && ' · Newest first'}
        </small>
        {(query || scope !== mediaScopes[0] || kind !== mediaKinds[0]) && (
          <button
            className="textbtn"
            onClick={() => {
              search('')
              filter(mediaKinds[0])
              restrict(mediaScopes[0])
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      {!rows.length && (
        <div className="dlm-empty">
          <Photo />
          <h2>No matching media</h2>
          <p>Try another word or clear the filters.</p>
        </div>
      )}
      <div className={'dlm-grid dlm-' + view}>
        {rows.map(({ file: x, shared, linked, published }, i) => {
          const Icon = published ? Globe2 : linked ? Boxes : shared ? UsersRound : LockKeyhole
          const uses =
            [published ? 'Public' : '', linked ? 'In apps' : '', shared ? 'Shared' : '']
              .filter(Boolean)
              .join(' · ') || 'Private'
          const v = latest(x)!
          return (
            <article key={x.id}>
              {timeline && (!i || stamp(x.date) !== stamp(rows[i - 1].file.date)) && (
                <h2>{stamp(x.date)}</h2>
              )}
              <div className="dlm-tile">
                <button
                  className="dlm-open"
                  aria-label={'Preview ' + x.name}
                  onClick={() => open(x)}
                >
                  <span className="dlm-art">
                    <Thumb x={x} />
                    {x.star && <Star fill="#ffb420" size={19} />}
                  </span>
                  <span className="dlm-title">
                    <b>{x.name}</b>
                    <small>
                      {bytes(v.size)} · v{x.versions.length}
                      {x.parent &&
                        ' · ' + (items.find((f) => f.id === x.parent)?.name || 'Private')}
                    </small>
                  </span>
                </button>
                <button
                  className="dlm-inspect"
                  title="Inspect file usage"
                  onClick={() => inspect(x)}
                  aria-label={'Inspect ' + x.name + ' · ' + uses}
                >
                  <Icon size={15} />
                  <span>{uses}</span>
                  <Info size={17} />
                </button>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

type Rendered = { blob: Blob; width: number; height: number; srcWidth: number; srcHeight: number }
async function generate(v: Version, edge: number): Promise<Rendered> {
  if (v.size > 25 * 1024 * 1024)
    throw Error('Use an image smaller than 25 MB for this local preview.')
  const input = await getBlob(v.src)
  const image = await createImageBitmap(input)
  try {
    const { width, height } = fitImage(image.width, image.height, edge)
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    const ctx = c.getContext('2d')
    if (!ctx) throw Error('The browser could not create a preview.')
    ctx.drawImage(image, 0, 0, width, height)
    const blob = await new Promise<Blob>((resolve, reject) =>
      c.toBlob(
        (b) => (b ? resolve(b) : reject(Error('Unable to generate this size.'))),
        'image/webp',
        0.84,
      ),
    )
    return { blob, width, height, srcWidth: image.width, srcHeight: image.height }
  } finally {
    image.close()
  }
}

function Processing({ x }: { x: Item }) {
  const v = latest(x)!
  const canRender = ['image/jpeg', 'image/png', 'image/webp'].includes(mediaType(v.mime))
  const [busy, wait] = useState(false)
  const [error, setError] = useState('')
  const [size, resize] = useState('720 px')
  const [result, render] = useState<Rendered>()
  const [trial, transition] = useState<Trial>('Idle')
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!result) {
      setUrl('')
      return
    }
    const s = URL.createObjectURL(result.blob)
    setUrl(s)
    return () => URL.revokeObjectURL(s)
  }, [result])
  useEffect(() => {
    if (trial !== 'Processing') return
    const t = setTimeout(() => transition((prev) => advanceTrial(prev, 'complete')), 4500)
    return () => clearTimeout(t)
  }, [trial])
  async function create() {
    wait(true)
    setError('')
    render(undefined)
    try {
      render(await generate(v, parseInt(size)))
    } catch (e) {
      setError(
        e instanceof Error && e.message.includes('25 MB')
          ? e.message
          : 'Could not open the original. Check your connection and try again.',
      )
    } finally {
      wait(false)
    }
  }
  const ext = result?.blob.type === 'image/webp' ? 'webp' : 'png'
  return (
    <>
      {canRender && (
        <div className="dlm-recipe">
          <h3>Make a smaller image</h3>
          <p>
            Choose a maximum edge. The copy keeps the proportions and leaves the original unchanged.
          </p>
          <div className="dlm-buttons">
            {busy ? (
              <span role="status">Creating image…</span>
            ) : (
              <>
                <Choice
                  value={size}
                  onChange={(s) => {
                    resize(s)
                    render(undefined)
                    setError('')
                  }}
                  label="Maximum edge"
                  options={['320 px', '720 px', '1600 px']}
                />
                <button className="btn" onClick={create}>
                  <ScanLine />
                  {error ? 'Retry' : 'Create copy'}
                </button>
              </>
            )}
          </div>
          {error && (
            <p role="alert" className="red">
              {error}
            </p>
          )}
          {result && url && (
            <div className="dlm-result">
              <img src={url} alt="Generated copy" />
              <div>
                <small>
                  Original {result.srcWidth} × {result.srcHeight}
                </small>
                <b>
                  {result.width} × {result.height} · {bytes(result.blob.size)}
                </b>
                <button
                  className="textbtn"
                  onClick={() =>
                    saveAs(
                      result.blob,
                      x.name.replace(/\.[^.]+$/, '') +
                        '-' +
                        Math.max(result.width, result.height) +
                        '.' +
                        ext,
                    )
                  }
                >
                  <Download size={16} />
                  Download {ext.toUpperCase()}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <h3>{connected ? 'Practice a delivery to Matlao' : 'Matlao delivery simulation'}</h3>
      <p>
        Rehearse preparing a{' '}
        {category(x) === 'Audio'
          ? 'voice note'
          : category(x) === 'Video'
            ? 'video poster'
            : 'feed image'}{' '}
        from v{x.versions.length}. Nothing is sent or published. This exercise resets when you leave
        the tab.
      </p>
      <div className="dlm-buttons">
        <b role="status">{trial === 'Ready' ? 'Ready for review' : trial}</b>
        {(trial === 'Idle' || trial === 'Interrupted') && (
          <button className="btn" onClick={() => transition(advanceTrial(trial, 'start'))}>
            {trial !== 'Idle' ? 'Retry' : connected ? 'Start practice' : 'Simulate processing'}
          </button>
        )}
        {trial === 'Processing' && (
          <button className="btn" onClick={() => transition(advanceTrial(trial, 'interrupt'))}>
            {connected ? 'Make it fail' : 'Simulate failure'}
          </button>
        )}
        {(trial === 'Processing' || trial === 'Ready' || trial === 'Interrupted') && (
          <button className="textbtn" onClick={() => transition(advanceTrial(trial, 'withdraw'))}>
            Withdraw
          </button>
        )}
        {trial === 'Withdrawn' && (
          <button className="btn" onClick={() => transition('Idle')}>
            {connected ? 'Start again' : 'Reset demo'}
          </button>
        )}
      </div>
    </>
  )
}
// Dimensions and duration come from the selected revision itself.
function MediaMetadata({ v }: { v: Version }) {
  const [value, set] = useState('Reading…')
  const image = mediaType(v.mime).startsWith('image/')
  useEffect(() => {
    let disposed = false,
      url = ''
    const reader = image ? new Image() : document.createElement('video')
    const failed = () => {
      if (!disposed) set('Unavailable')
    }
    reader.onerror = failed
    if (reader instanceof HTMLImageElement) {
      reader.onload = () => {
        if (!disposed) set(reader.naturalWidth + ' × ' + reader.naturalHeight + ' px')
      }
    } else {
      reader.preload = 'metadata'
      reader.onloadedmetadata = () => {
        const dimensions = reader.videoWidth
          ? reader.videoWidth + ' × ' + reader.videoHeight + ' px'
          : ''
        const seconds = Math.round(reader.duration)
        const duration = Number.isFinite(seconds)
          ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
          : ''
        if (!disposed) set([dimensions, duration].filter(Boolean).join(' · ') || 'Unavailable')
      }
    }
    getBlob(v.src)
      .then((blob) => {
        if (disposed) return
        url = URL.createObjectURL(blob)
        reader.src = url
      })
      .catch(failed)
    return () => {
      disposed = true
      reader.removeAttribute('src')
      if (url) URL.revokeObjectURL(url)
    }
  }, [v.src, image])
  return (
    <div>
      <dt>{image ? 'Dimensions' : 'Playback'}</dt>
      <dd>{value}</dd>
    </div>
  )
}

function Digest({ v }: { v: Version }) {
  const [state, set] = useState('')
  async function compute() {
    set('Calculating…')
    try {
      const data = await getBlob(v.src)
      if (data.size !== v.size) throw Error('Size mismatch')
      const hash = await crypto.subtle.digest('SHA-256', await data.arrayBuffer())
      set(Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join(''))
    } catch {
      set('Unavailable')
    }
  }
  if (v.size > 32 * 1024 * 1024)
    return (
      <div>
        <dt>SHA-256</dt>
        <dd>See the workspace ZIP manifest.</dd>
      </div>
    )
  return (
    <div>
      <dt>SHA-256</dt>
      <dd>
        {state ? (
          <code role="status">{state}</code>
        ) : (
          <button className="textbtn" onClick={compute}>
            Calculate checksum
          </button>
        )}
      </dd>
    </div>
  )
}

export function Inspector({
  x,
  collections,
  items,
  events,
  open,
  peer,
  access,
  close,
  versions,
  go,
}: Props & { x: Item; close: () => void }) {
  const [tab, set] = useState('Usage')
  const v = latest(x)
  const owner = !!(v && !x.folder && !x.from && !x.trash)
  const media = owner && mediaKinds.slice(1).includes(category(x))
  const groups = owner
    ? collectionUses(
        collections.filter((c) => c.space === x.space),
        x.id,
      )
    : []
  const apps = owner ? appUses(x) : []
  const history = events
    .filter((e) => e.fileId === x.id && e.space === x.space)
    .sort((a, b) => b.date - a.date)
  const jump = (fn: (x: Item) => void) => () => {
    close()
    fn(x)
  }
  const index = (id?: string) => versionNumber(x, id ?? '')
  const pinned = pinnedNumber(x)
  const details = [
    [
      'Location',
      [
        label(x.space),
        x.trash ? 'Trash' : x.from ? 'Shared' : 'Private',
        ...ancestry(items, x.parent).map((y) => y.name),
      ].join(' / '),
    ],
    ['Type', v ? mediaType(v.mime) : 'Folder'],
    ['Modified', stamp(x.date)],
    ['Owner', ownerOf(x)],
    ...(v
      ? [
          ['Current version', 'v' + x.versions.length + ' · ' + bytes(v.size)],
          ['Added by', v.by],
        ]
      : []),
    ...(owner
      ? [
          ['Retained content', bytes(occupied([x]))],
          ['Offline', x.offline ? 'Kept on this device' : 'Not kept offline'],
          ['Tags', x.tags?.join(', ') || 'None'],
          ['Notes', x.note || '—'],
        ]
      : []),
  ]
  return (
    <Modal title="Inspect file" close={close} wide>
      <div className="dlm-detail">
        <button className="dlm-blurb" disabled={!!x.trash} onClick={jump(open)}>
          <span className="sr-only">Open </span>
          <span className="dlm-art" aria-hidden="true">
            <Thumb x={x} />
          </span>
          <span>
            <b>{x.name}</b>
            <small>
              {label(x.space)} · {v ? 'v' + x.versions.length + ' · ' + bytes(v.size) : 'Folder'}
            </small>
          </span>
        </button>
        <div className="dlm-tabs">
          {['Usage', 'Details', ...(media ? ['Processing'] : []), 'Activity'].map((t) => (
            <button key={t} aria-pressed={t === tab} onClick={() => set(t)}>
              {t}
            </button>
          ))}
        </div>
        <div className="dlm-body">
          {tab === 'Usage' &&
            (!owner ? (
              <p>
                {x.from
                  ? 'Shared by ' + x.from + '. Only the owner can inspect access.'
                  : x.trash
                    ? 'This item is in Trash.'
                    : 'Inspect a file inside this folder to see how it is used.'}
              </p>
            ) : (
              <>
                <h3>Where this file is used</h3>
                {!apps.length && !pinned && !groups.length && !sharedByMe(x) && (
                  <p>Only in Private. This file has no active shares, publications or app uses.</p>
                )}
                {apps.map((u) => (
                  <div key={u.id} className="dlm-line">
                    <Boxes />
                    <div>
                      <b>
                        {u.app} · {u.target}
                      </b>
                      <span>{u.purpose}</span>
                      <small>
                        v{u.revision} · {u.status}
                        {u.expires
                          ? ' · ' + (u.status === 'Expired' ? '' : 'Expires ') + stamp(u.expires)
                          : ''}
                        {u.status === 'Active' && u.revision < versionNumber(x)
                          ? ' · Newer version available'
                          : ''}
                      </small>
                    </div>
                  </div>
                ))}
                {pinned > 0 && (
                  <div className="dlm-line">
                    <Globe2 />
                    <div>
                      <b>Public file page · v{pinned}</b>
                      <small>Fixed version</small>
                    </div>
                    <button
                      className="textbtn"
                      onClick={() => {
                        close()
                        go('public/' + x.publicId)
                      }}
                    >
                      Preview
                    </button>
                  </div>
                )}
                {groups.map((c) => (
                  <div key={c.id} className="dlm-line">
                    <Globe2 />
                    <div>
                      <b>{c.title}</b>
                      <small>Collection · v{index(c.versionId)}</small>
                    </div>
                    <button
                      className="textbtn"
                      onClick={() => {
                        close()
                        go('gallery/' + c.token)
                      }}
                    >
                      Preview
                    </button>
                  </div>
                ))}
                {liveReview(x) && (
                  <div className="dlm-line">
                    <History />
                    <div>
                      <b>Review link · {reviewLabel(x)}</b>
                      <small>
                        {x.reviewMode === 'pinned'
                          ? 'v' + index(x.reviewVersion) + ' · '
                          : x.reviewMode === 'approved'
                            ? 'v' + pinned + ' · '
                            : ''}
                        Expires {stamp(x.expires!)}
                      </small>
                    </div>
                  </div>
                )}
                {x.grants?.map((g) => (
                  <div key={g.email} className="dlm-line">
                    <UsersRound />
                    <div>
                      <b>{g.email}</b>
                      <small>{g.role}</small>
                    </div>
                  </div>
                ))}
                <p>
                  Use Manage access to withdraw individual permissions. Downloaded copies stay with
                  their recipients.
                </p>
                <div className="dlm-buttons">
                  <button className="btn primary" onClick={jump(access)}>
                    <ShieldCheck />
                    Manage access
                  </button>
                  <button className="btn" onClick={jump(peer)}>
                    <Boxes />
                    {connected ? 'Give to an app' : 'Use in app'}
                  </button>
                </div>
              </>
            ))}
          {tab === 'Details' && (
            <>
              <dl>
                {details.map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
                {media && v && <MediaMetadata v={v} key={v.id} />}
                {owner && v && <Digest v={v} key={'digest-' + v.id} />}
              </dl>
              {owner && (
                <button className="textbtn" onClick={jump(versions)}>
                  <History size={16} />
                  Version history
                </button>
              )}
            </>
          )}
          {tab === 'Processing' && media && <Processing x={x} key={v!.id} />}
          {tab === 'Activity' && (
            <>
              <h3>Recent file activity</h3>
              {!history.length && <p>No recent events recorded for this file.</p>}
              {history.map((e, i) => (
                <div className="dlm-line" key={i}>
                  <CircleCheck />
                  <div>
                    <b>{e.message}</b>
                    <small>
                      {new Date(e.date).toLocaleString(undefined, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </small>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
