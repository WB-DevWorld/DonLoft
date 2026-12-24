'use client'
import { useEffect, useState, useRef, useMemo, type ReactNode } from 'react'
import {
  Columns2 as Side,
  Rows2,
  ChevronDown,
  Download,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  X,
  RotateCcw,
  Share2,
  Globe2,
  Check,
  File,
  RefreshCcw,
  ArrowLeftRight,
  MoveHorizontal,
  MessageSquareText,
} from 'lucide-react'
import { type Item, type Version, bytes, stamp, latest } from '../lib/types'
import { getBlob, saveAs } from '../lib/blobs'
import { liveReview, reviewedVersion } from '../lib/access'
import {
  type CommitComparison,
  type CompareAction,
  type Pair,
  resolvePair,
  revisionName,
  sameBytes,
  switchSide,
} from '../lib/compare'
import { connected } from '../lib/remote'
import { lineDiff } from '../lib/lineDiff'
import ReviewPermission from './ReviewPermission'
import { LocalLink } from './Actions'
import { Modal } from './Visual'
import PdfPage from './PdfPage'
import './compare.css'

type Props = {
  item: Item
  onAnnotate?: (version: Version) => void
  initial: Pair
  commit: CommitComparison
  exit: (id: string) => void
  close: () => void
}
type View = 'side' | 'stack' | 'split'
type Resource = { key: string; blob: Blob; url: string; text?: string; limited?: boolean }
type Open = { key: string; error: string } | Resource
type Confirm = { kind: CompareAction; snapshot: Item; target: string; ids: Pair }
const viewTypes = [
  ['side', 'Side by side', Side],
  ['stack', 'Stacked', Rows2],
  ['split', 'Split', MoveHorizontal],
] as const
const limit = 512 * 1024
const num = (item: Item, v: Version) => item.versions.findIndex((r) => r.id === v.id) + 1
const displayDate = (v: Version) =>
  stamp(v.date) +
  ' · ' +
  new Date(v.date).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
const type = (v: Version) => v.mime.split(';')[0].toLowerCase().trim()
const isText = (v: Version) =>
  type(v).startsWith('text/') || ['application/json', 'application/xml'].includes(type(v))
