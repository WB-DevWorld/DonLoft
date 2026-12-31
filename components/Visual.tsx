import { hasActiveUse } from '../lib/usage'
import { sharedByMe } from '../lib/access'
import { useEffect, useState, useRef, ReactNode } from 'react'
import { useLessData } from '../lib/dataUse'
import { pictureWidth } from '../lib/picture-size'
import { useModalDialog } from '../lib/dialogFocus'
import {
  Building2,
  File,
  FileText,
  Image as Pic,
  Film,
  Music2,
  Sheet,
  Ellipsis,
  Check,
  Play,
  Star,
  UsersRound,
  Globe2,
  CloudCheck,
  X,
  ChevronDown,
  Folder,
  FileType2,
  ShieldAlert,
} from 'lucide-react'
import { Item, latest, stamp, bytes } from '../lib/types'
import { category, hasPicture, mediaType } from '../lib/model'
import { deletesIn } from '../lib/cleanup'
import { getBlob, getPicture, isRemoteSrc } from '../lib/blobs'
export function Logo() {
  return (
    <span className="logo">
      <img src="/mark.svg" alt="" />
      DonLoft
    </span>
  )
}
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useModalDialog(ref)
  useEffect(() => {
    ref.current
      ?.querySelector<HTMLInputElement>(
        'input[autofocus], input[placeholder=Name],input[placeholder="Untitled folder"]',
      )
      ?.focus()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={'modal' + (wide ? ' wide' : '')}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal-inner">
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function FolderArt({ color = '#418bff' }: { color?: string }) {
  return (
    <svg
      className="folder-art"
      style={{ color }}
      viewBox="0 0 60 50"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2 8Q2 3 7 3h14c3 0 4 1 6 3l3 3h21q6 0 6 6v24q0 6-6 6H8q-6 0-6-6Z"
        fill="currentColor"
      />
      <path
        d="M2 8Q2 3 7 3h14c3 0 4 1 6 3l3 3h21q6 0 6 6v24q0 6-6 6H8q-6 0-6-6Z"
        fill="#000"
        opacity=".09"
      />
      <rect x="7" y="12" rx="3" width="45" height="22" fill="#fff" opacity=".82" />
      <path d="M1 21q0-5 5-5h48q5 0 5 5l-2 20q0 5-6 5H9q-6 0-6-5Z" fill="currentColor" />
      <path d="M1 21q0-5 5-5h48q5 0 5 5l-2 20q0 5-6 5H9q-6 0-6-5Z" fill="url(#fold)" />
    </svg>
  )
}
export function IconDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }}>
      <defs>
        <linearGradient id="fold" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="white" stopOpacity=".31" />
          <stop offset="1" stopColor="white" stopOpacity=".03" />
        </linearGradient>
      </defs>
    </svg>
  )
}
export function TypeIcon({ x }: { x: Item }) {
  const m = mediaType(latest(x)?.mime),
    c = category(x)
  const [I, color] = x.folder
    ? [Folder, x.color]
    : m === 'application/pdf'
      ? [FileText, '#eb514c']
      : m === 'text/csv'
        ? [Sheet, '#159b60']
        : c === 'Images'
          ? [Pic, '#3282ea']
          : c === 'Audio'
            ? [Music2, '#e45294']
            : c === 'Video'
              ? [Film, '#8b5cdb']
              : c === 'Documents'
                ? [FileType2, '#337ce3']
                : [File, '#69788c']
  return <I className="typeIcon" color={color} size={19} strokeWidth={2} />
}
/** The sample pictures have a copy for lists of about a tenth to a third of the size. */
export const smallSample = (src: string) =>
  src.replace(
    /^\/media\/(coast|hills|studio|brief|forma|campaign[123])\.(?:jpg|png)$/,
    '/media/small/$1.webp',
  )
