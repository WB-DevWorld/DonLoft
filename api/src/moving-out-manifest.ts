import { Readable } from 'node:stream'
import type { Queryable, Row } from './db.ts'
import type { Counts, JobRow } from './moving-out.ts'
import type { OpenTarget } from './target.ts'

/*
 * The records that travel with a workspace's files (docs/32-moving-out.md): enough to rebuild
 * folders, versions, descriptions and who had access somewhere else. Secret links, sign-in details
 * and other people's private marks stay out. Access is a description for people, not permissions
 * another service would obey.
 */
const PAGE = 1000
const FILES = `(SELECT DISTINCT entry_id FROM export_item WHERE scope_id = $1 AND job_id = $2 AND kind = 'version')`
const person = (column: string) => `(SELECT coalesce(display_name, '') FROM principal WHERE id = ${column})`

/** Each list: rows of { row }, in order of a uuid `key`, read a page at a time. */
const LISTS: Record<string, Record<string, string>> = {
  'folders.json': {
    folders: `SELECT i.ref AS key, json_build_object('id', i.entry_id, 'parentId', i.parent_id, 'name', i.name, 'path', i.path,
        'inTrash', i.trashed, 'createdAt', e.created_at, 'modifiedAt', e.modified_at) AS row
      FROM export_item i JOIN entry e ON e.scope_id = i.scope_id AND e.id = i.entry_id
      WHERE i.scope_id = $1 AND i.job_id = $2 AND i.kind = 'folder'`,
  },
  'files.json': {
    files: `SELECT f.entry_id AS key, json_build_object('id', f.entry_id, 'parentId', f.parent_id, 'name', f.name,
        'path', f.path, 'inTrash', f.trashed, 'versions', f.n, 'createdAt', e.created_at, 'modifiedAt', e.modified_at,
        'addedBy', ${person('e.created_by')}) AS row
      FROM (SELECT DISTINCT ON (entry_id) entry_id, parent_id, name, path, trashed, count(*) OVER (PARTITION BY entry_id) AS n
        FROM export_item WHERE scope_id = $1 AND job_id = $2 AND kind = 'version' ORDER BY entry_id, is_current DESC) f
      JOIN entry e ON e.scope_id = $1 AND e.id = f.entry_id`,
  },
  'versions.json': {
    versions: `SELECT i.ref AS key, json_build_object('id', i.ref, 'fileId', i.entry_id, 'number', v.sequence, 'current', i.is_current,
        'path', i.path, 'bytes', i.bytes, 'sha256', encode(c.sha256, 'hex'), 'mediaType', c.media_type, 'createdAt', v.created_at,
        'addedBy', ${person('v.created_by')}, 'restoredFrom', v.restored_from, 'result', i.state, 'reason', i.reason) AS row
      FROM export_item i JOIN file_version v ON v.scope_id = i.scope_id AND v.id = i.ref
      JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
      WHERE i.scope_id = $1 AND i.job_id = $2 AND i.kind = 'version'`,
  },
  'metadata.json': {
    descriptions: `SELECT a.version_id AS key, json_build_object('versionId', a.version_id, 'fileId', i.entry_id, 'origin', a.origin,
        'credit', a.credit, 'licence', a.licence, 'description', a.description, 'transcript', a.transcript) AS row
      FROM version_about a JOIN export_item i ON i.scope_id = a.scope_id AND i.ref = a.version_id AND i.job_id = $2 WHERE a.scope_id = $1`,
    // Marks are personal: only those of the person who asked for this copy.
    marks: `SELECT m.entry_id AS key, json_build_object('itemId', m.entry_id, 'starred', m.starred, 'color', m.color, 'tags', m.tags) AS row
      FROM entry_mark m WHERE m.scope_id = $1 AND m.principal_id = (SELECT created_by FROM export_job WHERE scope_id = $1 AND id = $2)
        AND m.entry_id IN (SELECT entry_id FROM export_item WHERE scope_id = $1 AND job_id = $2)`,
  },
  'permissions.json': {
    members: `SELECT b.principal_id AS key, json_build_object('name', ${person('b.principal_id')}, 'role', b.role, 'status', b.status) AS row
      FROM scope_binding b WHERE b.scope_id = $1 AND $2::uuid IS NOT NULL AND b.status IN ('active', 'pending')`,
    people: `SELECT g.id AS key, json_build_object('fileId', g.file_id, 'versionId', g.version_id, 'name', ${person('g.principal_id')},
        'role', g.role, 'givenBy', ${person('g.created_by')}, 'givenAt', g.created_at, 'endsAt', g.expires_at) AS row
      FROM access_grant g WHERE g.scope_id = $1 AND g.file_id IN ${FILES} AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())`,
    invitations: `SELECT v.id AS key, json_build_object('fileId', v.file_id, 'versionId', v.version_id, 'for', v.label, 'email', v.email,
        'role', v.role, 'endsAt', v.expires_at) AS row
      FROM access_invite v WHERE v.scope_id = $1 AND v.file_id IN ${FILES} AND v.revoked_at IS NULL AND v.claimed_at IS NULL AND v.expires_at > now()`,
  },
  'publications.json': {
    links: `SELECT l.id AS key, json_build_object('fileId', l.file_id, 'kind', l.kind, 'shows', l.mode, 'versionId', l.version_id, 'name', l.name,
        'comments', l.comments, 'createdAt', l.created_at, 'endsAt', l.expires_at) AS row
      FROM file_link l WHERE l.scope_id = $1 AND l.file_id IN ${FILES} AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > now())`,
    answers: `SELECT a.id AS key, json_build_object('fileId', a.file_id, 'versionId', a.version_id, 'sha256', encode(a.sha256, 'hex'),
        'fileName', a.file_name, 'answer', a.answer, 'name', a.name, 'note', a.note, 'at', a.created_at) AS row
      FROM link_answer a WHERE a.scope_id = $1 AND a.file_id IN ${FILES}`,
    deliveryAnswers: `SELECT a.id AS key, json_build_object('delivery', d.title, 'answer', a.answer, 'name', a.name, 'note', a.note, 'at', a.created_at,
        'files', (SELECT json_agg(json_build_object('fileId', i.file_id, 'versionId', i.version_id, 'sha256', encode(i.sha256, 'hex'), 'name', i.name) ORDER BY i.name, i.file_id)
          FROM delivery_answer_item i WHERE i.scope_id = a.scope_id AND i.answer_id = a.id)) AS row
      FROM delivery_answer a JOIN delivery d ON d.scope_id = a.scope_id AND d.id = a.delivery_id WHERE a.scope_id = $1 AND $2::uuid IS NOT NULL`,
    deliveries: `SELECT d.id AS key, json_build_object('title', d.title, 'message', d.message, 'createdAt', d.created_at, 'endsAt', d.expires_at,
        'files', (SELECT json_agg(json_build_object('fileId', i.file_id, 'versionId', i.version_id, 'name', i.name, 'folder', i.folder) ORDER BY i.position)
          FROM delivery_item i WHERE i.scope_id = d.scope_id AND i.delivery_id = d.id AND i.removed_at IS NULL)) AS row
      FROM delivery d WHERE d.scope_id = $1 AND $2::uuid IS NOT NULL AND d.revoked_at IS NULL AND d.expires_at > now()`,
    clientPages: `SELECT p.id AS key, json_build_object('client', p.name, 'from', p.sender, 'message', p.message, 'createdAt', p.created_at, 'endsAt', p.expires_at,
        'shows', (SELECT json_agg(coalesce(d.title, r.title) ORDER BY x.added_at) FROM client_page_item x
          LEFT JOIN delivery d ON d.scope_id = x.scope_id AND d.id = x.delivery_id LEFT JOIN file_request r ON r.scope_id = x.scope_id AND r.id = x.request_id
          WHERE x.scope_id = p.scope_id AND x.page_id = p.id)) AS row
      FROM client_page p WHERE p.scope_id = $1 AND $2::uuid IS NOT NULL AND p.revoked_at IS NULL AND p.expires_at > now()`,
    collections: `SELECT c.id AS key, json_build_object('id', c.id, 'draft', c.draft, 'published', c.published, 'publishedAt', c.published_at) AS row
      FROM collection c WHERE c.scope_id = $1 AND $2::uuid IS NOT NULL`,
    fileRequests: `SELECT r.id AS key, json_build_object('title', r.title, 'folderId', r.folder_id, 'endsAt', r.expires_at, 'received', r.received) AS row
      FROM file_request r WHERE r.scope_id = $1 AND $2::uuid IS NOT NULL`,
  },
  'external-references.json': {
    apps: `SELECT h.id AS key, json_build_object('app', s.label, 'fileId', h.file_id, 'versionId', h.version_id, 'note', h.note,
        'givenAt', h.created_at, 'endsAt', coalesce(h.ended_at, h.expires_at), 'fetchedAt', h.fetched_at) AS row
      FROM file_handoff h JOIN storage_scope s ON s.id = h.app_scope_id WHERE h.scope_id = $1 AND h.file_id IN ${FILES}`,
  },
  'comments.json': {
    threads: `SELECT t.id AS key, json_build_object('id', t.id, 'fileId', t.file_id, 'versionId', t.version_id, 'place', t.anchor, 'resolved', t.resolved,
        'messages', (SELECT coalesce(json_agg(json_build_object('from', m.author, 'name', ${person('m.principal_id')}, 'text', m.body, 'at', m.created_at)
          ORDER BY m.created_at, m.id), '[]') FROM comment_message m WHERE m.scope_id = t.scope_id AND m.thread_id = t.id)) AS row
      FROM comment_thread t WHERE t.scope_id = $1 AND t.file_id IN ${FILES}`,
  },
  'audit-export.json': {
    events: `SELECT a.id AS key, json_build_object('at', a.at, 'who', ${person('a.actor_id')}, 'action', a.action, 'itemId', a.item_id, 'itemName', a.item_name) AS row
      FROM activity a WHERE a.scope_id = $1 AND $2::uuid IS NOT NULL`,
  },
}

