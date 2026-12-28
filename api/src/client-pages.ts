import type { FastifyRequest } from 'fastify'
import type { Queryable } from './db.ts'
import { ApiError, notFound } from './errors.ts'
import { gavePassword } from './linkpass.ts'
import { outsideVersion, targetTakenDown } from './takedown.ts'

/**
 * Client pages: everything for one client in one place, without an account (docs/client-pages.md,
 * migration 0082). Visitors come in only through resolveClientPage(), which checks the password and
 * every reason to refuse. A page opens nothing by itself: it leads to the links of deliveries and
 * requests, and those check again.
 */
export interface ClientPageRow {
  scope_id: string
  id: string
  token: string
  name: string
  sender: string
  message: string | null
  logo_file_id: string | null
  logo_version_id: string | null
  password_hash: string | null
  pass_key: string
  created_by: string
  created_at: Date
  expires_at: Date
  revoked_at: Date | null
}
export const PAGE_COLUMNS = `p.scope_id, p.id, p.token, p.name, p.sender, p.message, p.logo_file_id, p.logo_version_id,
  p.password_hash, p.pass_key, p.created_by, p.created_at, p.expires_at, p.revoked_at`
export const PAGE_LIVE = 'p.revoked_at IS NULL AND p.expires_at > now()'

/**
 * Everyone in the workspace who may share can read a page's address, so nothing from a department goes
 * on one: true while no file of delivery d, or the folder of request r, belongs to a department.
 */
export const DELIVERY_FOR_ALL = `NOT EXISTS (SELECT 1 FROM delivery_item di JOIN entry de ON de.scope_id = di.scope_id AND de.id = di.file_id
  WHERE di.scope_id = d.scope_id AND di.delivery_id = d.id AND de.department_id IS NOT NULL)`
export const REQUEST_FOR_ALL = `NOT EXISTS (SELECT 1 FROM entry re WHERE re.scope_id = r.scope_id AND re.id = r.folder_id AND re.department_id IS NOT NULL)`

const notBlocked = (kind: 'delivery' | 'request', x: string) => `NOT EXISTS (SELECT 1 FROM takedown t
  WHERE t.scope_id = ${x}.scope_id AND t.target_kind = '${kind}' AND t.target_id = ${x}.id AND t.lifted_at IS NULL)`

const gone = () => new ApiError(404, 'link_unavailable', 'This link has ended or does not exist.')

/** The live page behind a token, before its password is asked. Only unlocking may use this. */
export async function findClientPage(q: Queryable, token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw notFound()
  const r = await q.query<ClientPageRow>(
    `SELECT ${PAGE_COLUMNS} FROM client_page p JOIN storage_scope s ON s.id = p.scope_id AND s.state = 'active'
     WHERE p.token = $1 AND ${PAGE_LIVE}`,
    [token],
  )
  const p = r.rows[0]
  if (!p || (await targetTakenDown(q, p.scope_id, 'client', p.id))) throw gone()
  return p
}

/** For the cookies of src/linkpass.ts, which are sent back only to this page. */
export const pagePass = (p: ClientPageRow) => ({ token: `client/${p.token}`, pass_key: p.pass_key })

/** Anyone with the token, after the password. */
export async function resolveClientPage(q: Queryable, req: FastifyRequest, token: string) {
  const p = await findClientPage(q, token)
  if (p.password_hash && !gavePassword(req, pagePass(p))) throw new ApiError(403, 'password_required', 'This link needs a password.')
  return p
}

/** What the client can open now, newest first. Everything that ended is left out, its name too. */
export async function openFor(q: Queryable, p: ClientPageRow) {
  const [sent, asked] = [
    await q.query<{ token: string; title: string; created_at: Date; expires_at: Date; files: number; answers: boolean; answer: 'approved' | 'changes' | null }>(
      `SELECT d.token, d.title, d.created_at, d.expires_at, d.answers,
         (SELECT count(*)::int FROM delivery_item i WHERE i.scope_id = d.scope_id AND i.delivery_id = d.id AND i.removed_at IS NULL) AS files,
         (SELECT a.answer FROM delivery_answer a WHERE a.scope_id = d.scope_id AND a.delivery_id = d.id ORDER BY a.created_at DESC, a.id LIMIT 1) AS answer
       FROM client_page_item x JOIN delivery d ON d.scope_id = x.scope_id AND d.id = x.delivery_id
       WHERE x.scope_id = $1 AND x.page_id = $2 AND d.revoked_at IS NULL AND d.expires_at > now()
         AND ${DELIVERY_FOR_ALL} AND ${notBlocked('delivery', 'd')} ORDER BY d.created_at DESC, d.id`,
      [p.scope_id, p.id],
    ),
    await q.query<{ token: string; title: string; expires_at: Date }>(
      `SELECT r.token, r.title, r.expires_at FROM client_page_item x JOIN file_request r ON r.scope_id = x.scope_id AND r.id = x.request_id
       JOIN entry f ON f.scope_id = r.scope_id AND f.id = r.folder_id AND f.state = 'active'
       WHERE x.scope_id = $1 AND x.page_id = $2 AND r.token IS NOT NULL AND r.expires_at > now()
         AND ${REQUEST_FOR_ALL} AND ${notBlocked('request', 'r')} ORDER BY r.created_at DESC, r.id`,
      [p.scope_id, p.id],
    ),
  ]
  return { sent: sent.rows, asked: asked.rows }
}

/** The logo as someone outside may see it, or null: in Trash, sensitive, blocked, or not known to be safe. */
export async function pageLogo(q: Queryable, p: ClientPageRow) {
  if (!p.logo_file_id || !p.logo_version_id) return null
  try {
    const { file, version } = await outsideVersion(q, p.scope_id, p.logo_file_id, p.logo_version_id)
    return file.sensitive || file.department_id || !LOGO_TYPES.includes(version.media_type) ? null : version
  } catch (e) {
    if (e instanceof ApiError) return null
    throw e
  }
}
/** Pictures every browser shows, and that cannot hold a script. */
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp']
