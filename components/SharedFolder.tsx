'use client'
// Connected mode: a folder somebody shared with me. Its files belong to the workspace that shared
// it; what I can do here is what I was given: look, download, or also add and change files.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  Download,
  Flag,
  FolderPlus,
  Info,
  PenLine,
  Upload,
} from 'lucide-react'
import { ApiProblem, type ShareRole } from '../lib/api'
import { download } from '../lib/download'
import { clean, unique } from '../lib/model'
import { sharedEntryOf, type RemoteSession } from '../lib/remote'
import { bytes, latest, stamp, type Item } from '../lib/types'
import Preview from './Preview'
import { FolderArt, Modal, TypeIcon } from './Visual'
import './shared-folder.css'

const nothing = () => {}
const same = (x: Item) => ({ ...x, from: undefined })

/** What a person may do with what they were given, for them to read. */
export const MAY: Record<ShareRole, string> = {
  viewer: 'You can look at the files here. They were not shared for downloading.',
  downloader: 'You can open and download the files here.',
  editor:
    'You can open, add, rename and update files here. What you add belongs to the workspace that shared the folder.',
}

/** Every file and folder below one, for a ZIP. */
async function everything(session: RemoteSession, root: Item, folder: Item): Promise<Item[]> {
  const inside = folder.id === root.id ? undefined : folder.id
  const { items } = await session.api.sharedFolder(root.share!.access, inside)
  const own = items.map((e) => sharedEntryOf(root, e))
  const below = []
  for (const x of own) if (x.folder) below.push(...(await everything(session, root, x)))
  return [...own, ...below]
}

