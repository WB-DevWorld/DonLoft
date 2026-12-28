import type { Queryable } from './db.ts'

/** What clients answered through review links (migration 0080, src/routes/answers.ts). */
interface AnswerRow {
  id: string
  link_id: string
  label: string | null
  version_id: string
  sequence: number | string
  sha256: string
  file_name: string
  answer: 'approved' | 'changes'
  name: string
  note: string | null
  created_at: Date | string
}

/** Answers of one workspace, newest first. */
export async function answersWhere(q: Queryable, scopeId: string, where: string, args: unknown[], limit = 500) {
  const r = await q.query<AnswerRow>(
    `SELECT a.id, a.link_id, l.label, a.version_id, v.sequence, encode(a.sha256, 'hex') AS sha256, a.file_name, a.answer, a.name, a.note, a.created_at
     FROM link_answer a JOIN file_link l ON l.scope_id = a.scope_id AND l.id = a.link_id
     JOIN file_version v ON v.scope_id = a.scope_id AND v.id = a.version_id
     WHERE a.scope_id = $1 AND ${where} ORDER BY a.created_at DESC, a.id LIMIT ${limit}`,
    [scopeId, ...args],
  )
  return r.rows
}
/** As the workspace's editors see it. */
export const toAnswer = (a: AnswerRow) => ({
  id: a.id,
  linkId: a.link_id,
  ...(a.label ? { label: a.label } : {}),
  versionId: a.version_id,
  versionNumber: Number(a.sequence),
  sha256: a.sha256,
  fileName: a.file_name,
  answer: a.answer,
  name: a.name,
  ...(a.note ? { note: a.note } : {}),
  createdAt: new Date(a.created_at).toISOString(),
})
/** What others with the same link see: not the note, which is for the owner. */
export const toVisitor = (a: AnswerRow) => ({ answer: a.answer, name: a.name, createdAt: new Date(a.created_at).toISOString() })

/** The last answer given through a link about the version it shows now. */
export async function lastAnswer(q: Queryable, scopeId: string, linkId: string, versionId: string) {
  const [a] = await answersWhere(q, scopeId, 'a.link_id = $2 AND a.version_id = $3', [linkId, versionId], 1)
  return a && toVisitor(a)
}
