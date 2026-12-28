// Where the workspace keeps its model in this browser, kept apart for the two builds:
// - the demo (no API address) keeps everything, sample files included, under one key;
// - connected mode keeps only what the server does not hold yet (saved views, drafts) under its
//   own key, never a file list, and never reads the demo's key or its sample data.
// So demo data can't show up in a real account, and a real account's files never sit in
// localStorage.
import { clearSharedIn } from './sharedIn'
import { clearBlobs } from './blobs'
import { reconcileCollections } from './collections'
import { reconcileRequests } from './requests'
import { sessionKey, workspaceKey } from './journeys'
import { key, seed } from './model'
import type { Activity, Item, Model } from './types'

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

/** What can change together with the file list. */
export type Additions = Partial<Pick<Model, 'collections' | 'requests' | 'views' | 'threads'>>

/**
 * The model after one change to the file list: comments whose file or version is gone go with it,
 * collections and file requests follow what happened to their files (`withdraw` takes files out of
 * published collections), and the change is written in the history, which keeps the newest 300.
 */
export function changedModel(
  prev: Model,
  next: Item[],
  additions: Additions,
  withdraw: string[],
  event: Omit<Activity, 'date'>,
): Model {
  return {
    ...prev,
    ...additions,
    threads: (additions.threads ?? prev.threads ?? []).filter((t) =>
      next.some(
        (x) =>
          x.id === t.itemId && x.space === t.space && x.versions.some((v) => v.id === t.versionId),
      ),
    ),
    collections: reconcileCollections(
      additions.collections ?? prev.collections ?? [],
      next,
      withdraw,
    ),
    requests: reconcileRequests(next, additions.requests ?? prev.requests ?? []),
    items: next,
    events: [{ ...event, date: Date.now() }, ...prev.events].slice(0, 300),
  }
}

/** One list with a change taken back: what `tried` did to `before` is undone in `now`. */
function takenBack<T extends { id: string }>(now: T[] = [], before: T[] = [], tried: T[] = []) {
  const was = new Map(before.map((x) => [x.id, x]))
  const did = new Map(tried.map((x) => [x.id, x]))
  const here = new Set(now.map((x) => x.id))
  return [
    ...now
      .filter((x) => was.has(x.id) || !did.has(x.id))
      .map((x) => (did.get(x.id) === was.get(x.id) ? x : (was.get(x.id) ?? x))),
    ...before.filter((x) => !did.has(x.id) && !here.has(x.id)),
  ]
}
/**
 * The model without one change that the server did not confirm. Anything that happened since then
 * stays: a page must never go on showing a file as private when that is not known.
 */
export function undone(now: Model, before: Model, tried: Model): Model {
  return {
    ...now,
    items: takenBack(now.items, before.items, tried.items),
    collections: takenBack(now.collections, before.collections, tried.collections),
    requests: takenBack(now.requests, before.requests, tried.requests),
    threads: takenBack(now.threads, before.threads, tried.threads),
    events: now.events.filter((e) => before.events.includes(e) || !tried.events.includes(e)),
  }
}

/**
 * "Reset local preview" in Settings: remove everything this browser keeps for DonLoft (stored
 * file bytes, preferences, both models, the transfer list and the preview session). The caller
 * reloads the page afterwards.
 */
export async function resetLocalData() {
  await clearBlobs()
  await clearSharedIn()
  for (const k of Object.keys(localStorage)) if (k.startsWith('dl33-')) localStorage.removeItem(k)
  forgetModels()
  sessionStorage.removeItem('donloft:transfers:v33')
  localStorage.removeItem(workspaceKey)
  localStorage.removeItem(sessionKey)
}
