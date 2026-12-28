import { noteActivity } from './activity.ts'
import type { Config } from './config.ts'
import type { Queryable } from './db.ts'
import { queueReceived } from './email.ts'
import { liveEntry } from './entries.ts'
import { ApiError, notFound } from './errors.ts'
import { emit } from './events.ts'
import { cleanName } from './names.ts'
import type { Safety } from './safety.ts'
import { targetTakenDown } from './takedown.ts'

/**
 * What a file request accepts, from people without an account (docs/33-file-safety.md). Files that
 * run by themselves stay out: programs, scripts, web pages and SVG, and Office files with macros or
 * from before 2007, which can hold them unseen.
 */
export const DROP_TYPES = [
  ...['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'avif', 'tif', 'tiff', 'bmp', 'dng', 'cr2', 'cr3', 'nef', 'arw'],
  ...['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', '3gp'],
  ...['mp3', 'm4a', 'wav', 'aac', 'flac', 'ogg', 'opus', 'amr'],
  ...['pdf', 'txt', 'csv', 'md', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key', 'epub'],
  ...['psd', 'ai', 'zip'],
]

export function requireAccepted(name: string) {
  const ext = name.split('.').pop()!.toLowerCase()
  if (['doc', 'xls', 'ppt'].includes(ext))
    throw new ApiError(415, 'type_not_accepted', `This request does not take older Office files. Save it as .${ext}x or PDF and send that.`)
  if (!name.includes('.') || !DROP_TYPES.includes(ext))
    throw new ApiError(415, 'type_not_accepted', 'This request takes photos, video, audio, documents and ZIP files, but not this type.')
}

export interface Drop {
  scope_id: string
  id: string
  title: string
  folder_id: string
  token: string | null
  expires_at: Date
  received: number
  notify_email: string | null
  created_by: string
}
const closed = () => new ApiError(404, 'request_closed', 'This file request is closed.')

/** The open request behind a token, for its senders. */
export async function openDrop(q: Queryable, token: string, lock = false): Promise<Drop> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw notFound()
  const r = await q.query<Drop>(
    `SELECT r.scope_id, r.id, r.title, r.folder_id, r.token, r.expires_at, r.received, r.notify_email, r.created_by FROM file_request r
     JOIN storage_scope s ON s.id = r.scope_id AND s.state = 'active'
     WHERE r.token = $1 AND r.expires_at > now() ${lock ? 'FOR UPDATE OF r' : ''}`,
    [token],
  )
  const d = r.rows[0]
  if (!d || (await targetTakenDown(q, d.scope_id, 'request', d.id))) throw closed()
  try {
    const f = await liveEntry(q, d.scope_id, d.folder_id, null)
    if (f.kind !== 'folder') throw new Error()
  } catch {
    throw closed()
  }
  return d
}

/** The name a sent file gets: with (1), (2)… when the folder has it already. Call with the tree locked. */
export async function dropName(q: Queryable, scopeId: string, folderId: string, name: string) {
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  let final = cleanName(name)
  for (let i = 1; ; i++) {
    const taken = await q.query(
      `SELECT 1 FROM entry WHERE scope_id = $1 AND parent_id = $2 AND normalized_name = $3 AND state = 'active'`,
      [scopeId, folderId, final.normalized],
    )
    if (!taken.rowCount) return final
    final = cleanName(`${base.slice(0, 240 - ext.length)} (${i})${ext}`)
  }
}

/** Count a file that arrived, and tell its owner and the connected apps. */
export async function dropped(q: Queryable, config: Config, d: Drop, f: { fileId: string; versionId: string; safety: Safety }) {
  await q.query(`UPDATE file_request SET received = received + 1 WHERE scope_id = $1 AND id = $2`, [d.scope_id, d.id])
  await noteActivity(q, d.scope_id, null, 'request.received', f.fileId, { title: d.title })
  await emit(q, d.scope_id, 'entry.created', f.fileId, { requestId: d.id, versionId: f.versionId, safety: f.safety })
  if (d.notify_email) await queueReceived(q, config, d.scope_id, d.id, d.notify_email, d.title)
}
