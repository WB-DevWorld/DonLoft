// Words for the storage rules operators keep (docs/ops/storage.md). Only operators see provider names.
import type { StorageRule, StorageRules } from './api'
import { bytes } from './types'

export const storeLabel = (stores: StorageRules['stores'], id: string) => {
  const s = stores.find((x) => x.id === id)
  if (!s) return id + ' (not set up)'
  return s.adapter === 'disk' ? 'this server’s disk' : s.id
}

export const newRule = (storage: string): StorageRule => ({
  id: crypto.randomUUID(),
  name: '',
  storage,
  secondCopy: null,
  what: 'files',
  workspaceId: null,
  workspaceKind: null,
  planId: null,
  media: null,
  minBytes: null,
  state: null,
  publicOnly: false,
  minAgeDays: null,
})

const media = {
  image: 'photos',
  video: 'videos',
  audio: 'audio files',
  other: 'documents and other files',
}
const kinds = {
  personal: 'personal workspaces',
  organization: 'team workspaces',
  application: 'app workspaces',
}

/** Which files a rule is for, as a sentence without its end. */
export function ruleWords(
  r: StorageRule,
  names: { workspace: (id: string) => string; plan: (id: string) => string },
) {
  const what = r.what === 'previews' ? 'photo previews' : r.media ? media[r.media] : 'files'
  const parts = [
    r.publicOnly ? 'public ' + what : what,
    r.minBytes ? 'of ' + bytes(r.minBytes) + ' or more' : '',
    r.workspaceId ? 'in ' + names.workspace(r.workspaceId) : '',
    r.workspaceKind ? 'in ' + kinds[r.workspaceKind] : '',
    r.planId ? 'on the plan ' + names.plan(r.planId) : '',
    r.state === 'current' ? 'in their current version' : '',
    r.state === 'old' ? 'in an earlier version' : '',
    r.state === 'trash' ? 'in Trash' : '',
    r.minAgeDays
      ? (r.state === 'trash' ? 'for ' : 'added ') +
        r.minAgeDays.toLocaleString() +
        (r.minAgeDays === 1 ? ' day' : ' days') +
        (r.state === 'trash' ? ' or longer' : ' ago or earlier')
      : '',
  ].filter(Boolean)
  const all = parts.length === 1 && !r.publicOnly && !r.media
  return (all ? 'all ' + parts[0] : parts.join(' ')).replace(/^./, (c) => c.toUpperCase())
}

/** True when a rule above fits everything a rule below could, so the lower one never applies. */
export const catchesAll = (r: StorageRule) =>
  !r.workspaceId &&
  !r.workspaceKind &&
  !r.planId &&
  !r.media &&
  !r.minBytes &&
  !r.state &&
  !r.publicOnly &&
  !r.minAgeDays

export function swap<T>(list: T[], from: number, to: number) {
  const next = [...list]
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}
