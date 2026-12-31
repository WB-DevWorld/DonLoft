'use client'

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useBackCloses } from '../lib/back'
import { useModalDialog } from '../lib/dialogFocus'
import {
  AlertCircle,
  AppWindow,
  Check,
  Columns2,
  ChevronLeft,
  ChevronRight,
  Download,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  History,
  Info,
  Maximize,
  Music2,
  MessageSquareText,
  RefreshCcw,
  RotateCcw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Star,
  UploadCloud,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { bytes, latest, stamp, versionNumber, type Item, type Version } from '../lib/types'
import { hasPicture, label } from '../lib/model'
import { audience, appUses } from '../lib/usage'
import { connected, isLook, pictureHere } from '../lib/remote'
import { ApiProblem } from '../lib/api'
import { getBlob, getPicture, downloadVersion, hasOffline, isRemoteSrc, saveAs } from '../lib/blobs'
import { ASK_FIRST_BYTES, useLessData } from '../lib/dataUse'
import { pictureWidth } from '../lib/pictures'
import { spoken, type About } from '../lib/about'
import './preview.css'
import { AboutEditor, AboutNote } from './About'
import Annotations from './Annotations'
import type { AnnotationAccess } from '../lib/annotations'
import './annotations.css'
import Comparison from './Compare'
import PdfPage from './PdfPage'
import { initialPair, canCompare, type Pair, type CommitComparison } from '../lib/compare'

const ignoreBlob = () => {}
type Props = {
  annotations?: AnnotationAccess
  initialCompare?: boolean
  onCompareAction?: CommitComparison
  initialVersions?: boolean
  /** Open with the comments that wait for an answer. */
  initialComments?: boolean
  item: Item
  onClose: () => void
  onShare: () => void
  onUpload: () => void
  onRestore: (version: Version) => void
  onStar: () => void
  onPeer: () => void
  /** Save what is said about a version. Absent when that cannot be changed now. */
  onDescribe?: (version: Version, about: About) => Promise<void>
  onNavigate?: (direction: number) => void
  notify: (message: string) => void
  readOnly?: boolean
}

type Panel = 'Details' | 'Versions' | null
type Resource = {
  blob: Blob
  url: string
  kind: ReturnType<typeof kindOf>
  text?: string
  limited?: boolean
  /** The server's picture of the first page, not the file itself. */
  first?: boolean
}

const TEXT_LIMIT = 512 * 1024
// Text alternatives follow the two packaged PDFs page for page.
const samplePages = new Map<string, string[]>([
  [
    '/media/forma.pdf',
    [
      'Forma®. Brand Guidelines. Visual identity / 2026.',
      'Visual direction. Set body text in Inter. Keep the wordmark on a quiet background. Allow a clear space of one capital letter on all sides. Pair warm neutral surfaces with a single accent colour.',
    ],
  ],
  [
    '/media/brief.pdf',
    [
      'Coast / 26. Creative Brief. December / Accra.',
      'Coastal collection. Create a series of four photographs for the December launch. Use natural light and a warm background for the product still. Deliver one wide hero shot and three close-ups for mobile.',
    ],
  ],
])
const atTime = (n: number) =>
  new Date(n).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
const zoomLevels = [50, 75, 100, 125, 150, 200, 250, 300, 400]

function kindOf(version: Version, name: string) {
  const type = version.mime.toLowerCase().split(';')[0].trim()
  if (/^image\/(jpeg|png|gif|webp|avif|bmp|apng|x-icon)$/.test(type)) return 'image'
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('audio/')) return 'audio'
  if (type === 'application/pdf') return 'pdf'
  if (type === 'text/csv' || /\.csv$/i.test(name)) return 'csv'
  if (type.startsWith('text/') || type === 'application/json' || /\.(md|txt|json|log)$/i.test(name))
    return 'text'
  return 'other'
}

