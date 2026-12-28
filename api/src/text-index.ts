import type { Db, Queryable } from './db.ts'
import { DocumentsAway, type Documents } from './documents.ts'
import { Unmakeable, withSource } from './makers.ts'
import { safeSql } from './safety.ts'
import { readObject, type BlobStore } from './storage.ts'
import { ALL_TYPES, MAX_CHARS, MAX_READ_BYTES, plainWords, readableTypes, readWords, whole } from './words.ts'

/**
 * Keeps the words of each file's current version (table content_text, docs/text-search.md). Reading
 * follows the upload within moments. Every ten minutes `followFiles` compares the table with the files,
 * and that alone would be enough: it finds what is missing after a crash, a restore or a change of
 * version, and deletes what no file needs any more.
 */
const MAX_ATTEMPTS = 3

/** English word endings, so "invoices" finds "invoice". Words of other languages are found as written. */
const LANGUAGE = 'english'
const scopeWord = (scopeId: string) => `scope:${scopeId}`

/** Read this content's words soon. Inside the transaction that saves it. What cannot be read here is dropped when its turn comes. */
export const queueWords = (q: Queryable, scopeId: string, contentId: string) =>
  q.query(
    `INSERT INTO content_text (scope_id, content_id) SELECT scope_id, id FROM content
     WHERE scope_id = $1 AND id = $2 AND media_type = ANY($3::text[]) AND byte_length BETWEEN 1 AND $4 ON CONFLICT DO NOTHING`,
    [scopeId, contentId, ALL_TYPES, MAX_READ_BYTES],
  )

/** For content c: some file that is not gone has it as its current version. */
const CURRENT = `EXISTS (SELECT 1 FROM file_version v JOIN entry e ON e.scope_id = v.scope_id AND e.current_version_id = v.id AND e.state <> 'purged'
  WHERE v.scope_id = c.scope_id AND v.content_id = c.id)`

/** Delete the words of files that are gone, blocked, or have a newer version, and queue what is missing. */
export async function followFiles(db: Db, documents: Documents | null, limit = 5000) {
  const gone = await db.query(
    // An upload that is just being saved has its words queued a moment before it has a version.
    `DELETE FROM content_text t USING content c WHERE c.scope_id = t.scope_id AND c.id = t.content_id
       AND t.created_at < now() - interval '1 minute' AND NOT (${safeSql('c')} AND ${CURRENT})`,
  )
  const missing = await db.query(
    `INSERT INTO content_text (scope_id, content_id)
     SELECT c.scope_id, c.id FROM content c
     WHERE c.media_type = ANY($1::text[]) AND c.byte_length BETWEEN 1 AND $2 AND ${safeSql('c')}
       AND NOT EXISTS (SELECT 1 FROM content_text t WHERE t.scope_id = c.scope_id AND t.content_id = c.id) AND ${CURRENT}
     LIMIT $3 ON CONFLICT DO NOTHING`,
    [readableTypes(documents), MAX_READ_BYTES, limit],
  )
  return { deleted: gone.rowCount, queued: missing.rowCount }
}

interface Claimed {
  scope_id: string
  content_id: string
  attempts: number
  media_type: string
  safe: boolean
  account_id: string | null
  locator: string | null
  byte_length: number
}
async function claim(db: Db): Promise<Claimed | undefined> {
  // A file that stopped the server on every try is given up.
  await db.query(`UPDATE content_text SET state = 'failed', reason = 'interrupted', lease_until = NULL WHERE state = 'reading' AND lease_until < now() AND attempts >= $1`, [
    MAX_ATTEMPTS,
  ])
  const r = await db.query<Claimed>(
    `UPDATE content_text t SET state = 'reading', attempts = attempts + 1, lease_until = now() + interval '10 minutes'
     FROM (SELECT scope_id, content_id FROM content_text
           WHERE (state = 'waiting' AND next_attempt_at <= now()) OR (state = 'reading' AND lease_until < now())
           ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) due
     JOIN content c ON c.scope_id = due.scope_id AND c.id = due.content_id
     LEFT JOIN placement p ON p.scope_id = c.scope_id AND p.content_id = c.id AND p.preferred AND p.status = 'verified'
     WHERE t.scope_id = due.scope_id AND t.content_id = due.content_id
     RETURNING t.scope_id, t.content_id, t.attempts, c.media_type, ${safeSql('c')} AS safe, p.account_id, p.locator, c.byte_length`,
  )
  return r.rows[0]
}

