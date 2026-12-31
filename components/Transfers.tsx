'use client'

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CloudUpload,
  File,
  FolderUp,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react'
import { saveBlob, removeBlob } from '../lib/blobs'
import type { Carry } from '../lib/api'
import { onNetwork, waitsForWifi } from '../lib/dataUse'
import { bytes, uid, type Space, type Version } from '../lib/types'
import './transfers.css'

export type TransferRef = {
  pick: (kind: 'files' | 'folder', replaceId?: string) => void
  /** `saved` hears the new files' ids once every file of this call is saved or given up. */
  add: (files: File[], target?: Target, saved?: (ids: string[]) => void) => void
  show: () => void
}
type Target = { space: Space; parent: string | null; replaceId?: string }
type Props = Target & {
  commit: (
    version: Version,
    path: string,
    space: Space,
    parent: string | null,
    replaceId?: string,
  ) => void
  notify: (message: string) => void
  onBusy: (busy: boolean) => void
  /**
   * Connected mode: send the file to the server instead of keeping it in this browser.
   * onProgress reports bytes sent; stop the upload when signal aborts.
   */
  send?: (
    file: File,
    target: Target & { path: string },
    onProgress: (sent: number) => void,
    signal: AbortSignal,
    carry: Carry,
  ) => Promise<string>
  /** Connected mode: remove what arrived of an upload that was cancelled. */
  forget?: (uploadId: string) => void
  /** Connected mode: the largest file this workspace may add, once known. */
  largest?: number
}
type Ticket = Target & {
  id: string
  path: string
  size: number
  modified: number
  /** The server's upload, so a retry sends only what is missing. */
  upload?: { key: string; id?: string }
}
type Status =
  | 'queued'
  | 'reading'
  | 'paused'
  | 'saving'
  | 'done'
  | 'interrupted'
  | 'failed'
  | 'rejected'
  | 'cancelled'
type Job = Ticket & {
  status: Status
  file?: File
  read: number
  parts: Blob[]
  error?: string
  /** The connection is gone; the upload goes on by itself. */
  waiting?: boolean
  /** Paused by DonLoft until there is Wi-Fi, and whether the person said to go ahead anyway. */
  held?: boolean
  anyway?: boolean
  /** The files added with this one: the ids of the saved ones, and who waits for them. */
  batch?: { ids: string[]; saved: (ids: string[]) => void }
}
const KEY = 'donloft:transfers:v33'
const CHUNK = 4 * 1024 * 1024
/** Files sent to the server at the same time. */
const SIDE_BY_SIDE = 3
const LIMIT = 200 * 1024 * 1024
const pathValid = (path: string) =>
  !path.split('/').some((segment) => !segment || segment === '..' || segment === '.')
const running = (job: Job) => ['queued', 'reading', 'saving'].includes(job.status)
const finished = (job: Job) => ['done', 'cancelled'].includes(job.status)

function recover(limit: number): Job[] {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (t) =>
          t &&
          typeof t.id === 'string' &&
          typeof t.path === 'string' &&
          pathValid(t.path) &&
          Number.isSafeInteger(t.size) &&
          t.size >= 0 &&
          t.size <= limit &&
          Number.isFinite(t.modified) &&
          (t.space === 'personal' || t.space === 'cetech') &&
          (t.parent === null || typeof t.parent === 'string') &&
          (t.replaceId === undefined || typeof t.replaceId === 'string'),
      )
      .map(({ id, path, size, modified, space, parent, replaceId, upload }) => ({
        id,
        path,
        size,
        modified,
        space,
        parent,
        replaceId,
        ...(typeof upload?.key === 'string' ? { upload } : {}),
        status: 'interrupted',
        read: 0,
        parts: [],
      }))
  } catch {
    return []
  }
}

function reason(error: unknown) {
  if (error instanceof DOMException && error.name === 'QuotaExceededError')
    return 'Browser storage is full. Free up space and retry.'
  return error instanceof Error && error.message
    ? error.message
    : 'Could not save this file. Please retry.'
}