function glyph(kind: ReturnType<typeof kindOf>) {
  switch (kind) {
    case 'image':
      return FileImage
    case 'video':
      return FileVideo
    case 'audio':
      return Music2
    case 'pdf':
    case 'text':
      return FileText
    case 'csv':
      return FileSpreadsheet
    default:
      return File
  }
}

function Tool({
  label,
  action,
  children,
  active,
  disabled,
  extra = '',
}: {
  label: string
  action: () => void
  children: ReactNode
  active?: boolean
  disabled?: boolean
  extra?: string
}) {
  return (
    <button
      type="button"
      className={'pv-tool ' + extra}
      onClick={action}
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={active}
    >
      {children}
    </button>
  )
}

// Bound the preview even for a very large or malformed spreadsheet. Cells are text only.
function readRows(text: string) {
  const rows: string[][] = []
  let row: string[] = [],
    cell = '',
    quoted = false,
    truncated = false
  const commit = () => {
    if (row.length < 20) row.push(cell)
    else truncated = true
    cell = ''
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && c === ',') commit()
    else if (!quoted && (c === '\n' || c === '\r')) {
      commit()
      rows.push(row)
      row = []
      if (c === '\r' && text[i + 1] === '\n') i++
      if (rows.length === 150 && i < text.length - 1) {
        truncated = true
        break
      }
    } else if (cell.length < 1024) cell += c
    else truncated = true
  }
  if (row.length || cell.length) {
    commit()
    rows.push(row)
  }
  return { rows, truncated }
}

