// How much one copy of the API can carry, measured on a throwaway database and folder.
// NEVER point this at a shared server: it makes its own database, fills it, and drops it again.
//   npm --prefix api run build
//   LOAD_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/load-test.mjs
// LOAD_SECONDS (default 3) is the length of each step. Takes about a minute.
// The client shares the computer with the API and the database, so real capacity is a little higher.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import { cpus, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

const pg = createRequire(new URL('../api/package.json', import.meta.url))('pg')
const admin = process.env.LOAD_DATABASE_URL
if (!admin || !['127.0.0.1', 'localhost', '::1'].includes(new URL(admin).hostname))
  throw new Error(
    'Set LOAD_DATABASE_URL to a PostgreSQL server on this computer. Other servers are refused.',
  )
const SECONDS = Number(process.env.LOAD_SECONDS ?? 3)
const PEOPLE = 2000
const FILES = 100 // in an ordinary person's workspace
const BIG = 50_000 // in the largest one
const PORT = 8798
const work = mkdtempSync(join(tmpdir(), 'donloft-load-'))
const name = `donloft_load_${randomBytes(4).toString('hex')}`
const url = Object.assign(new URL(admin), { pathname: '/' + name }).href
const root = new pg.Client({ connectionString: admin })
await root.connect()
await root.query(`CREATE DATABASE ${name}`)
const db = new pg.Client({ connectionString: url })
const api = spawn(process.execPath, ['dist/main.js'], {
  cwd: 'api',
  env: {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    DATABASE_URL: url,
    DONLOFT_AUTH_MODE: 'dev',
    DONLOFT_STORAGE_DIR: join(work, 'objects'),
    // Nearly every request here comes from one address; the limits are looked at apart from capacity.
    DONLOFT_CLIENT_IP_HEADER: 'cf-connecting-ip',
    DONLOFT_RATE_LIMIT_PER_PERSON: '1000000000',
    DONLOFT_RATE_LIMIT_PER_IP: '1000000000',
    DONLOFT_DEFAULT_QUOTA_BYTES: String(1024 ** 4),
  },
  stdio: ['ignore', 'ignore', 'inherit'],
})

const agent = new http.Agent({ keepAlive: true, maxSockets: 2000 })
/** One request; resolves to status and body. */
const send = (method, path, person, body, headers = {}) =>
  new Promise((done, fail) => {
    const json = body && !Buffer.isBuffer(body)
    const data = json ? Buffer.from(JSON.stringify(body)) : body
    const req = http.request(
      {
        agent,
        host: '127.0.0.1',
        port: PORT,
        method,
        path,
        headers: {
          ...(person ? { 'X-Dev-Person': person } : {}),
          ...(method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() }),
          ...(data
            ? {
                'Content-Type': json ? 'application/json' : 'application/octet-stream',
                'Content-Length': data.length,
              }
            : {}),
          ...headers,
        },
      },
      (res) => {
        const got = []
        res.on('data', (d) => got.push(d))
        res.on('error', fail)
        res.on('end', () => done({ status: res.statusCode, body: Buffer.concat(got) }))
      },
    )
    req.on('error', fail)
    req.end(data)
  })
const ok = async (...a) => {
  const r = await send(...a)
  assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${r.body.subarray(0, 300)}`)
  return JSON.parse(r.body.toString())
}
/** Processor seconds the API has used, and its memory now in MB. */
const usage = () => {
  const f = readFileSync(`/proc/${api.pid}/stat`, 'utf8').split(') ')[1].split(' ')
  const kb = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${api.pid}/status`, 'utf8'))[1]
  return { cpu: (Number(f[11]) + Number(f[12])) / 100, mb: Math.round(kb / 1024) }
}
/** `workers` people doing `job` again and again. */
async function run(label, workers, job, seconds = SECONDS) {
  const times = []
  let bad = 0
  let why = ''
  const before = usage()
  const start = performance.now()
  const end = start + seconds * 1000
  await Promise.all(
    Array.from({ length: workers }, async (_, w) => {
      for (let n = 0; performance.now() < end; n++) {
        const t = performance.now()
        try {
          await job(w, n)
          times.push(performance.now() - t)
        } catch (e) {
          bad++
          why ||= String(e.message)
        }
      }
    }),
  )
  const took = (performance.now() - start) / 1000
  const after = usage()
  times.sort((a, b) => a - b)
  const at = (p) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * p))] ?? 0)
  console.log(
    `| ${label} | ${workers} | ${(times.length / took).toFixed(1)} | ${at(0.5)} | ${at(0.95)} | ${at(1)} | ${bad} | ${Math.round(((after.cpu - before.cpu) / took) * 100)}% | ${after.mb} |`,
  )
  if (bad) console.log(`  first failure: ${why}`)
  return { rate: times.length / took, bad }
}