function stateLabel(j: Job, remoteSaved = false) {
  if (j.status === 'reading' && j.waiting) return 'Waiting for the connection'
  if (j.status === 'paused' && j.held) return 'Waiting for Wi-Fi'
  switch (j.status) {
    case 'queued':
      return 'Queued'
    case 'reading':
      return (
        (remoteSaved ? 'Uploading ' : 'Reading ') +
        Math.floor((100 * j.read) / Math.max(j.size, 1)) +
        '%'
      )
    case 'paused':
      return 'Paused at ' + Math.floor((100 * j.read) / Math.max(j.size, 1)) + '%'
    case 'saving':
      return 'Saving on this device…'
    case 'done':
      return j.replaceId
        ? 'Version saved'
        : remoteSaved
          ? 'Saved to DonLoft'
          : 'Saved on this device'
    case 'cancelled':
      return 'Cancelled'
    case 'interrupted':
      return j.error || 'Interrupted. Choose the original file to continue.'
    default:
      return j.error || 'Could not save this file.'
  }
}

const Transfers = forwardRef<TransferRef, Props>(function Transfers(props, ref) {
  const latest = useRef(props)
  latest.current = props
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const recoverInput = useRef<HTMLInputElement>(null)
  const destination = useRef<Target | null>(null)
  const toRecover = useRef<Job | null>(null)
  const queue = useRef<Job[]>([])
  const active = useRef(false)
  /** The uploads being sent now, what stops each, and whether all of it is on the server. */
  const sending = useRef(new Map<string, { job: Job; stop: AbortController; arrived: boolean }>())
  const mounted = useRef(false)
  const busy = useRef(false)
  const warned = useRef(false)
  const [jobs, setJobs] = useState<Job[]>([])
  const [visible, setVisible] = useState(false)
  const [folded, setFolded] = useState(false)
  // Opened by the person: stays until they close it.
  const kept = useRef(false)
  const panel = useRef<HTMLElement>(null)

  // Tickets hold no bytes or file handles. The browser asks for the file again
  // after a reload. Fully copied parts survive a pause in this tab only.
  function publish(saveTickets = true) {
    if (!mounted.current) return
    if (saveTickets) {
      try {
        const tickets = queue.current
          .filter((j) => !finished(j) && j.status !== 'rejected')
          .map(({ id, path, size, modified, space, parent, replaceId, upload }) => ({
            id,
            path,
            size,
            modified,
            space,
            parent,
            replaceId,
            upload,
          }))
        if (tickets.length) sessionStorage.setItem(KEY, JSON.stringify(tickets))
        else sessionStorage.removeItem(KEY)
      } catch {
        if (!warned.current) {
          warned.current = true
          latest.current.notify('Keep this tab open. Upload recovery is unavailable.')
        }
      }
    }
    for (const { batch } of queue.current) {
      if (!batch) continue
      const all = queue.current.filter((j) => j.batch === batch)
      if (!all.every((j) => finished(j) || j.status === 'rejected')) continue
      for (const j of all) j.batch = undefined
      if (batch.ids.length) batch.saved(batch.ids)
    }
    const nextBusy = queue.current.some((j) => running(j) || j.status === 'paused')
    if (nextBusy !== busy.current) {
      busy.current = nextBusy
      latest.current.onBusy(nextBusy)
    }
    setJobs(queue.current.map((j) => ({ ...j, file: undefined, parts: [] })))
  }

  useEffect(() => {
    mounted.current = true
    queue.current = recover(latest.current.send ? Infinity : LIMIT)
    if (queue.current.length) {
      setJobs(queue.current.slice())
      setVisible(true)
    }
    // Large uploads wait for Wi-Fi when the person asked to use less data.
    const network = () => {
      for (const j of queue.current) {
        const wait = !!latest.current.send && !j.anyway && waitsForWifi(j.size)
        if (wait && (j.status === 'queued' || j.status === 'reading')) hold(j)
        else if (!wait && j.held && j.status === 'paused') {
          j.held = false
          j.status = 'queued'
        }
      }
      publish()
      void pump()
    }
    const stopWatching = onNetwork(network)
    return () => {
      mounted.current = false
      stopWatching()
      for (const x of sending.current.values()) x.stop.abort()
      if (busy.current) latest.current.onBusy(false)
    }
  }, [])

  /** Stop sending this one now; what arrived stays on the server for later. */
  function halt(j: Job) {
    sending.current.get(j.id)?.stop.abort()
  }
  function hold(j: Job) {
    j.held = true
    j.status = 'paused'
    halt(j)
  }

  function reveal() {
    setVisible(true)
    setFolded(false)
  }

  function show() {
    kept.current = true
    reveal()
  }

  function pick(kind: 'files' | 'folder', replaceId?: string) {
    const input = kind === 'folder' ? folderInput.current : fileInput.current
    if (!input) return
    if (kind === 'folder' && !('webkitdirectory' in input)) {
      latest.current.notify(
        'Folder selection is unavailable here. Choose individual files instead.',
      )
      return
    }
    destination.current = { space: latest.current.space, parent: latest.current.parent, replaceId }
    input.multiple = !replaceId
    input.value = ''
    input.click()
  }

  function add(files: File[], target: Target = latest.current, saved?: (ids: string[]) => void) {
    if (!files.length) return
    const together = saved && { ids: [], saved }
    const { space, parent, replaceId } = target
    const batch = replaceId ? files.slice(0, 1) : files
    for (const file of batch) {
      const path = file.webkitRelativePath || file.name
      const error =
        latest.current.send && file.size > (latest.current.largest ?? Infinity)
          ? 'Too large. Your plan takes files up to ' + bytes(latest.current.largest!) + '.'
          : !latest.current.send && file.size > LIMIT
            ? 'File exceeds the 200 MB preview limit.'
            : !pathValid(path)
              ? 'Invalid folder path.'
              : undefined
      queue.current.push({
        space,
        parent,
        replaceId,
        id: uid(),
        path,
        size: file.size,
        modified: file.lastModified,
        status: error ? 'rejected' : 'queued',
        error,
        file: error ? undefined : file,
        read: 0,
        parts: [],
        batch: together,
      })
    }
    reveal()
    publish()
    void pump()
  }

  useImperativeHandle(ref, () => ({ pick, add, show }))

  /** Send the next files to the server, a few side by side: most of a small file's time is waiting. */
  function sendNext() {
    const send = latest.current.send
    while (send && mounted.current) {
      const now = [...sending.current.values()]
      const slots = now.filter((x) => !x.arrived)
      if (slots.length >= SIDE_BY_SIDE) return
      const j = queue.current.find(
        (q) =>
          q.status === 'queued' &&
          q.file &&
          !sending.current.has(q.id) &&
          // Large files one at a time, so that each keeps the whole connection.
          (q.size <= CHUNK || !slots.some((x) => x.job.size > CHUNK)) &&
          // Two new versions of one file follow each other.
          (!q.replaceId || !now.some((x) => x.job.replaceId === q.replaceId)),
      )
      if (!j) return
      if (!j.anyway && waitsForWifi(j.size)) {
        hold(j)
        publish()
      } else void sendOne(j, j.file!, send)
    }
  }

  /** The server checks each part, so a paused or failed upload goes on where it stopped. */
  async function sendOne(j: Job, file: File, send: NonNullable<Props['send']>) {
    const mine = { job: j, stop: new AbortController(), arrived: false }
    sending.current.set(j.id, mine)
    try {
      j.status = 'reading'
      publish(false)
      const itemId = await send(
        file,
        { space: j.space, parent: j.parent, replaceId: j.replaceId, path: j.path },
        (sent) => {
          j.read = sent
          publish(false)
        },
        mine.stop.signal,
        {
          ...j.upload,
          save: (u) => {
            j.upload = u ?? undefined
            // Cancelled while the server was starting it.
            if (j.status === 'cancelled' && u?.id) latest.current.forget?.(u.id)
            publish()
          },
          waiting: (on) => {
            j.waiting = on
            publish(false)
          },
          arrived: () => {
            mine.arrived = true
            sendNext()
          },
        },
      )
      j.batch?.ids.push(itemId)
      // Saved, even if someone pressed Pause or Cancel as the last part arrived.
      j.status = 'done'
      j.held = false
      j.file = undefined
    } catch (error) {
      if (running(j) && !mine.stop.signal.aborted) {
        j.status = 'failed'
        j.error = reason(error)
        if (!j.upload) j.read = 0
      }
    } finally {
      sending.current.delete(j.id)
      j.waiting = false
      publish()
      sendNext()
    }
  }

  // Without a server, only one reader/writer runs at once. Copy each slice to detach the saved
  // Blob from the original disk file before committing library metadata.
  async function pump() {
    if (latest.current.send) return sendNext()
    if (active.current) return
    active.current = true
    try {
      while (mounted.current) {
        const j = queue.current.find((q) => q.status === 'queued' && q.file)
        if (!j || !j.file) break
        const file = j.file
        let saved: string | undefined
        try {
          j.status = 'reading'
          publish(false)
          while (j.read < j.size && j.status === 'reading') {
            const buffer = await file.slice(j.read, j.read + CHUNK).arrayBuffer()
            if (!mounted.current || j.status !== 'reading') break
            if (!buffer.byteLength) throw Error('The file changed while reading. Choose it again.')
            j.parts.push(new Blob([buffer]))
            j.read += buffer.byteLength
            publish(false)
          }
          if (!mounted.current || j.status !== 'reading') continue
          j.status = 'saving'
          publish(false)
          const mime = file.type || 'application/octet-stream'
          const blob = new Blob(j.parts, { type: mime })
          j.parts = []
          if (blob.size !== j.size) throw Error('The file size changed. Choose the file again.')
          const src = uid()
          await saveBlob(src, blob)
          saved = src
          if (!mounted.current || j.status !== 'saving') continue
          latest.current.commit(
            { id: uid(), src, mime, size: blob.size, date: Date.now(), by: 'You' },
            j.path,
            j.space,
            j.parent,
            j.replaceId,
          )
          saved = undefined
          j.status = 'done'
          j.file = undefined
        } catch (error) {
          if (running(j)) {
            const reselect = j.status === 'reading'
            j.status = reselect ? 'interrupted' : 'failed'
            j.error = reselect
              ? 'Could not read the file. Choose the original again.'
              : reason(error)
            if (reselect) j.file = undefined
            j.parts = []
            j.read = 0
          }
        } finally {
          if (saved) {
            try {
              await removeBlob(saved)
            } catch {
              latest.current.notify('Could not remove temporary file data from this browser.')
            }
          }
          publish()
        }
      }
    } finally {
      active.current = false
    }
  }

  function update(id: string, action: 'pause' | 'resume' | 'cancel' | 'recover') {
    const j = queue.current.find((q) => q.id === id)
    if (!j) return
    if (action === 'recover' && j.status === 'interrupted' && recoverInput.current) {
      toRecover.current = j
      recoverInput.current.value = ''
      recoverInput.current.click()
      return
    }
    if (action === 'pause' && (j.status === 'queued' || j.status === 'reading')) {
      j.status = 'paused'
      halt(j)
    }
    if (action === 'resume' && (j.status === 'paused' || j.status === 'failed')) {
      j.error = undefined
      if (j.held) j.anyway = true
      j.held = false
      j.status = 'queued'
    }
    if (action === 'cancel' && !finished(j)) {
      j.status = 'cancelled'
      halt(j)
      if (j.upload?.id) latest.current.forget?.(j.upload.id)
      j.upload = undefined
      j.parts = []
      j.file = undefined
      j.error = undefined
    }
    publish()
    void pump()
  }

  function reselect(file: File | undefined) {
    const j = toRecover.current
    toRecover.current = null
    if (!file || !j || j.status !== 'interrupted') return
    if (
      file.name !== j.path.split('/').at(-1) ||
      file.size !== j.size ||
      file.lastModified !== j.modified
    ) {
      j.error = 'Choose the original file with the same name, size and modification date.'
    } else {
      j.file = file
      j.error = undefined
      j.status = 'queued'
    }
    publish()
    void pump()
  }

  function clear() {
    queue.current = queue.current.filter((j) => j.space !== props.space || !finished(j))
    // Nothing left to show, so the panel gives the page back.
    if (!queue.current.some((j) => j.space === props.space)) {
      kept.current = false
      setVisible(false)
    }
    publish()
  }

  const own = jobs.filter((j) => j.space === props.space)
  const activeCount = own.filter(running).length
  const savedCount = own.filter((j) => j.status === 'done').length
  const attention = own.filter((j) =>
    ['rejected', 'failed', 'interrupted'].includes(j.status),
  ).length
  const paused = own.filter((j) => j.status === 'paused').length
  // Everything is saved: get out of the way of the files, unless the person is using the panel.
  const settled = visible && savedCount > 0 && !activeCount && !attention && !paused
  useEffect(() => {
    if (!settled) return
    const t = setInterval(() => {
      if (!kept.current && !panel.current?.matches(':hover, :focus-within')) setVisible(false)
    }, 5000)
    return () => clearInterval(t)
  }, [settled, savedCount])
  const title = activeCount
    ? 'Uploading ' + activeCount + ' file' + (activeCount === 1 ? '' : 's')
    : attention
      ? attention + ' need' + (attention === 1 ? 's' : '') + ' attention'
      : paused
        ? paused + ' paused'
        : savedCount
          ? savedCount + ' file' + (savedCount === 1 ? '' : 's') + ' saved'
          : 'Transfers'
  const choose = (input: HTMLInputElement) => {
    const selected = Array.from(input.files || [])
    input.value = ''
    add(selected, destination.current || latest.current)
    destination.current = null
  }

  return (
    <>
      <input
        hidden
        type="file"
        multiple
        ref={fileInput}
        aria-label="Upload files"
        onChange={(e) => choose(e.currentTarget)}
      />
      <input
        hidden
        type="file"
        multiple
        {...{ webkitdirectory: '' }}
        ref={folderInput}
        aria-label="Upload folder"
        onChange={(e) => choose(e.currentTarget)}
      />
      <input
        hidden
        type="file"
        ref={recoverInput}
        aria-label="Choose original file"
        onChange={(e) => {
          reselect(e.currentTarget.files?.[0])
          e.currentTarget.value = ''
        }}
      />
      {visible && (
        <aside ref={panel} className="trf-panel" aria-label="Transfers">
          <div className="trf-head">
            <CloudUpload size={21} aria-hidden="true" />
            <strong role="status">{title}</strong>
            <button
              type="button"
              title={folded ? 'Expand transfers' : 'Minimize transfers'}
              aria-label={folded ? 'Expand transfers' : 'Minimize transfers'}
              aria-expanded={!folded}
              onClick={() => setFolded(!folded)}
            >
              {folded ? <ChevronUp /> : <ChevronDown />}
            </button>
            <button
              type="button"
              title="Close transfers"
              aria-label="Close transfers"
              onClick={() => {
                kept.current = false
                setVisible(false)
              }}
            >
              <X />
            </button>
          </div>
          {!folded && (
            <>
              {own.length === 0 ? (
                <div className="trf-empty">
                  <FolderUp size={28} aria-hidden="true" />
                  <strong>No transfers yet</strong>
                  <span>
                    {props.send
                      ? 'Uploads show here while they run.'
                      : 'Files you upload here stay in this browser.'}
                  </span>
                  <button type="button" onClick={() => pick('files')}>
                    Choose files
                  </button>
                </div>
              ) : (
                <>
                  <ul className="trf-items" aria-label="Transfer queue">
                    {own.map((j) => {
                      const error = ['failed', 'rejected', 'interrupted'].includes(j.status)
                      const button = (
                        label: string,
                        action: Parameters<typeof update>[1],
                        icon: React.ReactNode,
                      ) => (
                        <button
                          type="button"
                          aria-label={label + ' ' + j.path}
                          title={label}
                          onClick={() => update(j.id, action)}
                        >
                          {icon}
                        </button>
                      )
                      return (
                        <li key={j.id} className="trf-row">
                          <div className="trf-file">
                            {error ? (
                              <CircleAlert className="trf-error" />
                            ) : j.status === 'done' ? (
                              <CheckCircle2 className="trf-ok" />
                            ) : (
                              <File />
                            )}
                          </div>
                          <div className="trf-info">
                            <div className="trf-path" dir="auto">
                              {j.path}
                            </div>
                            <div className={'trf-status' + (error ? ' trf-error' : '')}>
                              {bytes(j.size)} · {stateLabel(j, !!props.send)}
                            </div>
                            {(j.status === 'reading' ||
                              j.status === 'paused' ||
                              j.status === 'saving') && (
                              <progress
                                aria-label={'Saving ' + j.path}
                                max={Math.max(j.size, 1)}
                                value={j.status === 'saving' ? undefined : j.read}
                              />
                            )}
                          </div>
                          <div className="trf-actions">
                            {(j.status === 'reading' || j.status === 'queued') &&
                              button('Pause', 'pause', <Pause />)}
                            {j.status === 'paused' &&
                              button(j.held ? 'Upload now' : 'Resume', 'resume', <Play />)}
                            {j.status === 'failed' && button('Retry', 'resume', <RotateCcw />)}
                            {j.status === 'interrupted' &&
                              button('Choose original file', 'recover', <RefreshCw />)}
                            {!finished(j) && button('Cancel', 'cancel', <X />)}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                  <div className="trf-footer">
                    <span>
                      {props.send
                        ? 'Checked part by part as it uploads'
                        : 'Browser storage · 200 MB per file'}
                    </span>
                    {own.some(finished) && (
                      <button type="button" onClick={clear}>
                        Clear finished
                      </button>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </aside>
      )}
    </>
  )
})
export default Transfers
