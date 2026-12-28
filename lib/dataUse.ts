import { useSyncExternalStore } from 'react'

// "Use less data" in Settings. Lists then take the smallest picture the server has of a photo, and
// draw one from the file itself only when the file is small. A larger file shows its size, and a small
// picture if there is one, before it is opened, and large uploads wait for Wi-Fi where the browser
// says which network it is on. A press always goes ahead, and no file is ever changed.
const KEY = 'dl33-data'
const CHANGED = 'donloft-data'
/** What the picture of a photo without a small version may cost. */
export const LESS_DATA_MAX_BYTES = 256 * 1024

/** The person's own choice first. Without one, what their browser asks of every site. */
export function lessData(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const chosen = localStorage.getItem(KEY)
    if (chosen) return chosen === 'less'
  } catch {}
  return !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
}
/** Returns false when this browser refuses to remember it. */
export function setLessData(on: boolean): boolean {
  try {
    localStorage.setItem(KEY, on ? 'less' : 'full')
  } catch {
    return false
  }
  window.dispatchEvent(new Event(CHANGED))
  return true
}
function follow(change: () => void) {
  window.addEventListener(CHANGED, change)
  window.addEventListener('storage', change)
  return () => {
    window.removeEventListener(CHANGED, change)
    window.removeEventListener('storage', change)
  }
}
export const useLessData = () => useSyncExternalStore(follow, lessData, () => false)

/** Opening more than this asks first, and sending more than this waits for Wi-Fi. */
export const ASK_FIRST_BYTES = 2 * 1024 ** 2
export const WIFI_BYTES = 10 * 1024 ** 2
type Network = EventTarget & { type?: string }
const network = () =>
  typeof navigator === 'undefined'
    ? undefined
    : (navigator as Navigator & { connection?: Network }).connection
/** Whether a file of this size should wait. Browsers that do not name the network never wait. */
export const waitsForWifi = (size: number) =>
  size > WIFI_BYTES && lessData() && network()?.type === 'cellular'
/** Told when the network or the choice changes. */
export function onNetwork(change: () => void) {
  const n = network()
  n?.addEventListener?.('change', change)
  const stop = follow(change)
  return () => {
    n?.removeEventListener?.('change', change)
    stop()
  }
}