function Sheet({ text, limited, look }: { text: string; limited?: boolean; look?: boolean }) {
  const { rows, truncated } = readRows(text)
  return (
    <div className="pv-sheet" tabIndex={0} role="region" aria-label="Spreadsheet preview">
      {(limited || truncated) && (
        <p>Showing the first rows and columns.{!look && ' Download for all rows and columns.'}</p>
      )}
      <table>
        <thead>
          <tr>
            {rows[0]?.map((cell, i) => (
              <th scope="col" key={i}>
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(1).map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Photo({ url, name, onError }: { url: string; name: string; onError: () => void }) {
  const [index, setIndex] = useState(2)
  const screen = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const zoom = zoomLevels[index]
  const adjust = (delta: number) =>
    setIndex((old) => Math.min(zoomLevels.length - 1, Math.max(0, old + delta)))
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
      if (e.key === '+' || e.key === '=') adjust(1)
      else if (e.key === '-') adjust(-1)
      else if (e.key === '0') setIndex(2)
    }
    const host = screen.current?.closest('dialog')
    host?.addEventListener('keydown', onKey)
    return () => host?.removeEventListener('keydown', onKey)
  }, [])
  useLayoutEffect(() => {
    const el = screen.current
    if (!el) return
    el.scrollTo((el.scrollWidth - el.clientWidth) / 2, (el.scrollHeight - el.clientHeight) / 2)
  }, [index])
  return (
    <>
      <div
        ref={screen}
        className={'pv-photo' + (zoom > 100 ? ' pv-can-drag' : '')}
        tabIndex={zoom > 100 ? 0 : -1}
        onDoubleClick={() => setIndex(zoom === 100 ? 5 : 2)}
        onPointerDown={(e) => {
          if (zoom <= 100 || e.button !== 0 || e.pointerType !== 'mouse') return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = {
            x: e.clientX + e.currentTarget.scrollLeft,
            y: e.clientY + e.currentTarget.scrollTop,
          }
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY)
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
      >
        <img
          src={url}
          alt={name}
          draggable={false}
          onError={onError}
          style={{ width: zoom + '%', height: zoom + '%' }}
        />
      </div>
      <div className="pv-zoom" role="group" aria-label="Image zoom">
        <Tool label="Zoom out" disabled={index === 0} action={() => adjust(-1)}>
          <ZoomOut />
        </Tool>
        <output aria-live="polite">{zoom}%</output>
        <Tool label="Zoom in" disabled={index === zoomLevels.length - 1} action={() => adjust(1)}>
          <ZoomIn />
        </Tool>
        <span className="pv-rule" />
        <Tool label="Fit to window" action={() => setIndex(2)}>
          <Maximize />
        </Tool>
      </div>
    </>
  )
}

function SampleDocument({
  src,
  pages,
  onError,
}: {
  src: string
  pages: string[]
  onError: () => void
}) {
  const [page, setPage] = useState(0)
  const url = src.replace(/\.pdf$/, page ? '-p2.png' : '.png')
  return (
    <div className="pv-document">
      <div className="pv-pages" role="group" aria-label="Document pages">
        {pages.map((_, i) => (
          <button key={i} aria-pressed={page === i} onClick={() => setPage(i)}>
            Page {i + 1}
          </button>
        ))}
      </div>
      <Photo key={page} name={pages[page]} url={url} onError={onError} />
    </div>
  )
}

function LocalPDF({ blob, name }: { blob: Blob; name: string }) {
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(0)
  return (
    <div className="pv-pdf-local">
      <div>
        <PdfPage page={page} label={name} blob={blob} onPages={setPages} />
      </div>
      {pages > 1 && (
        <div>
          <Tool label="Previous page" disabled={page <= 1} action={() => setPage(page - 1)}>
            <ChevronLeft />
          </Tool>
          <span>
            {page} / {pages}
          </span>
          <Tool label="Next page" disabled={page >= pages} action={() => setPage(page + 1)}>
            <ChevronRight />
          </Tool>
        </div>
      )}
    </div>
  )
}
/** "Use less data": the size, and a small picture when there is one, before a large file is fetched. */
function AskFirst({ version, name, open }: { version: Version; name: string; open: () => void }) {
  const [small, setSmall] = useState('')
  const kind = kindOf(version, name)
  const Icon = glyph(kind)
  useEffect(() => {
    if (kind !== 'image' && kind !== 'video' && kind !== 'pdf') return
    let url = ''
    let gone = false
    getBlob(version.src, pictureWidth(0, 1, true)).then(
      (b) => {
        if (gone || !b.type.startsWith('image/')) return
        url = URL.createObjectURL(b)
        setSmall(url)
      },
      () => {},
    )
    return () => {
      gone = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [version.src, kind])
  return (
    <div className="pv-fallback">
      {small ? (
        <img className="pv-small" src={small} alt={spoken(name, version.about)} />
      ) : (
        <Icon size={52} strokeWidth={1.35} />
      )}
      <h2>{name}</h2>
      <p>You chose to use less data, so this file waits for you.</p>
      <button className="pv-primary" onClick={open}>
        Open {bytes(version.size)}
      </button>
    </div>
  )
}
/** Below this a photo arrives about as soon as a small picture of it. */
const SMALL_FIRST_BYTES = 200 * 1024
function Viewer({
  version,
  name,
  report,
}: {
  version: Version
  name: string
  report: (blob: Blob | null) => void
}) {
  const [resource, setResource] = useState<Resource>()
  const [failure, setFailure] = useState<'missing' | 'format' | 'checking' | 'blocked'>()
  // Why the server did not send the file, when it said so.
  const [reason, setReason] = useState('')
  const [attempt, setAttempt] = useState(0)
  // Shared for viewing only: what comes is a copy to look at, with nothing to download.
  const look = isLook(version.src)
  const kind = kindOf(version, name)
  // No browser shows an Office file, so the server's picture of its first page stands for it.
  const office = kind === 'other' && isRemoteSrc(version.src) && hasPicture(version.mime)
  const Icon = glyph(kind)
  const less = useLessData()
  const [asked, setAsked] = useState('')
  // An office file without a picture of its first page.
  const [bare, setBare] = useState('')
  const heavy =
    less &&
    connected &&
    !look &&
    asked !== version.src &&
    version.size > ASK_FIRST_BYTES &&
    !hasOffline(version.src)
  const waits = heavy && (!office || bare === version.src)
  useEffect(() => {
    if (waits) return
    let url = '',
      first = '',
      whole = false,
      active = true,
      later: ReturnType<typeof setTimeout> | undefined
    setFailure((f) => (f === 'checking' ? f : undefined))
    setReason('')
    setResource(undefined)
    report(null)
    // One that is still being made is not waited for long: the file can be downloaded.
    const picture =
      office && !look
        ? Promise.race([
            getPicture(version.src, 1080).catch(() => null),
            new Promise<null>((r) => setTimeout(r, 8000, null)),
          ])
        : Promise.resolve(null)
    picture
      .then(async (drawn) => {
        if (!active) return
        if (drawn) {
          url = URL.createObjectURL(drawn)
          setFailure(undefined)
          setResource({ blob: drawn, url, kind: 'image', first: true })
          return
        }
        if (heavy) return setBare(version.src)
        // A photo can be seen at once: small, as in the list, until all of it is here.
        if (kind === 'image' && isRemoteSrc(version.src) && !hasOffline(version.src))
          (
            pictureHere(version.src) ??
            (version.size > SMALL_FIRST_BYTES
              ? getPicture(version.src, 720)
              : Promise.reject(Error('Small enough')))
          ).then(
            (small) => {
              if (!active || whole) return
              first = URL.createObjectURL(small)
              setResource({ blob: small, url: first, kind: 'image' })
            },
            () => {},
          )
        const blob = await getBlob(version.src)
        whole = true
        if (!active) return
        setFailure(undefined)
        report(blob)
        if (kind === 'csv' || kind === 'text') {
          const text = await blob.slice(0, TEXT_LIMIT).text()
          if (active) setResource({ blob, text, kind, url: '', limited: blob.size > TEXT_LIMIT })
        } else {
          url = URL.createObjectURL(blob)
          // A photo to look at may come in another format than the original.
          const seen = look ? kindOf({ ...version, mime: blob.type || version.mime }, name) : kind
          setResource({ blob, url, kind: seen, first: office && seen === 'image' })
        }
      })
      .catch((e) => {
        whole = true
        if (!active) return
        const code = e instanceof ApiProblem ? e.code : ''
        if (['preview_unavailable', 'preview_pending'].includes(code))
          setReason((e as Error).message)
        setFailure(
          code === 'being_checked' ? 'checking' : code === 'file_blocked' ? 'blocked' : 'missing',
        )
        // A check takes seconds; look again a few times without being asked.
        if (code === 'being_checked' && attempt < 12)
          later = setTimeout(() => setAttempt((n) => n + 1), 5000)
      })
    return () => {
      active = false
      clearTimeout(later)
      if (url) URL.revokeObjectURL(url)
      if (first) URL.revokeObjectURL(first)
    }
  }, [attempt, version.src, kind, office, report, waits, heavy])

  const fail = () => setFailure('format')
  if (failure === 'checking')
    return (
      <div className="pv-fallback" role="status">
        <ShieldCheck size={34} />
        <h2>Being checked</h2>
        <p>DonLoft checks every new file for viruses before it can be opened or shared.</p>
        <button className="pv-primary" onClick={() => setAttempt((n) => n + 1)}>
          <RefreshCcw />
          Look again
        </button>
      </div>
    )
  if (failure === 'blocked')
    return (
      <div className="pv-fallback" role="alert">
        <ShieldAlert size={34} />
        <h2>File blocked</h2>
        <p>
          It did not pass the safety check, so it cannot be opened or shared.
          {!version.src.startsWith('shared:') && ' You can move it to Trash.'}
        </p>
      </div>
    )
  if (failure === 'missing')
    return (
      <div className="pv-fallback" role="alert">
        <AlertCircle size={34} />
        <h2>{reason ? 'No preview' : 'File unavailable'}</h2>
        <p>{reason || 'Check your connection or the copy saved in this browser.'}</p>
        <button className="pv-primary" onClick={() => setAttempt((n) => n + 1)}>
          <RefreshCcw />
          Try again
        </button>
      </div>
    )
  if (waits) return <AskFirst version={version} name={name} open={() => setAsked(version.src)} />
  if (!resource)
    return (
      <div className="pv-loading" role="status">
        <i />
        Loading preview…
      </div>
    )
  const { url, blob, text, limited, kind: shown, first } = resource
  const heard = spoken(name, version.about)
  if (blob.size && !failure) {
    if (first)
      return (
        <div className="pv-first">
          <p>This is the first page.{!look && ' Download the file to see all of it.'}</p>
          <Photo name={`First page of ${heard}`} url={url} onError={fail} />
        </div>
      )
    if (shown === 'image') return <Photo name={heard} url={url} onError={fail} />
    if (shown === 'video')
      return (
        <video
          className="pv-video"
          src={url}
          aria-label={heard}
          controls
          playsInline
          preload="metadata"
          onError={fail}
        />
      )
    if (shown === 'audio')
      return (
        <div className="pv-audio">
          <div className="pv-record">
            <Music2 size={60} strokeWidth={1.3} />
          </div>
          <h2>{name}</h2>
          <audio src={url} aria-label={heard} controls preload="metadata" onError={fail} />
        </div>
      )
    if (shown === 'text')
      return (
        <article className="pv-paper" tabIndex={0}>
          {limited && <p>Showing the first 512 KB.{!look && ' Download for the full file.'}</p>}
          <pre>{text}</pre>
        </article>
      )
    if (shown === 'csv') return <Sheet text={text ?? ''} {...{ limited, look }} />
    // Show the packaged pages consistently on phones with no PDF plug-in.
    // Other PDFs are parsed as local bytes and drawn to inert canvases.
    const pages = samplePages.get(version.src)
    if (shown === 'pdf' && pages)
      return <SampleDocument src={version.src} pages={pages} onError={fail} />
    if (shown === 'pdf') return <LocalPDF blob={blob} name={name} />
  }
  return (
    <div className="pv-fallback">
      <Icon size={52} strokeWidth={1.35} />
      <h2>{!blob.size ? 'This file is empty' : 'Preview unavailable'}</h2>
      <p>
        {blob.size
          ? look
            ? 'This file cannot be shown here, and it was shared for viewing only.'
            : 'Download this file to open it with an app on your device.'
          : 'The saved copy contains no data.'}
      </p>
      {!look && (
        <button className="pv-primary" onClick={() => saveAs(blob, name)}>
          <Download />
          Download file
        </button>
      )}
    </div>
  )
}

function SidePanel({
  annotations,
  item,
  selected,
  panel,
  close,
  change,
  pick,
  compare,
  onUpload,
  onPeer,
  onRestore,
  onDescribe,
}: {
  item: Item
  selected: Version
  annotations?: AnnotationAccess
  panel: NonNullable<Panel>
  close: () => void
  change: (p: Panel) => void
  pick: (v: Version) => void
  compare?: () => void
  onUpload: Props['onUpload']
  onPeer: Props['onPeer']
  onRestore: Props['onRestore']
  onDescribe: Props['onDescribe']
}) {
  const versions = item.versions
  const previous = selected.id !== latest(item)?.id
  const fields = [
    ['File name', item.name],
    ['Type', selected.mime || 'Unknown format'],
    ['Size', bytes(selected.size)],
    ['Modified', stamp(selected.date) + ' · ' + atTime(selected.date)],
    ['Added by', selected.by],
    ['Workspace', label(item.space)],
    ['Access', item.from ? 'Shared by ' + item.from : audience(item).join(' · ') || 'Private'],
    ...(item.tags?.length ? [['Tags', item.tags.join(', ')]] : []),
    ...(item.apps?.length
      ? [
          [
            'App access',
            appUses(item)
              .map((u) => u.app + ' · ' + u.target + ' · v' + u.revision + ' · ' + u.status)
              .join(', '),
          ],
        ]
      : []),
    ...(item.note ? [['Notes', item.note]] : []),
  ]
  return (
    <aside className="pv-panel" aria-label="File information">
      <div className="pv-panel-head">
        {(['Details', 'Versions'] as const).map(
          (p) =>
            (!item.from || p !== 'Versions') && (
              <button
                className="pv-tab"
                key={p}
                aria-pressed={panel === p}
                onClick={() => change(p)}
              >
                {p}
              </button>
            ),
        )}
        <Tool label="Close information" action={close}>
          <X />
        </Tool>
      </div>
      {panel === 'Details' ? (
        <div className="pv-scroll">
          <dl className="pv-fields">
            {fields.map(([field, value]) => (
              <div key={field}>
                <dt>{field}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {!item.from && (
            <AboutEditor
              key={selected.id}
              about={selected.about}
              spokenWords={['audio', 'video'].includes(kindOf(selected, item.name))}
              save={onDescribe && ((about) => onDescribe(selected, about))}
            />
          )}
          {!item.from && !previous && (
            <button className="pv-secondary" onClick={onPeer}>
              <AppWindow />
              {connected ? 'Give to an app' : 'Open in another app'}
            </button>
          )}
        </div>
      ) : (
        <div className="pv-scroll">
          <button className="pv-primary" onClick={onUpload}>
            <UploadCloud />
            Upload new version
          </button>
          {compare && (
            <button className="pv-secondary pv-pair" onClick={compare}>
              <Columns2 />
              Compare versions
            </button>
          )}
          <p className="pv-caption">
            {compare
              ? 'Compare two versions or choose a version'
              : 'Upload a second version to compare. Choose a version'}{' '}
            to preview or download it. Restoring adds a new version and keeps your history.
          </p>
          <div className="pv-versions">
            {[...versions].reverse().map((v, i) => (
              <button key={v.id} aria-pressed={v.id === selected.id} onClick={() => pick(v)}>
                <span>
                  <b>Version {versionNumber(item, v.id)}</b>
                  {i === 0 && <em>Current</em>}
                  {v.id === selected.id && <Check />}
                </span>
                <span>
                  {stamp(v.date)} · {atTime(v.date)}
                </span>
                <span>
                  {v.by} · {bytes(v.size)}
                  {annotations?.threads.some((t) => t.versionId === v.id) && (
                    <em>
                      <MessageSquareText aria-label="Threads" />{' '}
                      {annotations.threads.filter((t) => t.versionId === v.id).length}
                    </em>
                  )}
                </span>
              </button>
            ))}
          </div>
          {previous && (
            <button className="pv-secondary pv-restore" onClick={() => onRestore(selected)}>
              <RotateCcw />
              Restore this version
            </button>
          )}
        </div>
      )}
    </aside>
  )
}

function FileDialog({
  annotations,
  initialCompare,
  onCompareAction,
  initialVersions,
  initialComments,
  item,
  onClose,
  onShare,
  onUpload,
  onRestore,
  onStar,
  onPeer,
  onDescribe,
  onNavigate,
  notify,
  readOnly,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [reviewId, openReview] = useState(() => {
    if (!initialComments || !annotations) return ''
    const asked = annotations.threads.findLast(
      (t) => !t.resolved && t.messages.at(-1)?.author === 'Reviewer',
    )
    return (item.versions.find((v) => v.id === asked?.versionId) ?? latest(item))?.id ?? ''
  })
  // The comments open on top of the preview, so the preview has to be open first: React runs the
  // effects of a child before those of its parent.
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const reviewing = ready ? item.versions.find((v) => v.id === reviewId) : undefined
  const annotate = annotations
    ? (v: Version) => {
        dialog.current
          ?.querySelectorAll<HTMLMediaElement>('video,audio')
          .forEach((media) => media.pause())
        openReview(v.id)
      }
    : undefined
  const [panel, setPanel] = useState<Panel>(initialVersions ? 'Versions' : null)
  const [selectedId, setSelectedId] = useState('')
  const enabled = !!onCompareAction && canCompare(item, readOnly)
  const [pair, choosePair] = useState<Pair | undefined>(() =>
    initialCompare && enabled ? initialPair(item) : undefined,
  )
  const compare = enabled ? () => choosePair(initialPair(item, selectedId)) : undefined
  const back = (id: string) => {
    choosePair(undefined)
    setPanel(null)
    setSelectedId(id)
    requestAnimationFrame(() =>
      dialog.current?.querySelector<HTMLButtonElement>('.pv-compare')?.focus(),
    )
  }
  const current = latest(item)
  const selected =
    (!readOnly && !item.from && item.versions.find((v) => v.id === selectedId)) || current
  const previous = selected !== current
  const allowManage = !readOnly && !item.from
  const [loaded, setLoaded] = useState<{ id: string; blob: Blob } | null>(null)
  const selectedKey = selected?.id
  const report = useCallback(
    (blob: Blob | null) => {
      setLoaded(blob && selectedKey ? { id: selectedKey, blob } : null)
    },
    [selectedKey],
  )
  const canNavigate = !readOnly && !!onNavigate
  const toggle = (next: Panel) => setPanel(panel === next ? null : next)
  const dismiss = () => {
    if (pair) {
      back(pair[0])
      return
    }
    if (panel) setPanel(null)
    else if (previous) setSelectedId('')
    else onClose()
  }
  useModalDialog(dialog)
  // Each of these is a step of its own for the Back button, on top of the preview.
  useBackCloses(previous, () => setSelectedId(''))
  useBackCloses(!!panel, () => setPanel(null))
  useBackCloses(!!pair, () => pair && back(pair[0]))
  function keyDown(e: KeyboardEvent<HTMLDialogElement>) {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      dismiss()
      return
    }
    if (pair) return
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const target = e.target as HTMLElement
    if (target.closest('audio,video,object,.pv-panel,.pv-can-drag,.pv-sheet,.pv-paper')) return
    if (canNavigate && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault()
      onNavigate?.(e.key === 'ArrowRight' ? 1 : -1)
    }
  }
  const fileKind = selected && kindOf(selected, item.name)
  const Icon = glyph(fileKind ?? 'other')
  const download = () => {
    if (!selected) return
    const failed = (e?: unknown) =>
      notify(
        e instanceof ApiProblem && e.status === 409
          ? e.message
          : 'Download unavailable. Please try again.',
      )
    // Still opening, or replaced by a newer version a moment ago: fetch it instead.
    if (loaded?.id !== selected.id) {
      downloadVersion(selected, item.name).catch(failed)
      return
    }
    try {
      saveAs(loaded.blob, item.name)
    } catch {
      failed()
    }
  }
  const restore = (v: Version) => {
    onRestore(v)
    setSelectedId('')
  }
  return (
    <dialog
      ref={dialog}
      className="pv-root"
      aria-labelledby="pv-name"
      onKeyDown={keyDown}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        dismiss()
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {pair && !readOnly && !item.from && onCompareAction ? (
        <Comparison
          initial={pair}
          onAnnotate={annotate}
          item={item}
          commit={onCompareAction}
          exit={back}
          close={onClose}
        />
      ) : (
        <>
          <header className="pv-header">
            <Tool label="Close preview" action={onClose}>
              <X />
            </Tool>
            <div className="pv-identity">
              <Icon className={'pv-icon pv-icon-' + fileKind} />
              <h1 id="pv-name" title={item.name}>
                {item.name}
              </h1>
            </div>
            <div className="pv-actions">
              {!readOnly && (
                <Tool
                  label={item.star ? 'Remove from starred' : 'Add to starred'}
                  action={onStar}
                  active={!!item.star}
                  extra="pv-star"
                >
                  <Star fill={item.star ? 'currentColor' : 'none'} />
                </Tool>
              )}
              {!readOnly && (
                <Tool
                  label="File details"
                  action={() => toggle('Details')}
                  active={panel === 'Details'}
                >
                  <Info />
                </Tool>
              )}
              {allowManage && (
                <Tool
                  label="Version history"
                  action={() => toggle('Versions')}
                  active={panel === 'Versions'}
                >
                  <History />
                </Tool>
              )}
              {compare && (
                <Tool extra="pv-compare" label="Compare versions" action={compare}>
                  <Columns2 />
                  <span>Compare</span>
                </Tool>
              )}
              {annotate && selected && (
                <Tool
                  extra="rv-open"
                  label="Annotate and comment"
                  action={() => annotate(selected)}
                >
                  <MessageSquareText />
                  <span>{readOnly ? 'Comment' : 'Annotate'}</span>
                  {annotations?.threads.some((t) => t.versionId === selected.id) && (
                    <b>{annotations.threads.filter((t) => t.versionId === selected.id).length}</b>
                  )}
                </Tool>
              )}
              {!readOnly && <span className="pv-rule" />}
              {selected && isLook(selected.src) ? (
                <span className="pv-look">View only</span>
              ) : (
                <Tool label="Download" action={download} disabled={!selected} extra="pv-download">
                  <Download />
                  <span>Download</span>
                </Tool>
              )}
              {allowManage && !previous && (
                <button
                  className="pv-primary pv-share"
                  aria-label={connected ? 'Send' : 'Share'}
                  onClick={onShare}
                >
                  <Share2 />
                  <span>{connected ? 'Send' : 'Share'}</span>
                </button>
              )}
            </div>
          </header>
          <div className="pv-body">
            <div className="pv-main">
              {previous && selected && (
                <div className="pv-past">
                  <span>Version {versionNumber(item, selected.id)}</span>
                  <button onClick={() => setSelectedId('')}>View current</button>
                  <button onClick={() => restore(selected)}>Restore</button>
                </div>
              )}
              <div className="pv-stage">
                {selected ? (
                  <Viewer key={selected.id} version={selected} name={item.name} report={report} />
                ) : (
                  <p role="alert">This file has no saved version.</p>
                )}
                {canNavigate && (
                  <>
                    <Tool
                      extra="pv-nav pv-prev"
                      label="Previous file"
                      action={() => onNavigate?.(-1)}
                    >
                      <ChevronLeft />
                    </Tool>
                    <Tool extra="pv-nav pv-next" label="Next file" action={() => onNavigate?.(1)}>
                      <ChevronRight />
                    </Tool>
                  </>
                )}
              </div>
              {(readOnly || item.from) && <AboutNote about={selected?.about} />}
            </div>
            {panel && !readOnly && selected && (
              <SidePanel
                annotations={annotations}
                item={item}
                selected={selected}
                panel={panel}
                compare={compare}
                close={() => setPanel(null)}
                change={setPanel}
                pick={(v) => {
                  setSelectedId(v.id)
                  if (window.matchMedia('(max-width: 860px)').matches) setPanel(null)
                }}
                onUpload={onUpload}
                onPeer={onPeer}
                onRestore={restore}
                onDescribe={onDescribe}
              />
            )}
          </div>
        </>
      )}
      {annotations && reviewing && (
        <Annotations
          key={reviewing.id}
          item={item}
          version={reviewing}
          access={annotations}
          close={() => openReview('')}
          backTo={pair ? 'comparison' : 'preview'}
        >
          <Viewer version={reviewing} name={item.name} report={ignoreBlob} />
        </Annotations>
      )}
    </dialog>
  )
}

export default function Preview(props: Props) {
  return <FileDialog key={props.item.id} {...props} />
}
