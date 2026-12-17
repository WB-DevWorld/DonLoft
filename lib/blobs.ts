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
    const req = run(t.objectStore('bytes'))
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
export const saveBlob = (key: string, data: Blob) =>
  transaction('readwrite', (s) => s.put(data, key))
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
export async function keepOffline(src: string) {
  if (pinned.has(src)) return
  const b = await getBlob(src)
  await saveBlob(OFFLINE + src, b)
  pinned.add(src)
}
export async function dropOffline(src: string) {
  pinned.delete(src)
  await removeBlob(OFFLINE + src)
}
export const saveSnapshot = (data: unknown) =>
  saveBlob(SNAPSHOT, new Blob([JSON.stringify(data)], { type: 'application/json' }))
export async function readSnapshot(): Promise<unknown> {
  const b = await transaction('readonly', (s) => s.get(SNAPSHOT))
  return b instanceof Blob ? JSON.parse(await b.text()) : undefined
}
/** Sign-out: nothing of the account stays on this device. */
export async function forgetDevice() {
  pinned.clear()
  await transaction('readwrite', (s) => s.delete(IDBKeyRange.bound(OFFLINE, OFFLINE + '\uffff')))
  await removeBlob(SNAPSHOT)
}
type RemoteBlobs = (src: string, thumb: boolean) => Promise<Blob>
let remote: RemoteBlobs | undefined
/** Connected mode: contents named api:… or shared:… come from the DonLoft API. */
export function setRemoteBlobs(f: RemoteBlobs | undefined) {
  remote = f
}
export const isRemoteSrc = (src: string) =>
  src.startsWith('api:') ||
  src.startsWith('shared:') ||
  src.startsWith('link:') ||
  src.startsWith('gallery:')
/** Read a version's bytes. Pass thumb for a picture in a list, which may be refused if large. */
export async function getBlob(src: string, thumb = false): Promise<Blob> {
  if (isRemoteSrc(src)) {
    if (pinned.has(src)) {
      const kept = await transaction('readonly', (s) => s.get(OFFLINE + src)).catch(() => undefined)
      if (kept instanceof Blob) return kept
    }
    if (!remote) throw Error('Sign in to open this file')
    return remote(src, thumb)
  }
  if (src.startsWith('/')) {
    const r = await fetch(src)
    if (!r.ok) throw Error('Missing sample')
    return r.blob()
  }
  const b = await transaction('readonly', (s) => s.get(src))
  if (!(b instanceof Blob)) throw Error('Local content is missing')
  return b
}
export function saveAs(b: Blob, name: string) {
  const u = URL.createObjectURL(b),
    a = document.createElement('a')
  a.href = u
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(u), 30000)
}
export async function downloadVersion(v: Version, name: string) {
  saveAs(await getBlob(v.src), name)
}