try {
  for (let i = 0; ; i++) {
    if (
      await send('GET', '/health').then(
        (r) => r.status === 200,
        () => false,
      )
    )
      break
    if (i > 100) throw new Error('The API did not start.')
    await new Promise((r) => setTimeout(r, 200))
  }
  await db.connect()
  // People, each with a workspace: ten folders of files, some marks, sharing and history.
  const seed = `
    INSERT INTO principal (kind, person_ref, display_name) SELECT 'person', 'dev:p' || i, 'Person ' || i FROM generate_series(0, ${PEOPLE - 1}) i;
    INSERT INTO storage_scope (kind, label, owner_ref) SELECT 'personal', 'Personal', person_ref FROM principal;
    INSERT INTO scope_binding (scope_id, principal_id, role) SELECT s.id, p.id, 'owner' FROM storage_scope s JOIN principal p ON p.person_ref = s.owner_ref;
    INSERT INTO quota (scope_id, limit_bytes) SELECT id, 1099511627776 FROM storage_scope;
    CREATE TEMP TABLE sizes AS SELECT s.id AS scope_id, p.id AS person, p.person_ref,
      CASE WHEN p.person_ref = 'dev:p0' THEN ${BIG} ELSE ${FILES} END AS files FROM storage_scope s JOIN principal p ON p.person_ref = s.owner_ref;
    CREATE TEMP TABLE folders AS SELECT scope_id, person, gen_random_uuid() AS id, i, greatest(10, files / 100) AS folders FROM sizes, generate_series(0, greatest(10, files / 100) - 1) i;
    CREATE INDEX ON folders (scope_id, i);
    INSERT INTO entry (scope_id, id, kind, display_name, normalized_name, created_by) SELECT scope_id, id, 'folder', 'Folder ' || i, 'folder ' || i, person FROM folders;
    CREATE TEMP TABLE files AS SELECT s.scope_id, s.person, f.id AS parent, gen_random_uuid() AS id, gen_random_uuid() AS version, gen_random_uuid() AS content, n AS i
      FROM sizes s CROSS JOIN LATERAL generate_series(1, s.files) n JOIN folders f ON f.scope_id = s.scope_id AND f.i = n % f.folders;
    INSERT INTO content (scope_id, id, byte_length, sha256, media_type, verified_at) SELECT scope_id, content, 1000 + i, sha256(content::text::bytea), 'application/pdf', now() FROM files;
    SET CONSTRAINTS ALL DEFERRED;
    INSERT INTO entry (scope_id, id, kind, parent_id, display_name, normalized_name, current_version_id, created_by)
      SELECT scope_id, id, 'file', parent, 'Report ' || i || '.pdf', 'report ' || i || '.pdf', version, person FROM files;
    INSERT INTO file_version (scope_id, id, file_id, sequence, content_id, created_by) SELECT scope_id, version, id, 1, content, person FROM files;
    INSERT INTO entry_mark (scope_id, entry_id, principal_id, starred) SELECT scope_id, id, person, true FROM files WHERE i % 20 = 0;
    INSERT INTO activity (scope_id, actor_id, action, item_id, item_name) SELECT scope_id, person, 'file.uploaded', id, 'Report ' || i || '.pdf' FROM files;`
  await db.query('BEGIN')
  for (const s of seed.split(';\n')) await db.query(s)
  await db.query('COMMIT')
  await db.query('ANALYZE')
  const sync = (await db.query('SHOW fsync')).rows[0].fsync
  const scopes = new Map(
    (await db.query('SELECT owner_ref, id FROM storage_scope')).rows.map((r) => [
      r.owner_ref.slice(4),
      r.id,
    ]),
  )
  console.log(
    `${cpus().length} processors, ${Math.round(totalmem() / 1024 ** 3)} GB memory, Node ${process.version}, PostgreSQL fsync ${sync}.`,
  )
  console.log(
    `${PEOPLE} people with ${FILES} files each; one workspace of ${BIG} files. Times in milliseconds.\n`,
  )
  console.log(
    '| What | At once | Per second | Middle | 95th | Slowest | Failed | API processor | API memory MB |',
  )
  console.log('|---|---|---|---|---|---|---|---|---|')

  // What the page asks for when it opens, in the same order (seen in a real browser).
  const open = async (person) => {
    const s = `/v1/scopes/${scopes.get(person)}`
    await Promise.all(
      ['/v1/me', '/v1/scopes', '/v1/operator/access'].map((p) => send('GET', p, person)),
    )
    await Promise.all([
      ...[
        'items?limit=200&view=all',
        'items?limit=200&view=trash',
        'collections',
        'requests',
        'threads',
        'activity',
        'usage',
      ].map((p) => ok('GET', `${s}/${p}`, person)),
      ok('GET', '/v1/shared', person),
      ok('GET', '/v1/scopes', person),
    ])
  }
  let turn = 1
  const next = () => `p${1 + (turn++ % (PEOPLE - 1))}`
  await run('Warm up (ignore)', 10, () => open(next()), 2)
  for (const n of [1, 20, 100, 300]) await run('Open DonLoft', n, () => open(next()))

  const big = `/v1/scopes/${scopes.get('p0')}/items?limit=200&view=all`
  await run('Largest workspace: first page', 1, () => ok('GET', big, 'p0'))
  await run('Largest workspace: search', 1, () => ok('GET', big + '&query=report%2049', 'p0'))
  /** Every page of a list, one after another as the page and the export do. */
  const all = async (path) => {
    let cursor = ''
    let seen = 0
    do {
      const r = await ok('GET', path + cursor, 'p0')
      seen += r.items.length
      cursor = r.nextCursor ? '&cursor=' + r.nextCursor : ''
    } while (cursor)
    assert.equal(seen, BIG + BIG / 100)
  }
  await run('Largest workspace: open all of it', 1, () => all(big), 0.1)
  await run(
    'Largest workspace: list it for export',
    1,
    () => all(`/v1/scopes/${scopes.get('p0')}/export?limit=200`),
    0.1,
  )

  const upload = async (person, bytes) => {
    const s = `/v1/scopes/${scopes.get(person)}`
    const up = await ok('POST', `${s}/uploads`, person, {
      name: `${randomUUID()}.bin`,
      parentId: null,
      bytes: bytes.length,
    })
    const parts = []
    for (let i = 1; i <= up.partCount; i++) {
      const part = bytes.subarray((i - 1) * up.partSize, i * up.partSize)
      const sha256 = createHash('sha256').update(part).digest('hex')
      await ok('PUT', `${s}/uploads/${up.id}/parts/${i}`, person, part, { 'X-Part-SHA256': sha256 })
      parts.push({ index: i, bytes: part.length, sha256 })
    }
    return ok('POST', `${s}/uploads/${up.id}/complete`, person, { parts })
  }
  const photo = randomBytes(1024 ** 2)
  const video = randomBytes(32 * 1024 ** 2)
  await run('Upload a 1 MB file', 20, () => upload(next(), photo))
  await run('Upload a 32 MB file', 10, () => upload(next(), video))
  await run('One team, 20 people adding 1 MB files', 20, () => upload('p1', photo))

  const publish = async (bytes) => {
    const f = await upload('p2', bytes)
    const item = await ok('GET', `/v1/scopes/${scopes.get('p2')}/items/${f.fileId ?? f.id}`, 'p2')
    const pub = await ok(
      'PUT',
      `/v1/scopes/${scopes.get('p2')}/items/${item.id}/publication`,
      'p2',
      { versionId: item.versionId },
    )
    return `/v1/links/${pub.id}`
  }
  const page = await publish(photo)
  const film = await publish(video)
  const get = (path, size) => async () => {
    const r = await send('GET', path)
    assert.ok(r.status === 200 && r.body.length === size, `download: ${r.status}`)
  }
  await run('Public page: details', 100, () => ok('GET', page))
  // Robots that each come from another address, so no limit per address stops them.
  const visit = page.replace('/v1/links/', '/p/')
  await run('Public page as people and robots open it, a new address each time', 100, async () => {
    const from = `10.${randomBytes(3).join('.')}`
    const r = await send('GET', visit, undefined, undefined, { 'cf-connecting-ip': from })
    assert.equal(r.status, 200)
  })
  await run('Public page: 1 MB file', 100, get(`${page}/content`, photo.length))
  await run('Public page: 32 MB file', 20, get(`${film}/content`, video.length))
  await run('Everything at once: 50 opening pages, 10 uploading, 10 downloading', 70, (w) =>
    w < 50 ? open(next()) : w < 60 ? upload(next(), photo) : get(`${film}/content`, video.length)(),
  )
  assert.equal((await send('GET', '/health')).status, 200)
} finally {
  agent.destroy()
  const gone = new Promise((r) => api.once('exit', r))
  api.kill()
  await gone
  await db.end().catch(() => {})
  await root.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
  await root.end()
  rmSync(work, { recursive: true, force: true })
}