const isPhoto = (v: Version) => /^image\/(jpeg|png|webp|gif|bmp|avif|apng|x-icon)$/.test(type(v))
function useContent(v: Version) {
  const [raw, set] = useState<Open>()
  const [attempt, retry] = useState(0)
  const key = JSON.stringify([v.id, v.src, v.size, v.mime, attempt])
  useEffect(() => {
    let disposed = false,
      url = ''
    getBlob(v.src)
      .then(async (blob) => {
        if (disposed) return
        if (blob.size !== v.size) throw Error()
        if (isText(v)) {
          const text = await blob.slice(0, limit).text()
          if (!disposed) set({ key, blob, text, url: '', limited: blob.size > limit })
        } else {
          if (isPhoto(v) || /^(audio|video)\//.test(type(v))) url = URL.createObjectURL(blob)
          set({ key, blob, url })
        }
      })
      .catch(() => {
        if (!disposed) set({ key, error: 'This copy is missing or incomplete.' })
      })
    return () => {
      disposed = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [key, v.src, v.size, v.mime])
  const data = raw?.key === key ? raw : undefined
  return {
    data: data && 'blob' in data ? data : undefined,
    error: data && 'error' in data ? data.error : '',
    retry: () => retry((n) => n + 1),
  }
}
function IconButton({
  name,
  children,
  action,
  disabled = false,
}: {
  name: string
  children: ReactNode
  action: () => void
  disabled?: boolean
}) {
  return (
    <button
      className="cmp-icon"
      title={name}
      aria-label={name}
      disabled={disabled}
      onClick={action}
    >
      {children}
    </button>
  )
}
function Highlight({ text, other }: { text: string; other?: string }) {
  if (!text)
    return (
      <span className="cmp-eol" aria-label="Blank line">
        ↵
      </span>
    )
  if (other === undefined || text === other) return <>{text}</>
  let first = 0,
    last = 0
  const max = Math.min(text.length, other.length)
  while (first < max && text[first] === other[first]) first++
  while (last < max - first && text[text.length - 1 - last] === other[other.length - 1 - last])
    last++
  if (first > 0 && /[\uD800-\uDBFF]/.test(text[first - 1])) first--
  if (last > 0 && /[\uDC00-\uDFFF]/.test(text[text.length - last])) last--
  return (
    <>
      {text.slice(0, first)}
      <mark>{text.slice(first, text.length - last)}</mark>
      {text.slice(text.length - last)}
    </>
  )
}
function Lines({ a, b }: { a: Resource; b: Resource }) {
  const [changes, only] = useState(false)
  const diff = useMemo(() => lineDiff(a.text!, b.text!), [a.text, b.text])
  const partial = diff.truncated || a.limited || b.limited
  const noChanges = !(diff.added + diff.changed + diff.removed)
  return (
    <div className="cmp-lines">
      <div className="cmp-summary">
        <span role="status">
          {partial ? 'Preview only · ' : ''}
          {noChanges
            ? 'No line changes'
            : diff.changed + ' changed · ' + diff.added + ' added · ' + diff.removed + ' removed'}
        </span>
        {!noChanges && (
          <label>
            <input type="checkbox" checked={changes} onChange={(e) => only(e.target.checked)} />{' '}
            Changes only
          </label>
        )}
      </div>
      {partial && (
        <p className="cmp-part">
          Showing up to 1,000 lines or 128K characters per version. Download both for the full text.
        </p>
      )}
      <div
        className="cmp-scroller"
        role="region"
        aria-label="Aligned line differences"
        tabIndex={0}
      >
        {!diff.rows.length && <p>Both files are empty.</p>}
        {diff.rows.map((row, i) =>
          changes && row.kind === 'same' ? null : (
            <div key={i} className={'cmp-line cmp-' + row.kind}>
              {(['left', 'right'] as const).map((side) => {
                const raw = row[side],
                  other = row[side === 'left' ? 'right' : 'left']
                return (
                  <div className={raw === undefined ? 'gap' : side} key={side}>
                    {raw !== undefined && (
                      <>
                        <small>
                          {side === 'left' ? row.leftNumber : row.rightNumber}
                          <b>{row.kind === 'same' ? '' : side === 'left' ? '−' : '+'}</b>
                        </small>
                        <code>
                          <Highlight
                            text={raw.replaceAll('\r', '␍')}
                            other={other?.replaceAll('\r', '␍')}
                          />
                        </code>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          ),
        )}
      </div>
    </div>
  )
}
function Confirmation({
  request,
  item,
  commit,
  close,
}: {
  request: Confirm
  item: Item
  commit: CommitComparison
  close: () => void
}) {
  const { kind, snapshot: x, target, ids } = request
  const n = x.versions.findIndex((v) => v.id === target) + 1
  const [comments, allowComments] = useState(false)
  const [replace, startOver] = useState(false)
  const [days, expiry] = useState(7)
  const [error, fail] = useState('')
  const [result, finish] = useState<Item>()
  const [busy, work] = useState(false)
  // Once this window made the change itself, the file is meant to look different.
  const changed = !busy && !result && JSON.stringify(item) !== JSON.stringify(x)
  const published = kind === 'publish',
    share = kind === 'share',
    restore = kind === 'restore'
  const live = liveReview(x)
  const linked = live && x.reviewMode === 'approved' && x.reviewPublication === x.publicId
  const again =
    live && x.reviewMode === 'pinned' && x.reviewVersion === target && x.reviewName === x.name
  const ready =
    result ||
    (share && again && !replace
      ? x
      : published && x.publicId && x.publishedVersion === target && x.publishedName === x.name
        ? x
        : undefined)
  const title = (restore ? 'Restore' : share ? 'Share' : 'Publish') + ' version ' + n
  const action = restore
    ? 'Restore as v' + (x.versions.length + 1)
    : share
      ? live
        ? 'Replace review link'
        : 'Create review link'
      : x.publicId
        ? 'Update public page'
        : 'Publish v' + n
  return (
    <div onKeyDown={(e) => e.stopPropagation()}>
      <Modal title={title} close={close}>
        <div className="cmp-confirm">
          <strong>{x.name}</strong>
          {changed ? (
            <p role="alert">
              The file changed while this window was open. Review the versions again.
            </p>
          ) : ready ? (
            <>
              <p role="status">
                {restore
                  ? 'Version ' +
                    n +
                    ' is now the current copy, v' +
                    ready.versions.length +
                    '. All earlier versions are still available.'
                  : share
                    ? 'This link is fixed to version ' +
                      n +
                      '. It expires ' +
                      displayDate({ ...x.versions[n - 1], date: ready.expires! }) +
                      '.'
                    : (connected ? 'The public page' : 'The local public page') +
                      ' now shows version ' +
                      n +
                      '.'}
              </p>
              {share && (
                <p>
                  {ready.reviewRoom
                    ? 'Comments enabled for this link.'
                    : 'Viewing and download only.'}
                </p>
              )}
              {share && !result && again && (
                <button className="btn" onClick={() => startOver(true)}>
                  Replace this link
                </button>
              )}
              {!restore && (
                <LocalLink token={(share ? ready.link : ready.publicId)!} published={published} />
              )}
            </>
          ) : (
            <>
              <p>
                {restore
                  ? 'Add version ' +
                    n +
                    ' as v' +
                    (x.versions.length + 1) +
                    '. This keeps the full history and leaves pinned links and publications unchanged.'
                  : share
                    ? 'Create a viewing and download link for version ' +
                      n +
                      ' only. Later edits stay private.'
                    : (x.publicId
                        ? 'Replace the file shown on the existing public page'
                        : 'Create a public page') +
                      ' with version ' +
                      n +
                      '. Later edits stay private.'}
              </p>
              {share && <ReviewPermission checked={comments} change={allowComments} />}
              {share && live && (
                <p className="cmp-warn">The existing review link will stop working.</p>
              )}
              {published && linked && (
                <p className="cmp-warn">
                  Reviewers following this publication will also see version {n}.
                </p>
              )}
              {restore && live && (x.reviewMode === 'latest' || !x.reviewMode) && (
                <p className="cmp-warn">People following edits will see this restored version.</p>
              )}
              {share && (
                <label>
                  Expires in
                  <select value={days} onChange={(e) => expiry(Number(e.target.value))}>
                    {[1, 7, 30].map((d) => (
                      <option value={d} key={d}>
                        {d} {d === 1 ? 'day' : 'days'}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {error && <p role="alert">{error}</p>}
            </>
          )}
          {!restore && !connected && (
            <p className="cmp-note">Local preview only. Links work in this browser profile.</p>
          )}
          <footer>
            <button className="btn" onClick={close}>
              {ready || changed ? 'Done' : 'Cancel'}
            </button>
            {!changed && !ready && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={async () => {
                  work(true)
                  fail('')
                  try {
                    finish(await commit(x, ids, target, kind, days, comments))
                  } catch (err) {
                    fail((err as Error).message)
                  }
                  work(false)
                }}
              >
                {busy ? 'Saving…' : action}
              </button>
            )}
          </footer>
        </div>
      </Modal>
    </div>
  )
}
function FileSurface({
  v,
  data,
  label,
  page,
  onPages,
}: {
  v: Version
  data: Resource
  label: string
  page: number
  onPages: (n: number) => void
}) {
  const [failed, fail] = useState(false)
  const mime = type(v)
  if (!data.blob.size) return <span>This version is empty.</span>
  if (!failed) {
    if (isPhoto(v))
      return <img alt={label} draggable={false} src={data.url} onError={() => fail(true)} />
    if (mime === 'application/pdf')
      return <PdfPage blob={data.blob} page={page} label={label} onPages={onPages} />
    if (mime.startsWith('video/'))
      return (
        <video
          controls
          preload="metadata"
          aria-label={label}
          playsInline
          src={data.url}
          onError={() => fail(true)}
        />
      )
    if (mime.startsWith('audio/'))
      return (
        <audio
          controls
          preload="metadata"
          aria-label={label}
          src={data.url}
          onError={() => fail(true)}
        />
      )
  }
  return (
    <div className="cmp-unknown">
      <File />
      <strong>{mime || 'Unknown type'}</strong>
      {bytes(v.size)}
      <span>Download this version to inspect its contents.</span>
    </div>
  )
}
function Revision({
  side,
  item,
  v,
  set,
  download,
}: {
  side: 0 | 1
  item: Item
  v: Version
  set: (id: string) => void
  download?: () => void
}) {
  const index = num(item, v)
  const state = [
    latest(item)?.id === v.id ? 'Current' : '',
    item.publicId && item.publishedVersion === v.id ? 'Published' : '',
    liveReview(item) && reviewedVersion(item)?.id === v.id ? 'Review' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <section className="cmp-rev">
      <div>
        <div className="cmp-select">
          <select
            aria-label={side ? 'Right version' : 'Left version'}
            value={v.id}
            onChange={(e) => set(e.target.value)}
          >
            {item.versions.map((r, i) => (
              <option value={r.id} key={r.id}>
                Version {i + 1}
              </option>
            ))}
          </select>
          <ChevronDown size={15} />
        </div>
        {state && <em>{state}</em>}
      </div>
      <small title={displayDate(v) + ' · ' + v.by + ' · ' + v.size + ' bytes'}>
        <span>{stamp(v.date)}</span>
        <span>{v.by}</span>
        <span>{bytes(v.size)}</span>
      </small>
      <IconButton
        name={'Download version ' + index}
        action={() => download?.()}
        disabled={!download}
      >
        <Download />
      </IconButton>
    </section>
  )
}
export default function Comparison({ item, initial, commit, exit, close, onAnnotate }: Props) {
  const [ids, pick] = useState<Pair>(initial)
  const [side, select] = useState<0 | 1>(0)
  const [request, ask] = useState<Confirm>()
  const pair = resolvePair(item, ids)
  const exitBtn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    exitBtn.current?.focus()
  }, [])
  if (!pair)
    return (
      <div className="cmp-lost">
        <h1 id="pv-name">Comparison unavailable</h1>
        <p>One of these versions is no longer available.</p>
        <button className="pv-primary" onClick={close}>
          Close preview
        </button>
      </div>
    )
  const choose = (i: 0 | 1, id: string) => {
    pick(switchSide(ids, i, id))
    select(i)
  }
  const swap = () => {
    pick([ids[1], ids[0]])
    select(side === 0 ? 1 : 0)
  }
  return (
    <div
      className="cmp"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !request) {
          e.stopPropagation()
          e.preventDefault()
          exit(ids[side])
        }
      }}
    >
      <header className="cmp-head">
        <button
          ref={exitBtn}
          className="cmp-back"
          aria-label="Back to preview"
          title="Back to preview"
          onClick={() => exit(ids[side])}
        >
          <ChevronLeft />
        </button>
        <div>
          <h1 id="pv-name">Compare versions</h1>
          <p title={item.name}>{item.name}</p>
        </div>
        {onAnnotate && (
          <button
            className="pv-tool rv-open"
            onClick={() => onAnnotate(pair[side])}
            aria-label={'Annotate version ' + num(item, pair[side])}
          >
            <MessageSquareText />
            <span>Annotate</span> v{num(item, pair[side])}
          </button>
        )}
        <IconButton name="Close preview" action={close}>
          <X />
        </IconButton>
      </header>
      <PairView
        {...{ item, pair, side, select, choose, swap, exit }}
        act={(kind) => ask({ kind, snapshot: item, target: ids[side], ids })}
      />
      {request && <Confirmation {...{ request, item, commit }} close={() => ask(undefined)} />}
    </div>
  )
}
function PairView({
  item,
  pair,
  side,
  select,
  choose,
  swap,
  act,
  exit,
}: {
  item: Item
  pair: [Version, Version]
  side: 0 | 1
  select: (s: 0 | 1) => void
  choose: (side: 0 | 1, id: string) => void
  swap: () => void
  act: (kind: CompareAction) => void
  exit: (id: string) => void
}) {
  const [a, b] = pair
  const left = useContent(a),
    right = useContent(b)
  const sides = [left, right]
  const [view, layout] = useState<View>(() =>
    window.matchMedia('(max-width: 570px) and (orientation: portrait)').matches ? 'stack' : 'side',
  )
  const [split, reveal] = useState(50)
  const [page, turn] = useState(1)
  const [pages, count] = useState<Record<string, number>>({})
  const [zoom, scale] = useState(100)
  const [pan, move] = useState([0, 0])
  const grab = useRef<number[] | undefined>(undefined)
  const [same, match] = useState<boolean>()
  const [error, say] = useState('')
  const pdf = pair.every((v) => type(v) === 'application/pdf'),
    visual = pdf || pair.every(isPhoto),
    text = pair.every(isText)
  const max = Math.max(pages[a.id] || 0, pages[b.id] || 0, 1)
  useEffect(() => {
    if (pdf && pages[a.id] !== undefined && pages[b.id] !== undefined && page > max) turn(max)
  }, [pages, pdf, a.id, b.id, page, max])
  const active = pair[side],
    number = num(item, active)
  const ready = left.data && right.data
  const status =
    !ready || same === undefined
      ? ready
        ? 'Checking files…'
        : ''
      : same
        ? 'Identical content'
        : 'Content differs'
  const delta = b.size - a.size
  const changeZoom = (n: number) => {
    scale(n)
    move([0, 0])
  }
  const panTo = (x: number, y: number) => {
    const bound = (zoom - 100) / 2
    move([x, y].map((n) => Math.min(bound, Math.max(-bound, n))))
  }
  useEffect(() => {
    const controller = new AbortController()
    match(undefined)
    say('')
    if (left.data && right.data)
      sameBytes(left.data.blob, right.data.blob, controller.signal)
        .then((m) => {
          if (!controller.signal.aborted) match(m)
        })
        .catch(() => {
          if (!controller.signal.aborted) say('Unable to compare file bytes.')
        })
    return () => controller.abort()
  }, [left.data, right.data])
  const save = (v: Version, data: Resource) => {
    try {
      saveAs(data.blob, revisionName(item.name, num(item, v)))
    } catch {
      say('Download unavailable. Try again.')
    }
  }
  const controls = visual && (
    <div className="cmp-tools">
      <div className="cmp-modes" role="group" aria-label="Comparison layout">
        {viewTypes.map(([value, name, Icon]) => (
          <button
            key={value}
            aria-pressed={view === value}
            aria-label={name}
            title={name}
            onClick={() => {
              layout(value)
              changeZoom(100)
            }}
          >
            <Icon />
            <span>{name}</span>
          </button>
        ))}
      </div>
      <div className="cmp-nav">
        {pdf && (
          <div className="cmp-control" role="group" aria-label="Document pages">
            <IconButton
              name="Previous page"
              disabled={page <= 1}
              action={() => {
                turn(page - 1)
                move([0, 0])
              }}
            >
              <ChevronLeft />
            </IconButton>
            <span aria-live="polite">
              {page} / {max}
            </span>
            <IconButton
              name="Next page"
              disabled={page >= max}
              action={() => {
                turn(page + 1)
                move([0, 0])
              }}
            >
              <ChevronRight />
            </IconButton>
          </div>
        )}
        <div className="cmp-control" role="group" aria-label="Linked zoom">
          <IconButton name="Zoom out" disabled={zoom <= 100} action={() => changeZoom(zoom - 25)}>
            <ZoomOut />
          </IconButton>
          <button
            title="Fit both versions"
            aria-label="Fit both versions"
            onClick={() => changeZoom(100)}
          >
            {zoom}%
          </button>
          <IconButton name="Zoom in" disabled={zoom >= 300} action={() => changeZoom(zoom + 25)}>
            <ZoomIn />
          </IconButton>
        </div>
      </div>
    </div>
  )
  return (
    <>
      <div className="cmp-revisions">
        {([0, 1] as const).map((i) => (
          <Revision
            key={i}
            side={i}
            item={item}
            v={pair[i]}
            set={(id) => choose(i, id)}
            download={sides[i].data ? () => save(pair[i], sides[i].data!) : undefined}
          />
        ))}
        <IconButton name="Swap versions" action={swap}>
          <ArrowLeftRight />
        </IconButton>
      </div>
      {controls}
      {text && left.data && right.data ? (
        <Lines a={left.data} b={right.data} />
      ) : (
        <div className={'cmp-surfaces ' + view + (zoom > 100 ? ' magnified' : '')}>
          {pair.map((v, i) => {
            const { data, error, retry } = sides[i]
            const label = item.name + ', version ' + num(item, v)
            return (
              <div
                key={v.id}
                className="cmp-frame"
                aria-label={label}
                role="region"
                style={
                  view === 'split' && i === 1
                    ? { clipPath: 'inset(0 0 0 ' + split + '%)' }
                    : undefined
                }
              >
                <div
                  className="cmp-art"
                  tabIndex={zoom > 100 ? 0 : undefined}
                  onDoubleClick={() => visual && changeZoom(zoom > 100 ? 100 : 175)}
                  onKeyDown={(e) => {
                    if (zoom > 100 && e.key.startsWith('Arrow')) {
                      e.preventDefault()
                      panTo(
                        pan[0] + (e.key === 'ArrowLeft' ? 5 : e.key === 'ArrowRight' ? -5 : 0),
                        pan[1] + (e.key === 'ArrowUp' ? 5 : e.key === 'ArrowDown' ? -5 : 0),
                      )
                    }
                  }}
                  onPointerDown={(e) => {
                    if (zoom === 100) return
                    e.currentTarget.setPointerCapture(e.pointerId)
                    grab.current = [e.clientX, e.clientY, ...pan]
                  }}
                  onPointerMove={(e) => {
                    const g = grab.current
                    if (g && zoom > 100)
                      panTo(
                        g[2] + ((e.clientX - g[0]) * 100) / e.currentTarget.clientWidth,
                        g[3] + ((e.clientY - g[1]) * 100) / e.currentTarget.clientHeight,
                      )
                  }}
                  onLostPointerCapture={() => {
                    grab.current = undefined
                  }}
                >
                  {!data ? (
                    <div role="status">
                      {error ? (
                        <>
                          <p>{error}</p>
                          <button onClick={retry}>
                            <RefreshCcw />
                            Retry
                          </button>
                        </>
                      ) : (
                        'Opening version…'
                      )}
                    </div>
                  ) : (
                    <div
                      className="cmp-layer"
                      style={{
                        transform:
                          'translate(' + pan[0] + '%,' + pan[1] + '%) scale(' + zoom / 100 + ')',
                      }}
                    >
                      <FileSurface
                        v={v}
                        data={data}
                        label={label}
                        page={page}
                        onPages={(n) => count((old) => ({ ...old, [v.id]: n }))}
                      />
                    </div>
                  )}
                </div>
                {view !== 'side' && <small className="cmp-tag">v{num(item, v)}</small>}
              </div>
            )
          })}
          {view === 'split' && (
            <div className="cmp-slider">
              <div className="cmp-handle" style={{ left: split + '%' }}>
                <MoveHorizontal />
              </div>
              <input
                aria-label="Reveal left version"
                type="range"
                min={0}
                max={100}
                value={split}
                onChange={(e) => reveal(+e.target.value)}
              />
            </div>
          )}
        </div>
      )}
      <div className="cmp-stat" role="status">
        {error || (
          <>
            <span>{status}</span>
            {ready && (
              <span>
                {delta === 0
                  ? 'Same size'
                  : bytes(Math.abs(delta)) + (delta > 0 ? ' larger on right' : ' smaller on right')}
              </span>
            )}
            {zoom > 100 && <span>Drag to pan both</span>}
          </>
        )}
      </div>
      <footer className="cmp-actions">
        <div className="cmp-target" role="group" aria-label="Version to use">
          <span>Use</span>
          {([0, 1] as const).map((i) => (
            <button
              key={i}
              aria-pressed={i === side}
              aria-label={'Use version ' + num(item, pair[i])}
              onClick={() => select(i)}
            >
              {i === side && <Check />}v{num(item, pair[i])}
            </button>
          ))}
        </div>
        <button className="cmp-open" onClick={() => exit(active.id)}>
          Open v{number}
        </button>
        <div className="cmp-do" role="group" aria-label={'Actions on version ' + number}>
          <button
            disabled={!ready || latest(item)?.id === active.id}
            title={
              latest(item)?.id === active.id
                ? 'This version is current'
                : 'Restore as a new version'
            }
            onClick={() => act('restore')}
          >
            <RotateCcw />
            Restore<span> v{number}</span>
          </button>
          <button disabled={!ready} onClick={() => act('share')}>
            <Share2 />
            Share<span> v{number}</span>
          </button>
          <button disabled={!ready} onClick={() => act('publish')}>
            <Globe2 />
            Publish<span> v{number}</span>
          </button>
        </div>
      </footer>
    </>
  )
}