/** A photo, or with `without` the server's picture of a file that is none; `without` shows until then. */
function Photo({ src, without }: { src: string; without?: ReactNode }) {
  const [url, set] = useState(src.startsWith('/') ? smallSample(src) : '')
  // How wide its place is, once it has come near the screen.
  const [seen, setSeen] = useState(0)
  const place = useRef<SVGSVGElement & HTMLElement>(null)
  const less = useLessData()
  const asked = !!without
  // Not every browser can draw every kind of picture, and an empty square says nothing.
  const [broken, fail] = useState('')
  // One that is far down the page waits.
  useEffect(() => {
    if (seen || !place.current) return
    const watch = new IntersectionObserver(
      (all) => {
        const near = all.find((e) => e.isIntersecting)
        if (near) setSeen(near.target.parentElement?.clientWidth || 1)
      },
      { rootMargin: '300px' },
    )
    watch.observe(place.current)
    return () => watch.disconnect()
  }, [seen])
  useEffect(() => {
    if (src.startsWith('/') || !seen) return
    let dead = false,
      u = ''
    ;(asked ? getPicture : getBlob)(src, pictureWidth(seen, window.devicePixelRatio || 1, less))
      .then((b) => {
        if (!dead) {
          u = URL.createObjectURL(b)
          set(u)
        }
      })
      .catch(() => {})
    return () => {
      dead = true
      if (u) URL.revokeObjectURL(u)
    }
  }, [src, seen, less, asked])
  return url && url !== broken ? (
    <img
      className={'cover' + (src.endsWith('.png') ? ' pdfcover' : asked ? ' firstpage' : '')}
      src={url}
      loading="lazy"
      alt=""
      onError={() => fail(url)}
    />
  ) : without ? (
    <>
      <i ref={place} className="cover" />
      {without}
    </>
  ) : (
    <Pic ref={place} />
  )
}
export function Thumb({ x }: { x: Item }) {
  const src = latest(x)?.src || '',
    c = category(x)
  if (x.folder) return <FolderArt color={x.color} />
  if (c === 'Images') return <Photo key={src} src={src} />
  if (
    src === '/media/forma.pdf' ||
    src === '/media/brief.pdf' ||
    /^\/media\/campaign[123]\.pdf$/.test(src)
  )
    return <Photo key={src} src={src.replace('.pdf', '.png')} />
  const drawn = isRemoteSrc(src) && hasPicture(latest(x)?.mime ?? '')
  if (c === 'Video')
    return (
      <div className="film">
        {drawn && <Photo key={src} src={src} without={<></>} />}
        {src === '/media/journey.mp4' && <Photo src="/media/hills.jpg" />}
        <span>
          <Play size={18} fill="white" />
        </span>
        {src === '/media/journey.mp4' && <small>0:12</small>}
      </div>
    )
  if (c === 'Audio')
    return (
      <div className="wave">
        {Array.from({ length: 68 }, (_, i) => (
          <i
            key={i}
            style={{ height: Math.abs(Math.sin(i * 0.22) * Math.cos(i * 0.65)) * 59 + 7 + '%' }}
          />
        ))}
      </div>
    )
  if (src === '/media/budget.csv')
    return (
      <div className="sheet">
        <strong>Campaign budget</strong>
        <div>
          Item <span>Planned</span>
          <span>Actual</span>
        </div>
        {[
          ['Transport', '1,500', '1,360'],
          ['Studio', '2,100', '2,050'],
          ['Production', '4,200', '4,250'],
          ['Editing', '1,800', '1,540'],
          ['Total', '9,600', '9,200'],
        ].map((r) => (
          <div key={r[0]}>
            {r.map((s) => (
              <span key={s}>{s}</span>
            ))}
          </div>
        ))}
      </div>
    )
  if (src === '/media/notes.txt')
    return (
      <div className="note">
        <b>Location notes</b>Keep the first hour of the shoot for wide frames and the waterline.
        Photograph the bottle in open shade before moving into direct sunlight.
      </div>
    )
  const face = (
    <div className="fallback">
      <TypeIcon x={x} />
      {(x.name.includes('.') ? x.name.split('.').at(-1) : 'File')?.slice(0, 8).toUpperCase()}
    </div>
  )
  return drawn ? <Photo key={src} src={src} without={face} /> : face
}
/** A small icon with its meaning, for a mouse resting on it and for a screen reader. */
const Sign = ({ icon, says }: { icon: ReactNode; says: string }) => (
  <span className="sign" title={says || undefined}>
    {icon}
    <span className="sr-only"> {says}</span>
  </span>
)
export function Tile({
  x,
  selected,
  count,
  selecting,
  list,
  choose,
  open,
  menu,
  star,
  onAccess,
  audienceText,
  accessLabel,
}: {
  x: Item
  selected: boolean
  count: number
  selecting: boolean
  list: boolean
  choose: (range: boolean) => void
  open: () => void
  menu: (r: DOMRect, opener: HTMLButtonElement) => void
  star: () => void
  onAccess?: () => void
  audienceText?: string
  accessLabel?: string
}) {
  const v = latest(x),
    shared = !!(x.from || sharedByMe(x) || hasActiveUse(x))
  const held =
    v?.held === 'checking' ? 'Being checked' : v?.held === 'blocked' ? 'Blocked, not safe' : ''
  const text =
    x.folder && x.from
      ? 'Folder'
      : x.folder
        ? count + ' item' + (count === 1 ? '' : 's')
        : bytes(v!.size)
  return (
    <div
      className={
        'tile ' +
        (onAccess ? 'has-access ' : '') +
        (x.folder ? 'folder ' : 'file ') +
        (selected ? 'selected ' : '') +
        (selecting ? 'selecting' : '')
      }
      onContextMenu={(e) => {
        e.preventDefault()
        menu(
          new DOMRect(e.clientX, e.clientY, 1, 1),
          e.currentTarget.querySelector<HTMLButtonElement>('.more')!,
        )
      }}
    >
      <button
        className="tile-main"
        title={x.name}
        onClick={(e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || selecting) choose(e.shiftKey)
          else open()
        }}
      >
        {/* Read out as "Open plan.pdf 2 MB 24 Dec 2026", followed by what the small icons mean. */}
        <span className="sr-only">
          {(selecting
            ? selected
              ? 'Deselect'
              : 'Select'
            : x.trash
              ? 'Select to restore'
              : 'Open') + ' '}
        </span>
        <div className="thumb" aria-hidden="true">
          <Thumb x={x} />
        </div>
        <div className="tile-info">
          {!x.folder && !list && <TypeIcon x={x} />}
          <div className="tile-text">
            <div className="filename">
              {!x.folder && x.name.lastIndexOf('.') > 0 ? (
                <>
                  {x.name.slice(0, x.name.lastIndexOf('.'))}
                  <wbr />
                  <span className="extension">{x.name.slice(x.name.lastIndexOf('.'))}</span>
                </>
              ) : (
                x.name
              )}
            </div>
            <div className="subline">
              {held
                ? held
                : x.from
                  ? 'From ' + x.from
                  : x.trash && x.deletes
                    ? deletesIn(x.deletes)
                    : text}
              {!x.folder && !x.from && (
                <>
                  <i />{' '}
                  <time title={stamp(x.date)}>
                    {stamp(x.date).slice(0, -5)}
                    <span> {stamp(x.date).slice(-4)}</span>
                  </time>
                </>
              )}
              {!list && shared && <Sign icon={<UsersRound />} says={x.from ? '' : 'Shared'} />}
              {!list && x.department && <Sign icon={<Building2 />} says="Department" />}
              {!list && x.sensitive && <Sign icon={<ShieldAlert />} says="Sensitive" />}
              {!list && x.publicId && <Sign icon={<Globe2 />} says="On a public page" />}
              {!list && x.offline && <Sign icon={<CloudCheck />} says="Kept offline" />}
            </div>
          </div>
        </div>
        {list && (
          <>
            <span className="listmeta access">
              {x.from
                ? 'From ' + x.from
                : audienceText || (x.department ? 'Department' : 'Private')}
            </span>
            <span className="listmeta">{stamp(x.date)}</span>
            <span className="listmeta">{text}</span>
          </>
        )}
      </button>
      {onAccess && (
        <button className="audience-action" onClick={onAccess}>
          <span>{audienceText}</span>
          <b>{accessLabel}</b>
        </button>
      )}
      <button
        aria-pressed={selected}
        title={'Select ' + x.name}
        aria-label={'Select ' + x.name}
        className="selectBox"
        onClick={(e) => choose(e.shiftKey)}
      >
        {selected && <Check size={15} />}
      </button>
      {!x.trash && !x.folder && (
        <button
          className={'star ' + (x.star ? 'on' : '')}
          title={x.star ? 'Unstar' : 'Star'}
          aria-label={(x.star ? 'Unstar ' : 'Star ') + x.name}
          onClick={star}
        >
          <Star size={17} fill={x.star ? 'currentColor' : 'none'} />
        </button>
      )}
      <button
        className="more icon"
        aria-label={'Actions for ' + x.name}
        onClick={(e) => menu(e.currentTarget.getBoundingClientRect(), e.currentTarget)}
      >
        <Ellipsis size={20} />
      </button>
    </div>
  )
}
export function Choice({
  value,
  onChange,
  options,
  label,
}: {
  value: string
  onChange: (v: string) => void
  options: string[]
  label: string
}) {
  return (
    <label className="option">
      <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
      <ChevronDown size={16} />
    </label>
  )
}
