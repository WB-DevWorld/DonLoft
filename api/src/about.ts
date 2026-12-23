import { z } from 'zod'
import type { Queryable } from './db.ts'
import { badRequest } from './errors.ts'

/** What the workspace says about one version (migration 0015). Shown to everyone who may open it. */
export interface About {
  origin?: 'own' | 'ai' | 'licensed' | 'creator'
  credit?: string
  licence?: string
  description?: string
  transcript?: string
}

/** Select this beside a file_version called `v`. Null when nothing was said. */
export const ABOUT = `(SELECT jsonb_strip_nulls(jsonb_build_object('origin', a.origin, 'credit', a.credit,
    'licence', a.licence, 'description', a.description, 'transcript', a.transcript))
  FROM version_about a WHERE a.scope_id = v.scope_id AND a.version_id = v.id) AS about`

/** For an answer: the field is left out when nothing was said. */
export const withAbout = (about: About | null | undefined) => (about ? { about } : {})

// Control characters have no place in text shown to other people; new lines and tabs do.
const clean = (s: string) =>
  s
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
const text = (max: number) =>
  z
    .string()
    .transform(clean)
    .pipe(z.string().max(max))
    .optional()

export const AboutBody = z
  .object({
    origin: z.enum(['own', 'ai', 'licensed', 'creator']).optional(),
    credit: text(200),
    licence: text(500),
    description: text(1000),
    transcript: text(16_000),
  })
  .strict()

/** Replace what is said about a version. An empty body takes everything away. */
export async function saveAbout(
  q: Queryable,
  scopeId: string,
  versionId: string,
  principalId: string,
  body: z.infer<typeof AboutBody>,
) {
  if ((body.origin === 'licensed' || body.origin === 'creator') && !body.credit)
    throw badRequest('credit_required', 'Name who to credit for this file.')
  if (body.origin === 'licensed' && !body.licence)
    throw badRequest('licence_required', 'Say which licence covers this file.')
  const values = [body.origin, body.credit, body.licence, body.description, body.transcript].map((v) => v || null)
  if (values.every((v) => v === null)) {
    await q.query(`DELETE FROM version_about WHERE scope_id = $1 AND version_id = $2`, [scopeId, versionId])
    return
  }
  await q.query(
    `INSERT INTO version_about (scope_id, version_id, updated_by, origin, credit, licence, description, transcript)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (scope_id, version_id) DO UPDATE
     SET updated_by = $3, origin = $4, credit = $5, licence = $6, description = $7, transcript = $8, updated_at = now()`,
    [scopeId, versionId, principalId, ...values],
  )
}

/** A new version with the same contents says the same. */
export async function carryAbout(q: Queryable, scopeId: string, from: string, to: string) {
  await q.query(
    `INSERT INTO version_about (scope_id, version_id, updated_by, updated_at, origin, credit, licence, description, transcript)
     SELECT scope_id, $3, updated_by, updated_at, origin, credit, licence, description, transcript
     FROM version_about WHERE scope_id = $1 AND version_id = $2`,
    [scopeId, from, to],
  )
}
