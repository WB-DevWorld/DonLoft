import type { FastifyRequest } from 'fastify'
import type { Queryable } from './db.ts'
import { ApiError, notFound } from './errors.ts'
import { gavePassword } from './linkpass.ts'
import { outsideVersion, targetTakenDown } from './takedown.ts'

/**
 * Deliveries: several files, or a folder, in one link that opens without an account
 * (docs/35-deliveries.md, migration 0077). Everything that opens one goes through resolveDelivery() or
 * resolveDeliveryFile(), because the password and every reason to refuse a file are checked there.
 */
export interface DeliveryRow {
  scope_id: string
  id: string
  token: string
  title: string
  message: string | null
  password_hash: string | null
  pass_key: string
  max_downloads: number | null
  downloads: number
  last_download_at: Date | null
  answers: boolean
  created_by: string
  created_at: Date
  expires_at: Date
  revoked_at: Date | null
}
export const DELIVERY_COLUMNS = `d.scope_id, d.id, d.token, d.title, d.message, d.password_hash, d.pass_key, d.max_downloads,
  d.downloads, d.last_download_at, d.answers, d.created_by, d.created_at, d.expires_at, d.revoked_at`
export const DELIVERY_LIVE = 'd.revoked_at IS NULL AND d.expires_at > now()'

export interface DeliveryItemRow {
  position: number
  file_id: string
  version_id: string
  name: string
  folder: string
}

const gone = () => new ApiError(404, 'link_unavailable', 'This link has ended or does not exist.')

/** The live delivery behind a token, before its password is asked. Only unlocking may use this. */
export async function findDelivery(q: Queryable, token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw notFound()
  const r = await q.query<DeliveryRow>(
    `SELECT ${DELIVERY_COLUMNS} FROM delivery d JOIN storage_scope s ON s.id = d.scope_id AND s.state = 'active'
     WHERE d.token = $1 AND ${DELIVERY_LIVE}`,
    [token],
  )
  const d = r.rows[0]
  if (!d || (await targetTakenDown(q, d.scope_id, 'delivery', d.id))) throw gone()
  return d
}

/** For the cookies of src/linkpass.ts, which are sent back only to this delivery. */
export const passable = (d: DeliveryRow) => ({ token: `delivery/${d.token}`, pass_key: d.pass_key })

async function opened(q: Queryable, req: FastifyRequest, token: string) {
  const d = await findDelivery(q, token)
  if (d.password_hash && !gavePassword(req, passable(d))) throw new ApiError(403, 'password_required', 'This link needs a password.')
  return d
}
const itemsOf = async (q: Queryable, d: DeliveryRow, versionId: string | null) =>
  (
    await q.query<DeliveryItemRow>(
      `SELECT position, file_id, version_id, name, folder FROM delivery_item
       WHERE scope_id = $1 AND delivery_id = $2 AND removed_at IS NULL AND ($3::text IS NULL OR version_id::text = lower($3)) ORDER BY position`,
      [d.scope_id, d.id, versionId],
    )
  ).rows

/** One file as someone outside may read it, or null: in Trash, sensitive, blocked, or not known to be safe. */
async function readable(q: Queryable, scopeId: string, item: DeliveryItemRow) {
  try {
    const { file, version } = await outsideVersion(q, scopeId, item.file_id, item.version_id)
    return file.sensitive ? null : { item, version }
  } catch (e) {
    if (e instanceof ApiError) return null
    throw e
  }
}
export type DeliveredFile = NonNullable<Awaited<ReturnType<typeof readable>>>

/** Anyone with the token: the delivery and those of its files that can be opened now. No owner details. */
export async function resolveDelivery(q: Queryable, req: FastifyRequest, token: string) {
  const delivery = await opened(q, req, token)
  const files: DeliveredFile[] = []
  for (const item of await itemsOf(q, delivery, null)) {
    const f = await readable(q, delivery.scope_id, item)
    if (f) files.push(f)
  }
  if (!files.length) throw gone()
  return { delivery, files }
}

/** The same for one file in it, by its version. */
export async function resolveDeliveryFile(q: Queryable, req: FastifyRequest, token: string, versionId: string) {
  const delivery = await opened(q, req, token)
  const item = (await itemsOf(q, delivery, versionId))[0]
  const file = item && (await readable(q, delivery.scope_id, item))
  if (!file) throw notFound()
  return { delivery, file }
}