let running: Promise<number> | null = null
let again = false
/** Read what is due, one file at a time. Every copy of the API does; calls in one process share a run. */
export function readDueWords(db: Db, store: BlobStore, documents: Documents | null = null, limit = 200): Promise<number> {
  // A file saved just as a run ends would wait for the next minute.
  again = true
  running ??= (async () => {
    let n = 0
    while (again) {
      again = false
      n += await readAll(db, store, documents, limit)
    }
    return n
  })().finally(() => {
    running = null
  })
  return running
}

async function readAll(db: Db, store: BlobStore, documents: Documents | null, limit: number) {
  const types = readableTypes(documents)
  let n = 0
  for (; n < limit; n++) {
    const job = await claim(db)
    if (!job) break
    const mine = [job.scope_id, job.content_id, job.attempts]
    const MINE = `WHERE scope_id = $1 AND content_id = $2 AND attempts = $3 AND state = 'reading'`
    try {
      if (!job.locator || !job.safe || !types.includes(job.media_type)) {
        await db.query(`DELETE FROM content_text ${MINE}`, mine)
        continue
      }
      const words = plainWords(await withSource(await readObject(store, { account_id: job.account_id!, locator: job.locator, byte_length: Number(job.byte_length) }), (file) => readWords(job.media_type, file, documents)))
      if (words) await save(db, job, words)
      else await db.query(`UPDATE content_text SET state = 'none', reason = 'no words', lease_until = NULL ${MINE}`, mine)
    } catch (e) {
      if (e instanceof DocumentsAway) {
        // Says nothing about the file.
        await db.query(`UPDATE content_text SET state = 'waiting', attempts = attempts - 1, lease_until = NULL, next_attempt_at = now() + interval '1 minute' ${MINE}`, mine)
        continue
      }
      const state = e instanceof Unmakeable ? 'none' : job.attempts >= MAX_ATTEMPTS ? 'failed' : 'waiting'
      await db.query(
        `UPDATE content_text SET state = $4, reason = $5, lease_until = NULL, next_attempt_at = now() + attempts * interval '1 minute' ${MINE}`,
        [...mine, state, (e as Error).message.slice(0, 200)],
      )
    }
  }
  return n
}

/** PostgreSQL keeps at most 1 MB of different words for one file, so a very wordy one is kept in part. */
async function save(db: Db, job: Claimed, words: string) {
  for (let length = MAX_CHARS; ; length = Math.floor(length / 2)) {
    try {
      await db.query(
        `UPDATE content_text SET state = 'done', reason = NULL, lease_until = NULL,
           words = to_tsvector('${LANGUAGE}', $4) || array_to_tsvector(ARRAY[$5::text])
         WHERE scope_id = $1 AND content_id = $2 AND attempts = $3 AND state = 'reading'`,
        [job.scope_id, job.content_id, job.attempts, whole(words.slice(0, length)), scopeWord(job.scope_id)],
      )
      return
    } catch (e) {
      // program_limit_exceeded: string is too long for tsvector
      if ((e as { code?: string }).code !== '54000' || length < 1000) throw e
    }
  }
}

/**
 * SQL for a search in one workspace: parameter `words` as people type it, with the last word possibly
 * unfinished. Quotes keep words together, a minus leaves a word out.
 */
export const textQuery = (words: string) => {
  const q = `websearch_to_tsquery('${LANGUAGE}', ${words})`
  // The text of a query ends with a quote exactly when its last part is a plain word.
  return `(CASE WHEN ${q}::text LIKE '%''' AND ${words} !~ '["\\s]$' THEN (${q}::text || ':*')::tsquery ELSE ${q} END)`
}
/** SQL: the word that every file of this workspace has. */
export const inScope = (scope: string) => `quote_literal('scope:' || ${scope})::tsquery`
