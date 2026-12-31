// The files and folders on a page, as tiles or rows, with the order and layout buttons, and the bar
// for a selection. Moved out of the main page (App.tsx) unchanged.
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import {
  Columns2,
  ArrowDownUp,
  ChevronDown,
  Copy,
  Download,
  FolderInput,
  Grid2X2,
  List,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react'
import type { Item } from '../lib/types'
import { connected } from '../lib/remote'
import type { Action } from './Actions'

export function SelectionBar(p: {
  count: number
  trash: boolean
  mayEdit: boolean
  mayManage: boolean
  /** Whether everything selected belongs to this workspace, so it can be moved. */
  own: boolean
  cancel: () => void
  all: () => void
  restore: () => void
  download: () => void
  ask: (a: Action) => void
}) {
  return (
    <div className="selection">
      <button className="icon" aria-label="Cancel selection" onClick={() => p.cancel()}>
        <X />
      </button>
      <b>{p.count} selected</b>
      <button className="textbtn" onClick={() => p.all()}>
        Select all
      </button>
      <div className="grow" />
      {p.trash ? (
        <>
          <button
            className="icon"
            aria-label="Restore selected"
            title="Restore"
            onClick={() => p.restore()}
          >
            <RotateCcw />
          </button>
          {p.mayManage && (
            <button
              className="icon red"
              aria-label="Delete selected forever"
              onClick={() => p.ask('purge')}
            >
              <Trash2 />
            </button>
          )}
        </>
      ) : (
        <>
          {connected && p.mayEdit && p.own && (
            <button className="btn primary" onClick={() => p.ask('send')}>
              <Send /> Send
            </button>
          )}
          <button
            className="icon"
            aria-label="Download selected"
            title="Download"
            onClick={() => p.download()}
          >
            <Download />
          </button>
          {p.mayEdit && p.own && (
            <>
              <button
                className="icon"
                aria-label="Copy selected"
                title="Copy"
                onClick={() => p.ask('copy')}
              >
                <Copy />
              </button>
              <button
                className="icon"
                aria-label="Move selected"
                title="Move"
                onClick={() => p.ask('move')}
              >
                <FolderInput />
              </button>
              <button
                className="icon red"
                aria-label="Trash selected"
                title="Move to Trash"
                onClick={() => p.ask('trash')}
              >
                <Trash2 />
              </button>
            </>
          )}
        </>
      )}
    </div>
  )
}

/** How many files are drawn at first, and how many more each time their end comes near. */
const DRAWN = 60
/** A folder can hold thousands of files, and drawing them all would keep the screen busy for seconds. */
function Drawn({ className, items, tile }: DrawnProps) {
  const [most, more] = useState(DRAWN)
  const end = useRef<HTMLDivElement>(null)
  const rest = items.length > most
  useEffect(() => {
    if (!rest || !end.current) return
    const watch = new IntersectionObserver(
      (all) => all.some((e) => e.isIntersecting) && more(most + DRAWN),
      { rootMargin: '1500px' },
    )
    watch.observe(end.current)
    return () => watch.disconnect()
  }, [rest, most])
  return (
    <>
      <div className={className}>{(rest ? items.slice(0, most) : items).map(tile)}</div>
      {rest && <div ref={end} />}
    </>
  )
}
type DrawnProps = { className: string; items: Item[]; tile: (x: Item) => ReactNode }

export function FileList(p: {
  folders: Item[]
  files: Item[]
  /** Folders and files in the order of the list. */
  ordered: Item[]
  tile: (x: Item) => ReactNode
  list: boolean
  compact: boolean
  searching: boolean
  collapsed: boolean
  collapse: () => void
  sort: string
  openSort: (e: MouseEvent<HTMLButtonElement>) => void
  /** Tiles, a list, or a compact list. */
  setLayout: (l: 'no' | 'yes' | 'compact') => void
}) {
  const { folders, files, ordered, list, compact, searching, collapsed, sort } = p
  const bar = (
    <div className="tools">
      <button className="sort" aria-label={'Sort by ' + sort} onClick={p.openSort}>
        <ArrowDownUp size={17} />
        <span>{sort}</span>
        <ChevronDown size={16} />
      </button>
      <div className="toggle">
        <button
          onClick={() => {
            p.setLayout('no')
          }}
          aria-label="Grid view"
          aria-pressed={!list}
        >
          <Grid2X2 />
        </button>
        <button
          onClick={() => {
            p.setLayout('yes')
          }}
          aria-label="List view"
          aria-pressed={list && !compact}
        >
          <List />
        </button>
        <button
          aria-label="Compact list"
          title="Compact list"
          aria-pressed={list && compact}
          onClick={() => {
            p.setLayout('compact')
          }}
        >
          <Columns2 style={{ transform: 'rotate(90deg)' }} />
        </button>
      </div>
    </div>
  )
  return (
    <div className={list ? (compact ? 'rows compact3' : 'rows') : 'tiles'}>
      {folders.length > 0 && !list && (
        <section className="folder-section">
          <div className="section-head">
            <button className="collapse" aria-expanded={!collapsed} onClick={() => p.collapse()}>
              <h2>Folders</h2>
              <ChevronDown size={17} />
            </button>
            {!files.length && bar}
          </div>
          {!collapsed && <Drawn className="folder-grid" items={folders} tile={p.tile} />}
        </section>
      )}
      {(!!files.length || list) && (
        <section>
          <div className="section-head">
            <h2>{list ? 'All items' : searching ? 'Files (' + files.length + ')' : 'Files'}</h2>
            {bar}
          </div>
          {list && (
            <div className="list-head">
              <span>Name</span>
              <span>Access</span>
              <span>Modified</span>
              <span>Size</span>
            </div>
          )}
          <Drawn className="file-grid" items={list ? ordered : files} tile={p.tile} />
        </section>
      )}
    </div>
  )
}
