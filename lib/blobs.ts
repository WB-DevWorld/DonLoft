import { Version } from './types'
const db = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('donloft-review-v33', 1)
    open.onupgradeneeded = () => {
      open.result.createObjectStore('bytes')
    }
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
async function transaction<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) {
  const d = await db()
  return new Promise<T>((resolve, reject) => {
    const t = d.transaction('bytes', mode)
    let req: IDBRequest<T>
    try {
      req = run(t.objectStore('bytes'))
    } catch (e) {
      t.abort()
      d.close()
      reject(e)
      return
    }
    t.oncomplete = () => {
      resolve(req.result)
      d.close()
    }
    t.onabort = () => {
      reject(t.error || new Error('Storage unavailable'))
      d.close()
    }
  })
}
/**
 * Safari cannot store a file object in a private window, only its bytes, so those are the second
 * try. `check` runs as each write is queued.
 */
async function put(key: string, data: Blob, check: () => void = () => {}) {
  const write = (value: Blob | StoredBytes) =>
    transaction('readwrite', (s) => {
      check()
      return s.put(value, key)
    })
  try {
    return await write(data)
  } catch (e) {
    check()
    if (e instanceof DOMException && e.name === 'QuotaExceededError') throw e
    return write({ type: data.type, bytes: await data.arrayBuffer() })
  }
}
type StoredBytes = { type: string; bytes: ArrayBuffer }
async function take(key: string): Promise<Blob | undefined> {
  const v = (await transaction('readonly', (s) => s.get(key))) as Blob | StoredBytes | undefined
  if (v instanceof Blob) return v
  return v?.bytes instanceof ArrayBuffer ? new Blob([v.bytes], { type: v.type }) : undefined
}
export const saveBlob = (key: string, data: Blob) => put(key, data)
export const removeBlob = (key: string) => transaction('readwrite', (s) => s.delete(key))
export const clearBlobs = () => transaction('readwrite', (s) => s.clear())
// Connected mode: copies kept on this device for Offline, and the last file list seen.
const OFFLINE = 'offline:'
const SNAPSHOT = 'snapshot:workspace'
const pinned = new Set<string>()
/** Which server contents have a copy on this device (set at start from the saved list). */
export function setPinned(srcs: Iterable<string>) {
  pinned.clear()
  for (const s of srcs) pinned.add(s)
}
export const hasOffline = (src: string) => pinned.has(src)
/** Check the list against the copies really stored: the browser or a failed save can lose one. */
export async function verifyKept() {
  const listed = [...pinned]
  const keys = await transaction('readonly', (s) =>
    s.getAllKeys(IDBKeyRange.bound(OFFLINE, OFFLINE + '\uffff')),
  )
  const stored = new Set(keys.map((k) => String(k).slice(OFFLINE.length)))
  for (const src of listed) if (!stored.has(src)) pinned.delete(src)
}

// Signing out ends this device's stay for the account, in every tab. Work that started before
// (a copy still downloading, a list still loading) names the stay it belongs to, and can no
// longer be saved once that stay has ended.
const STAY_KEY = 'donloft.device'
let ended = 0
export function deviceStay() {
  let shared = ''
  try {
    shared = localStorage.getItem(STAY_KEY) ?? ''
  } catch {}
  return shared + '/' + ended
}
function endStay() {
  ended++
  try {
    localStorage.setItem(STAY_KEY, crypto.randomUUID())
  } catch {}
}
export function assertStay(stay: string) {
  if (deviceStay() !== stay) throw Error('Signed out before this finished.')
}
// Checked as the write is queued, so it lands before a sign-out's delete or not at all.
const saveDuring = (stay: string, key: string, data: Blob) => put(key, data, () => assertStay(stay))

export async function keepOffline(src: string, stay: string) {
  if (pinned.has(src)) return
  const b = await getBlob(src)
  await saveDuring(stay, OFFLINE + src, b)
  assertStay(stay)
  pinned.add(src)
}
export async function dropOffline(src: string) {
  pinned.delete(src)
  await removeBlob(OFFLINE + src)
}
export const saveSnapshot = (data: unknown, stay: string) =>
  saveDuring(stay, SNAPSHOT, new Blob([JSON.stringify(data)], { type: 'application/json' }))
export async function readSnapshot(): Promise<unknown> {
  const b = await take(SNAPSHOT)
  return b ? JSON.parse(await b.text()) : undefined
}
/** Sign-out: nothing of the account stays on this device. */
export async function forgetDevice() {
  endStay()
  pinned.clear()
  await transaction('readwrite', (s) => s.delete(IDBKeyRange.bound(OFFLINE, OFFLINE + '\uffff')))
  await removeBlob(SNAPSHOT)
}
type RemoteBlobs = (src: string, width?: number, only?: boolean) => Promise<Blob>
let remote: RemoteBlobs | undefined
/** Where the browser can fetch a large file by itself; undefined when the page should. */
let addressOf: ((src: string) => Promise<string | undefined>) | undefined
/** Connected mode: contents named api:… or shared:… come from the DonLoft API. */
export function setRemoteBlobs(f: RemoteBlobs | undefined, address?: typeof addressOf) {
  remote = f
  addressOf = address
}
export const isRemoteSrc = (src: string) =>
  src.startsWith('api:') ||
  src.startsWith('shared:') ||
  src.startsWith('link:') ||
  src.startsWith('export:') ||
  src.startsWith('gallery:') ||
  src.startsWith('delivery:')
/**
 * Read a version's bytes. With `width`, a small picture of a photo about that many pixels wide; a
 * large photo that has none is refused.
 */
export async function getBlob(src: string, width?: number): Promise<Blob> {
  if (isRemoteSrc(src)) {
    if (pinned.has(src)) {
      const kept = await take(OFFLINE + src).catch(() => undefined)
      if (kept) return kept
    }
    if (!remote) throw Error('Sign in to open this file')
    return remote(src, width)
  }
  if (src.startsWith('/')) {
    const r = await fetch(src)
    if (!r.ok) throw Error('Missing sample')
    return r.blob()
  }
  const b = await take(src)
  if (!b) throw Error('Local content is missing')
  return b
}
/**
 * A picture of what is in a document or a video, made by the server. Never the file itself: without a
 * picture this fails.
 */
export async function getPicture(src: string, width: number): Promise<Blob> {
  if (!isRemoteSrc(src) || !remote) throw Error('No picture')
  return remote(src, width, true)
}
function follow(href: string, name: string) {
  const a = document.createElement('a')
  a.href = href
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
}
export function saveAs(b: Blob, name: string) {
  const u = URL.createObjectURL(b)
  follow(u, name)
  setTimeout(() => URL.revokeObjectURL(u), 30000)
}
export async function downloadVersion(v: Version, name: string) {
  // Safari keeps what a page downloads in memory, too much for a phone when the file is large.
  const address = pinned.has(v.src) ? undefined : await addressOf?.(v.src)
  if (address) follow(address, name)
  else saveAs(await getBlob(v.src), name)
}