async function* pages<T extends Row & { key: string }>(q: Queryable, sql: string, job: JobRow) {
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const { rows } = await q.query<T>(`SELECT * FROM (${sql}) x WHERE key > $3::uuid ORDER BY key LIMIT ${PAGE}`, [job.scope_id, job.id, after])
    yield* rows
    if (rows.length < PAGE) return
    after = rows.at(-1)!.key
  }
}

async function* asJson(q: Queryable, job: JobRow, lists: Record<string, string>) {
  yield `{\n"format": "donloft-move-v1",\n"workspaceId": ${JSON.stringify(job.scope_id)}`
  for (const [name, sql] of Object.entries(lists)) {
    yield `,\n${JSON.stringify(name)}: [`
    let first = true
    for await (const { row } of pages<{ key: string; row: unknown }>(q, sql, job)) {
      yield `${first ? '' : ','}\n${JSON.stringify(row)}`
      first = false
    }
    yield ']'
  }
  yield '\n}\n'
}

/** `sha256sum -c manifests/checksums.sha256`, run in the folder, checks every copied file. */
async function* checksums(q: Queryable, job: JobRow) {
  const sql = `SELECT i.ref AS key, encode(c.sha256, 'hex') AS sha, i.path FROM export_item i
    JOIN file_version v ON v.scope_id = i.scope_id AND v.id = i.ref JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
    WHERE i.scope_id = $1 AND i.job_id = $2 AND i.state = 'copied'`
  for await (const x of pages<{ key: string; sha: string; path: string }>(q, sql, job)) yield `${x.sha}  ${x.path}\n`
}

