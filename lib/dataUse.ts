import { useSyncExternalStore } from 'react'

// "Use less data" in Settings. Lists then take the smallest picture the server has of a photo, and
// draw one from the file itself only when the file is small. What a person opens, downloads or
// uploads is never changed by it.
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