export default function SharedFolder(p: {
  session: RemoteSession
  /** The shared folder, as it is in my list. */
  root: Item
  /** The open folder inside it. */
  inside?: string
  go: (dest: string) => void
  leave: () => void
  /** Ask the owner for more than I have. */
  ask: () => void
  /** Tell DonLoft's staff about a file in here. */
  report: (x: Item) => void
  notify: (message: string) => void
}) {
  const { session, root, inside, go, notify } = p
  const { access, role } = root.share!
  const [listed, setListed] = useState<{ items: Item[]; path: { id: string; name: string }[] }>()
  const [error, setError] = useState('')
  const [open, setOpen] = useState('')
  const [naming, setNaming] = useState<{ item?: Item; value: string }>()
  const [progress, setProgress] = useState('')
  const [working, setWorking] = useState(false)
  const stop = useRef<AbortController>(undefined)
  const files = useRef<HTMLInputElement>(null)
  const replacing = useRef<Item>(undefined)
  const here = useRef(inside)
  useEffect(() => {
    here.current = inside
  })
  const edits = role === 'editor',
    downloads = role !== 'viewer'
  const base = 'shared/' + access

  const load = useCallback(async () => {
    try {
      const r = await session.api.sharedFolder(access, inside)
      if (here.current !== inside) return
      setListed({ path: r.path, items: r.items.map((e) => sharedEntryOf(root, e)) })
      setError('')
    } catch (e) {
      if (here.current !== inside) return
      setListed(undefined)
      setError(
        e instanceof ApiProblem && e.status === 404
          ? 'This folder is not shared with you any more, or it was moved.'
          : (e as Error).message,
      )
    }
  }, [session, access, inside, root])
  useEffect(() => {
    void load()
  }, [load])
  // Leaving the page stops an upload; what was already added stays.
  useEffect(() => () => stop.current?.abort(), [])

  async function act(run: () => Promise<unknown>, message: string) {
    setWorking(true)
    try {
      await run()
      notify(message)
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setWorking(false)
      await load()
    }
  }
  async function send(chosen: File[]) {
    const old = replacing.current
    replacing.current = undefined
    if (!chosen.length || !listed) return
    const abort = new AbortController()
    stop.current = abort
    setWorking(true)
    const taken = listed.items.map(same)
    let sent = 0
    try {
      for (const file of chosen) {
        const parent = inside ?? null
        const name = old ? old.name : unique(taken, 'personal', inside ?? root.id, file.name)
        const say = (done: number) =>
          setProgress(
            `Uploading ${name}` +
              (chosen.length > 1 ? `, ${sent + 1} of ${chosen.length}` : '') +
              ` · ${file.size ? Math.floor((done / file.size) * 100) : 0}%`,
          )
        say(0)
        await session.api.uploadShared(
          access,
          file,
          old
            ? { replace: { id: old.id, revision: old.share!.revision! } }
            : { name, parentId: parent },
          say,
          abort.signal,
        )
        taken.push({ ...same(root), id: name, name, parent: inside ?? root.id })
        sent++
      }
      notify(old ? 'Updated ' + old.name : `Added ${sent === 1 ? '1 file' : sent + ' files'}`)
    } catch (e) {
      notify(
        (e as Error).name === 'AbortError'
          ? `Upload stopped.${sent ? ` ${sent} added.` : ''}`
          : (e as Error).message,
      )
    } finally {
      setProgress('')
      setWorking(false)
      await load()
    }
  }
  const pick = (item?: Item) => {
    replacing.current = item
    if (!files.current) return
    files.current.multiple = !item
    files.current.click()
  }
  async function saveName(e: React.FormEvent) {
    e.preventDefault()
    if (!naming) return
    const { item, value } = naming
    let name: string
    try {
      name = clean(value)
    } catch (e) {
      notify((e as Error).message)
      return
    }
    setNaming(undefined)
    if (item?.name === name) return
    await act(
      () =>
        item
          ? session.api.renameShared(
              access,
              {
                id: item.id,
                parentId: item.parent!,
                name: item.name,
                kind: item.folder ? 'folder' : 'file',
                revision: item.share!.revision!,
                updatedAt: '',
              },
              name,
            )
          : session.api.createSharedFolder(access, name, inside ?? null),
      item ? 'Renamed to ' + name : 'Created ' + name,
    )
  }
  const save = (chosen: Item) =>
    act(async () => {
      if (!chosen.folder) return download([chosen], [chosen])
      const all = await everything(session, root, chosen)
      if (!all.some((x) => !x.folder)) throw Error('There are no files in this folder.')
      const top = { ...chosen, parent: null }
      return download([top, ...all], [top])
    }, 'Download requested')

  const path = listed?.path ?? [],
    up = path.at(-2)
  const title = path.at(-1)?.name ?? root.name
  const shown = listed?.items ?? []
  const previews = shown.filter((x) => !x.folder)
  const active = previews.find((x) => x.id === open)
  return (
    <>
      <div className="title-row">
        <div className="title">
          <button
            className="icon"
            aria-label={inside ? 'Parent folder' : 'Back to Shared'}
            onClick={() => go(!inside ? 'shared' : up ? base + '/' + up.id : base)}
          >
            <ArrowLeft />
          </button>
          <h1>{title}</h1>
        </div>
        <div className="actions">
          {downloads && previews.length + shown.length > 0 && (
            <button
              className="btn"
              disabled={working}
              onClick={() =>
                save(inside ? { ...root, id: inside, name: title, folder: true } : root)
              }
            >
              <Download />
              <span>Download all</span>
            </button>
          )}
          {edits && listed && (
            <>
              <button
                className="btn"
                disabled={working}
                onClick={() => setNaming({ value: '' })}
                aria-label="New folder"
              >
                <FolderPlus />
                <span>New folder</span>
              </button>
              <button className="btn primary" disabled={working} onClick={() => pick()}>
                <Upload />
                <span>Upload</span>
              </button>
            </>
          )}
        </div>
      </div>
      <div className="crumb">
        <button onClick={() => go('shared')}>Shared</button>
        {[{ id: '', name: root.name }, ...path].map((y) => (
          <span key={y.id}>
            <ChevronRight size={14} />
            <button onClick={() => go(y.id ? base + '/' + y.id : base)}>{y.name}</button>
          </span>
        ))}
      </div>
      <div className="banner">
        <Info />
        <span>
          Shared by {root.from}. {MAY[role]}{' '}
          {!edits && (
            <button className="textbtn" onClick={p.ask}>
              Ask for more access
            </button>
          )}{' '}
          <button className="textbtn" onClick={p.leave}>
            Remove from my list
          </button>
        </span>
      </div>
      <input
        ref={files}
        type="file"
        hidden
        aria-label="Files to add to this shared folder"
        onChange={(e) => {
          const chosen = [...(e.target.files ?? [])]
          e.target.value = ''
          void send(chosen)
        }}
      />
      {progress && (
        <div className="sf-progress">
          <span role="status">{progress}</span>
          <button className="btn" onClick={() => stop.current?.abort()}>
            Stop
          </button>
        </div>
      )}
      {error ? (
        <div className="empty" role="alert">
          <p>{error}</p>
          <button className="btn" onClick={() => void load()}>
            Try again
          </button>
          <button className="btn" onClick={() => go(inside ? base : 'shared')}>
            {inside ? 'Open ' + root.name : 'Back to Shared'}
          </button>
        </div>
      ) : !listed ? (
        <p className="muted" role="status">
          Opening {root.name}…
        </p>
      ) : !shown.length ? (
        <div className="empty">
          <p>
            Nothing here yet.
            {edits
              ? ' Upload a file to share it with everyone in this folder.'
              : ' New files show up here when they are added.'}
          </p>
        </div>
      ) : (
        <ul className="sf-list">
          {shown.map((x) => {
            const v = latest(x)
            return (
              <li key={x.id}>
                <button
                  className="sf-open"
                  aria-label={'Open ' + x.name}
                  onClick={() => (x.folder ? go(base + '/' + x.id) : setOpen(x.id))}
                >
                  <span className="sf-icon" aria-hidden="true">
                    {x.folder ? <FolderArt /> : <TypeIcon x={x} />}
                  </span>
                  <span className="grow">
                    {x.name}
                    <small>
                      {v?.held === 'checking'
                        ? 'Being checked · '
                        : v?.held === 'blocked'
                          ? 'Blocked, not safe · '
                          : ''}
                      {v ? bytes(v.size) + ' · ' + stamp(x.date) + ' · ' + v.by : 'Folder'}
                    </small>
                  </span>
                </button>
                {edits && (
                  <button
                    className="icon"
                    title="Rename"
                    aria-label={'Rename ' + x.name}
                    disabled={working}
                    onClick={() => setNaming({ item: x, value: x.name })}
                  >
                    <PenLine />
                  </button>
                )}
                {edits && v && (
                  <button
                    className="icon"
                    title="Upload a new version"
                    aria-label={'Upload a new version of ' + x.name}
                    disabled={working}
                    onClick={() => pick(x)}
                  >
                    <Upload />
                  </button>
                )}
                {downloads && (
                  <button
                    className="icon"
                    title="Download"
                    aria-label={'Download ' + x.name}
                    disabled={working}
                    onClick={() => save(x)}
                  >
                    <Download />
                  </button>
                )}
                {!x.folder && (
                  <button
                    className="icon"
                    title="Report to DonLoft"
                    aria-label={'Report ' + x.name + ' to DonLoft'}
                    onClick={() => p.report(x)}
                  >
                    <Flag />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {naming && (
        <Modal title={naming.item ? 'Rename' : 'New folder'} close={() => setNaming(undefined)}>
          <form onSubmit={saveName}>
            <input
              autoFocus
              placeholder={naming.item ? 'Name' : 'Untitled folder'}
              aria-label="Name"
              maxLength={255}
              value={naming.value}
              onChange={(e) => setNaming({ ...naming, value: e.target.value })}
            />
            <footer>
              <button type="button" className="btn" onClick={() => setNaming(undefined)}>
                Cancel
              </button>
              <button className="btn primary" disabled={!naming.value.trim()}>
                {naming.item ? 'Save' : 'Create folder'}
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {active && (
        <Preview
          key={active.id}
          readOnly
          item={active}
          notify={notify}
          onClose={() => setOpen('')}
          onShare={nothing}
          onUpload={nothing}
          onRestore={nothing}
          onStar={nothing}
          onPeer={nothing}
        />
      )}
    </>
  )
}
