import { useSyncExternalStore } from 'react'

// "Use less data" in Settings. Lists then draw small pictures only from small files. What a person
// opens, downloads or uploads is never changed by it.
const KEY = 'dl33-data'
const CHANGED = 'donloft-data'
/** Small pictures are drawn from whole files, so this is what one of them may cost. */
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