const readme = (job: JobRow, c: Counts) => `DonLoft workspace copy

What is here
  Files/                         current version of each file, in its folders
  Versions/v1/, v2/, ...         earlier versions, with the same folders below
  Trash/                         items that were in Trash, if you chose them
  Long paths/                    files whose full path is too long for an object name
  manifests/                     the records below

Result
  File versions copied and checked: ${c.copied} of ${c.versions}
  Failed: ${c.failed}
  Skipped, because they were deleted meanwhile or blocked as unsafe: ${c.skipped}
  See manifests/report.json for each one that is not here.

This copy holds what was in the workspace on ${new Date(job.created_at).toISOString()}. Files added or changed after
that are not in it. Nothing was removed from DonLoft.

Records
  files.json, folders.json       names, folders and dates
  versions.json                  every version with its size, SHA-256 and result
  metadata.json                  descriptions, credits, transcripts, and your own stars and tags
  permissions.json               who had access. A description only: give access again in the new place
  publications.json              review links, public pages, deliveries, what clients answered, client pages, collections and file requests, without their addresses
  external-references.json       files handed to connected apps
  comments.json                  review comments
  audit-export.json              the workspace's history
  checksums.sha256               check all files: sha256sum -c manifests/checksums.sha256
  report.json                    the result of this copy

These records hold names and email addresses. Keep them private.
`
export const STARTED = `DonLoft is copying a workspace into this folder. This text is replaced when it has finished.`

export async function manifests(q: Queryable, job: JobRow, counts: Counts, target: OpenTarget) {
  const written: Record<string, string> = {}
  const write = async (path: string, body: AsyncIterable<unknown>, type: string) => {
    const sent = await target.put(path, body, type)
    await target.verify(path, sent)
    written[path] = sent.sha256.toString('hex')
  }
  for (const [name, lists] of Object.entries(LISTS)) await write(`manifests/${name}`, asJson(q, job, lists), 'application/json')
  await write('manifests/checksums.sha256', checksums(q, job), 'text/plain; charset=utf-8')
  const notCopied = await q.query<{ row: unknown }>(
    `SELECT json_build_object('versionId', ref, 'fileId', entry_id, 'path', path, 'result', state, 'reason', reason) AS row
     FROM export_item WHERE scope_id = $1 AND job_id = $2 AND state IN ('failed', 'skipped') ORDER BY path`,
    [job.scope_id, job.id],
  )
  const report = {
    format: 'donloft-move-v1',
    workspaceId: job.scope_id,
    startedAt: job.created_at,
    finishedAt: new Date(),
    target: { endpoint: job.target.endpoint, bucket: job.target.bucket, folder: job.target.folder },
    selection: job.selection,
    ...counts,
    check: 'Every copied file was read back from this storage and its SHA-256 matched.',
    notCopied: notCopied.rows.map((r) => r.row),
    records: { ...written },
  }
  await write('README.txt', Readable.from([readme(job, counts)]), 'text/plain; charset=utf-8')
  await write('manifests/report.json', Readable.from([JSON.stringify(report, null, 2) + '\n']), 'application/json')
}
