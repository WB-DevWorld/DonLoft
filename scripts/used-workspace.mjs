// Makes a workspace look as if it had been used for years, in a throwaway database: Trash, earlier
// versions, ended links and shares, answered comments and a long history. What is over must not slow
// down what is open. Used by load-test.mjs and speed-test.mjs.

const TRASHED = 5_000
const VERSIONS = 40 // earlier ones, for each of 200 files
const ENDED = 5_000 // of every kind of sharing
const EVENTS = 100_000

/** `db`: a connected pg client. The workspace needs one file or more. */
export async function age(db, scope) {
  const owner = `(SELECT created_by FROM entry WHERE scope_id = '${scope}' LIMIT 1)`
  await db.query('BEGIN')
  await db.query('SET CONSTRAINTS ALL DEFERRED')
  await db.query(`CREATE TEMP TABLE live ON COMMIT DROP AS
    SELECT e.id, e.current_version_id AS version, e.display_name AS name, row_number() OVER (ORDER BY e.id) AS n
    FROM entry e WHERE e.scope_id = '${scope}' AND e.kind = 'file' AND e.state = 'active'`)
  const pick = `JOIN live f ON f.n = 1 + g.i % (SELECT count(*) FROM live)`
  const steps = [
    // Trash, and the folders some of it was in.
    `CREATE TEMP TABLE old ON COMMIT DROP AS SELECT i, gen_random_uuid() AS id, gen_random_uuid() AS version, gen_random_uuid() AS content FROM generate_series(1, ${TRASHED}) i`,
    `INSERT INTO content (scope_id, id, byte_length, sha256, media_type, verified_at) SELECT '${scope}', content, 1000 + i, sha256(content::text::bytea), 'application/pdf', now() FROM old`,
    `INSERT INTO entry (scope_id, id, kind, display_name, normalized_name, current_version_id, created_by, state, trashed_at)
      SELECT '${scope}', id, 'file', 'Old ' || i || '.pdf', 'old ' || i || '.pdf', version, ${owner}, 'trashed', now() - interval '1 day' FROM old`,
    `INSERT INTO file_version (scope_id, id, file_id, sequence, content_id, created_by) SELECT '${scope}', version, id, 1, content, ${owner} FROM old`,
    `INSERT INTO entry (scope_id, kind, display_name, normalized_name, created_by, state, trashed_at)
      SELECT '${scope}', 'folder', 'Old folder ' || i, 'old folder ' || i, ${owner}, 'trashed', now() - interval '1 day' FROM generate_series(1, 200) i`,
    // Earlier versions. The one shown now moves to the end.
    `UPDATE file_version v SET sequence = ${VERSIONS} + 1000 FROM live f WHERE v.scope_id = '${scope}' AND v.id = f.version`,
    `INSERT INTO file_version (scope_id, file_id, sequence, content_id, created_by, created_at)
      SELECT '${scope}', f.id, i, v.content_id, ${owner}, now() - make_interval(days => 400 - i)
      FROM live f JOIN file_version v ON v.scope_id = '${scope}' AND v.id = f.version, generate_series(1, ${VERSIONS}) i WHERE f.n <= 200`,
    // Links, deliveries and shares that ended.
    `INSERT INTO file_link (scope_id, file_id, kind, token, mode, version_id, name, created_by, created_at, expires_at, revoked_at)
      SELECT '${scope}', f.id, 'review', md5('review' || g.i || '${scope}'), 'pinned', f.version, f.name, ${owner}, now() - interval '90 days', now() - interval '60 days', CASE WHEN g.i % 2 = 0 THEN now() - interval '70 days' END
      FROM generate_series(1, ${ENDED}) g(i) ${pick}`,
    `CREATE TEMP TABLE sent ON COMMIT DROP AS SELECT i, gen_random_uuid() AS id FROM generate_series(1, ${ENDED}) i`,
    `INSERT INTO delivery (scope_id, id, token, title, created_by, created_at, expires_at, revoked_at)
      SELECT '${scope}', id, md5('delivery' || i || '${scope}'), 'Sent ' || i, ${owner}, now() - interval '90 days', now() - interval '60 days', CASE WHEN i % 2 = 0 THEN now() - interval '70 days' END FROM sent`,
    `INSERT INTO delivery_item (scope_id, delivery_id, "position", file_id, version_id, name)
      SELECT '${scope}', s.id, k, f.id, f.version, f.name FROM sent s, generate_series(0, 3) k JOIN live f ON true
      WHERE f.n = 1 + (s.i + k) % (SELECT count(*) FROM live)`,
    `CREATE TEMP TABLE friend ON COMMIT DROP AS SELECT i, gen_random_uuid() AS id FROM generate_series(1, 100) i`,
    `INSERT INTO principal (id, kind, person_ref, display_name) SELECT id, 'person', 'dev:friend' || i || '${scope}', 'Friend ' || i FROM friend`,
    `INSERT INTO access_grant (scope_id, file_id, principal_id, role, created_by, created_at, revoked_at)
      SELECT '${scope}', f.id, p.id, 'viewer', ${owner}, now() - interval '90 days', now() - interval '60 days'
      FROM generate_series(1, ${ENDED}) g(i) JOIN friend p ON p.i = 1 + g.i % 100 JOIN live f ON f.n = 1 + g.i % (SELECT count(*) FROM live)`,
    // Comments that were answered.
    `CREATE TEMP TABLE talk ON COMMIT DROP AS SELECT i, gen_random_uuid() AS id FROM generate_series(1, ${ENDED}) i`,
    `INSERT INTO comment_thread (scope_id, id, file_id, version_id, resolved, created_at) SELECT '${scope}', t.id, f.id, f.version, true, now() - interval '60 days'
      FROM (SELECT i, id FROM talk) t JOIN live f ON f.n = 1 + t.i % (SELECT count(*) FROM live)`,
    `INSERT INTO comment_message (scope_id, id, thread_id, author, principal_id, body, created_at) SELECT '${scope}', gen_random_uuid(), id, 'owner', ${owner}, 'Done, thank you. The new version has it.', now() - interval '60 days' FROM talk`,
    `INSERT INTO activity (scope_id, at, actor_id, action, item_id, item_name)
      SELECT '${scope}', now() - make_interval(mins => 5 * g.i), ${owner}, 'file.uploaded', f.id, f.name FROM generate_series(1, ${EVENTS}) g(i) ${pick}`,
  ]
  for (const s of steps) await db.query(s)
  await db.query('COMMIT')
  await db.query('ANALYZE')
}
