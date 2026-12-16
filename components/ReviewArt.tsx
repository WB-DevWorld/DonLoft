'use client'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { ChevronLeft, ChevronRight, Hand, MapPin, Scan, ZoomIn, ZoomOut } from 'lucide-react'
import {
  type Anchor,
  type Point,
  type Thread,
  position,
  relativePoint,
  visualType,
} from '../lib/annotations'
import { getBlob } from '../lib/blobs'
import type { Version } from '../lib/types'
import PdfPage from './PdfPage'

type Props = {
  version: Version
  name: string
  threads: Thread[]
  selected?: Thread
  draft?: Anchor
  pick: (thread: Thread) => void
  mark: (a: Anchor) => void
  page: number
  turn: (n: number) => void
}
const tools = [
  ['Pin', MapPin],
  ['Area', Scan],
  ['Pan', Hand],
] as const
type Mode = (typeof tools)[number][0]
type Gesture = { id: number; start: Point; scroll: Point; mode: Mode }
const percent = (n: number) => n * 100 + '%'
function Marker({
  a,
  num,
  active,
  resolved,
  onClick,
}: {
  a: Anchor
  num?: number
  active: boolean
  resolved?: boolean
  onClick?: () => void
}) {
  const label = num === undefined ? '+' : num
  return (
    <div
      className={
        'rv-marker' +
        (a.width ? ' rv-area' : '') +
        (active ? ' active' : '') +
        (resolved ? ' resolved' : '') +
        (onClick ? '' : ' draft')
      }
      style={{
        left: percent(a.x),
        top: percent(a.y),
        width: percent(a.width),
        height: percent(a.height),
      }}
    >
      {onClick ? (
        <button
          className="rv-dot"
          aria-label={'Open thread ' + num}
          aria-pressed={active}
          onClick={onClick}
        >
          {label}
        </button>
      ) : (
        <span className="rv-dot">{label}</span>
      )}
    </div>
  )
}
export default function ReviewArt({
  version,
  name,
  threads,
  selected,
  draft,
  pick,
  mark,
  page,
  turn,
}: Props) {
  const pdf = visualType(version) === 'pdf'
  const [source, setSource] = useState<{ blob: Blob; url: string }>()
  const [failed, fail] = useState(false)
  const [pages, count] = useState(0)
  const [art, size] = useState({ width: 0, height: 0, page: 0 })
  const [box, measure] = useState({ width: 0, height: 0 })
  const [zoom, scale] = useState(100)
  const [mode, change] = useState<Mode>('Pin')
  const [ghost, draw] = useState<Anchor>()
  const [cursor, move] = useState<Point>({ x: 0.5, y: 0.5 })
  const [keyboard, showCursor] = useState(false)
  const startKey = useRef<Point | undefined>(undefined)
  const frame = useRef<HTMLDivElement>(null)
  const paper = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | undefined>(undefined)
  useEffect(() => {
    let active = true,
      url = ''
    getBlob(version.src)
      .then((blob) => {
        if (active) {
          if (!pdf) url = URL.createObjectURL(blob)
          setSource({ blob, url })
        }
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [version.src, pdf])
  useLayoutEffect(() => {
    const el = frame.current!
    const read = () => measure({ width: el.clientWidth, height: el.clientHeight })
    const observer = new ResizeObserver(read)
    observer.observe(el)
    read()
    return () => observer.disconnect()
  }, [])
  const ready =
    art.page === page && art.width > 0 && art.height > 0 && box.width > 0 && box.height > 0
  const factor = ready
    ? (Math.min(
        Math.max(1, box.width - 44) / art.width,
        Math.max(1, box.height - 44) / art.height,
      ) *
        zoom) /
      100
    : 1
  const width = art.width * factor,
    height = art.height * factor
  const target = selected?.anchor
  useLayoutEffect(() => {
    const el = frame.current,
      leaf = paper.current
    if (!el || !leaf || !ready) return
    const x = target?.page === page ? target.x + target.width / 2 : 0.5,
      y = target?.page === page ? target.y + target.height / 2 : 0.5
    el.scrollTo(
      leaf.offsetLeft + x * width - el.clientWidth / 2,
      leaf.offsetTop + y * height - el.clientHeight / 2,
    )
  }, [width, height, ready, page, target, selected?.id])
  const report = (w: number, h: number) => size({ width: w, height: h, page })
  function reset() {
    gesture.current = undefined
    startKey.current = undefined
    draw(undefined)
    showCursor(false)
  }
  function place(a: Anchor) {
    reset()
    mark(a)
  }
  const point = (e: ReactPointerEvent<HTMLDivElement>) =>
    relativePoint(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect())
  function begin(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !e.isPrimary || !ready) return
    reset()
    e.currentTarget.setPointerCapture(e.pointerId)
    const el = frame.current!
    const start = point(e)
    gesture.current = {
      id: e.pointerId,
      mode,
      start,
      scroll: { x: el.scrollLeft + e.clientX, y: el.scrollTop + e.clientY },
    }
    if (mode !== 'Pan') draw(position(page, start))
  }
  function drag(e: ReactPointerEvent<HTMLDivElement>) {
    const g = gesture.current
    if (g?.id !== e.pointerId) return
    if (g.mode === 'Pan') frame.current?.scrollTo(g.scroll.x - e.clientX, g.scroll.y - e.clientY)
    else draw(g.mode === 'Pin' ? position(page, point(e)) : position(page, g.start, point(e)))
  }
  function end(e: ReactPointerEvent<HTMLDivElement>) {
    const g = gesture.current
    if (g?.id !== e.pointerId) return
    reset()
    if (g.mode === 'Pan') return
    const end = point(e),
      a = position(page, g.start, end)
    place(
      g.mode === 'Area' && a.width * width >= 3 && a.height * height >= 3 ? a : position(page, end),
    )
  }
  function keys(e: ReactKeyboardEvent<HTMLDivElement>) {
    const arrows: Record<string, number[]> = {
      ArrowLeft: [-1, 0],
      ArrowUp: [0, -1],
      ArrowRight: [1, 0],
      ArrowDown: [0, 1],
    }
    const delta = arrows[e.key]
    if (delta) {
      e.preventDefault()
      if (mode === 'Pan') {
        frame.current?.scrollBy(delta[0] * 50, delta[1] * 50)
        return
      }
      const step = e.shiftKey ? 0.1 : 0.01
      const next = relativePoint(cursor.x + delta[0] * step, cursor.y + delta[1] * step, {
        left: 0,
        top: 0,
        width: 1,
        height: 1,
      })
      showCursor(true)
      move(next)
      if (startKey.current) draw(position(page, startKey.current, next))
    } else if ((e.key === 'Enter' || e.key === ' ') && mode !== 'Pan') {
      e.preventDefault()
      if (mode === 'Area' && !startKey.current) {
        startKey.current = cursor
        draw(position(page, cursor))
        showCursor(true)
        return
      }
      const a = position(page, startKey.current ?? cursor, cursor)
      place(a.width && a.height ? a : position(page, cursor))
    } else if (e.key === 'Escape' && (keyboard || startKey.current)) {
      e.preventDefault()
      e.stopPropagation()
      reset()
    }
  }
  const hint = keyboard
    ? startKey.current
      ? 'Move to the second corner and press Enter.'
      : 'Use arrows to move and Enter to mark.'
    : mode === 'Pin'
      ? 'Tap a point to pin a comment.'
      : mode === 'Area'
        ? 'Drag a box around the change.'
        : 'Zoom in, then drag to move.'
  return (
    <div className="rv-workspace">
      <div className="rv-toolbar" role="group" aria-label="Annotation tools">
        {tools.map(([tool, Icon]) => (
          <button
            key={tool}
            title={tool}
            aria-label={tool}
            disabled={!ready}
            aria-pressed={mode === tool}
            onClick={() => {
              reset()
              change(tool)
            }}
          >
            <Icon />
            <span>{tool}</span>
          </button>
        ))}
        <i />
        <button
          aria-label="Zoom out"
          disabled={!ready || zoom <= 50}
          onClick={() => scale(zoom - 25)}
        >
          <ZoomOut />
        </button>
        <button title="Fit page" aria-label="Fit page" disabled={!ready} onClick={() => scale(100)}>
          {zoom}%
        </button>
        <button
          aria-label="Zoom in"
          disabled={!ready || zoom >= 400}
          onClick={() => scale(zoom + 25)}
        >
          <ZoomIn />
        </button>
      </div>
      <div className="rv-frame" ref={frame}>
        <div className="rv-paper" ref={paper} style={ready ? { width, height } : undefined}>
          {failed ? (
            <span role="alert">Preview unavailable. You can still comment on this version.</span>
          ) : !source ? (
            <span role="status">Opening preview…</span>
          ) : pdf ? (
            <PdfPage page={page} label={name} blob={source.blob} onPages={count} onSize={report} />
          ) : (
            <img
              src={source.url}
              alt={name}
              draggable={false}
              onError={() => fail(true)}
              onLoad={(e) => report(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
            />
          )}
          {ready && (
            <>
              <div
                className="rv-plane"
                data-mode={mode}
                role="button"
                tabIndex={0}
                aria-label={
                  mode +
                  '. Use arrow keys to move. Press Enter to place a pin or each corner of an area.'
                }
                onPointerDown={begin}
                onPointerMove={drag}
                onPointerUp={end}
                onPointerCancel={reset}
                onKeyDown={keys}
                onFocus={(e) => {
                  if (e.target.matches(':focus-visible')) showCursor(true)
                }}
                onBlur={() => {
                  if (!gesture.current) reset()
                }}
              />
              {threads.map(
                (t, i) =>
                  t.anchor &&
                  t.anchor.page === page && (
                    <Marker
                      key={t.id}
                      a={t.anchor}
                      active={selected?.id === t.id}
                      resolved={t.resolved}
                      num={i + 1}
                      onClick={() => pick(t)}
                    />
                  ),
              )}
              {ghost ? (
                <Marker a={ghost} active />
              ) : draft?.page === page ? (
                <Marker a={draft} active />
              ) : null}
              {keyboard && mode !== 'Pan' && (
                <span
                  className="rv-cross"
                  style={{ left: percent(cursor.x), top: percent(cursor.y) }}
                />
              )}
            </>
          )}
        </div>
      </div>
      <div className="rv-hints">
        <span aria-live="polite">{ready ? hint : ' '}</span>
        {pdf && pages > 0 && (
          <div>
            <button
              aria-label="Previous annotation page"
              disabled={page === 1}
              onClick={() => {
                reset()
                turn(page - 1)
              }}
            >
              <ChevronLeft />
            </button>
            <span>
              Page {page} / {pages}
            </span>
            <button
              aria-label="Next annotation page"
              disabled={page >= pages}
              onClick={() => {
                reset()
                turn(page + 1)
              }}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
