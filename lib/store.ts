// Where the workspace keeps its model in this browser, kept apart for the two builds:
// - the demo (no API address) keeps everything, sample files included, under one key;
// - connected mode keeps only what the server does not hold yet (saved views, drafts) under its
//   own key, never a file list, and never reads the demo's key or its sample data.
// So demo data can't show up in a real account, and a real account's files never sit in
// localStorage.
import { clearBlobs } from './blobs'
import { sessionKey, workspaceKey } from './journeys'
import { key, seed } from './model'
import type { Model } from './types'

export const DEMO_KEY = key
export const CONNECTED_KEY = key + '.connected'
const empty: Model = { items: [], events: [] }

/** The model to open with. Connected mode takes its file list from the server (`items`). */
export function openModel(connected: boolean, items: Model['items'] = []): Model {
  if (connected) {
    const data = localStorage.getItem(CONNECTED_KEY)
    return { ...(data ? JSON.parse(data) : empty), items }
  }
  const data = localStorage.getItem(DEMO_KEY)
  const value: Model = data ? JSON.parse(data) : seed()
  if (!data) localStorage.setItem(DEMO_KEY, JSON.stringify(value))
  return value
}

/**
 * Whether another tab changed the demo since this one loaded it. Connected mode has no such
 * check here: the server's revisions catch conflicting changes. Throws when storage is unreadable.
 */
export function changedElsewhere(connected: boolean, current: Model) {
  const stored = localStorage.getItem(connected ? CONNECTED_KEY : DEMO_KEY)
  return !connected && JSON.stringify(current) !== stored
}

/** Keep the model in this browser. Connected mode drops the file list. Throws when storage is full. */
export function keepModel(connected: boolean, value: Model) {
  if (connected) localStorage.setItem(CONNECTED_KEY, JSON.stringify({ ...value, items: [] }))
  else localStorage.setItem(DEMO_KEY, JSON.stringify(value))
}

/** Forget both stored models (the "clear this browser" control). */
export function forgetModels() {
  localStorage.removeItem(DEMO_KEY)
  localStorage.removeItem(CONNECTED_KEY)
}

/**
 * "Reset local preview" in Settings: remove everything this browser keeps for DonLoft (stored
 * file bytes, preferences, both models, the transfer list and the preview session). The caller
 * reloads the page afterwards.
 */
export async function resetLocalData() {
  await clearBlobs()
  for (const k of Object.keys(localStorage)) if (k.startsWith('dl33-')) localStorage.removeItem(k)
  forgetModels()
  sessionStorage.removeItem('donloft:transfers:v33')
  localStorage.removeItem(workspaceKey)
  localStorage.removeItem(sessionKey)
}
