import { mkdir, readdir, readFile } from 'node:fs/promises'
import pg from 'pg'

export type Row = Record<string, unknown>
export interface Queryable {
  query<T extends object = Row>(text: string, params?: unknown[]): Promise<{ rows: T[]; rowCount: number }>
}
export interface Db extends Queryable {
  /** Run fn inside one transaction; commit when it resolves, roll back when it throws. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>
  exec(sql: string): Promise<void>
  close(): Promise<void>
}

// bigint columns come back as strings from node-postgres; DonLoft byte counts fit in
// Number.MAX_SAFE_INTEGER (8 PiB), so parse them as numbers and fail loudly if not.
function parseBigint(v: string) {
  const n = Number(v)
  if (!Number.isSafeInteger(n)) throw new Error(`64-bit value out of range: ${v}`)
  return n
}
pg.types.setTypeParser(20, parseBigint)

/** A PostgreSQL pool. Without a connection string, node-postgres reads PGHOST, PGUSER, PGPASSWORD etc. */
export function postgres(connectionString: string | undefined, max = 10): Db {
  const pool = new pg.Pool({ ...(connectionString ? { connectionString } : {}), max })
  const wrap = (c: pg.Pool | pg.PoolClient): Queryable => ({
    async query(text, params) {
      const r = await c.query(text, params as unknown[])
      return { rows: r.rows, rowCount: r.rowCount ?? 0 }
    },
  })
  return {
    ...wrap(pool),
    async tx(fn) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const out = await fn(wrap(client))
        await client.query('COMMIT')
        return out
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {})
        throw e
      } finally {
        client.release()
      }
    },
    async exec(sql) {
      await pool.query(sql)
    },
    close: () => pool.end(),
  }
}

/** In-process PostgreSQL (PGlite) for tests and local trials. Not for production. */
export async function embedded(dataDir?: string): Promise<Db> {
  const { PGlite, types } = await import('@electric-sql/pglite')
  if (dataDir) await mkdir(dataDir, { recursive: true })
  const db = new PGlite(dataDir, { parsers: { [types.INT8]: parseBigint } })
  // PGlite runs one connection, so transactions are serialized through this queue.
  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn)
    chain = next.catch(() => {})
    return next
  }
  const run = async (q: { query: typeof db.query }, text: string, params?: unknown[]) => {
    const r = await q.query<Row>(text, params as unknown[])
    return { rows: r.rows, rowCount: r.fields.length ? r.rows.length : (r.affectedRows ?? 0) }
  }
  return {
    query: (text, params) => serial(() => run(db, text, params)) as never,
    tx: (fn) => serial(() => db.transaction((t) => fn({ query: (text, params) => run(t, text, params) as never }))),
    exec: (sql) => serial(async () => void (await db.exec(sql))),
    close: () => db.close(),
  }
}

const migrationsDir = new URL('../migrations/', import.meta.url)

/** Copies starting together take turns: the lock is held until the transaction ends. */
const lockMigrations = (q: Queryable) =>
  q.query(`SELECT pg_advisory_xact_lock(hashtextextended('donloft.migrate.' || current_schema(), 0))`)

/** Apply numbered SQL files from api/migrations once each, in order, each in its own transaction. */
export async function migrate(db: Db): Promise<string[]> {
  await db.tx(async (q) => {
    await lockMigrations(q)
    await q.query(`CREATE TABLE IF NOT EXISTS schema_migration (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`)
  })
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migration')).rows.map((r) => r.name))
  const files = (await readdir(migrationsDir)).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort()
  const applied: string[] = []
  for (const f of files) {
    if (done.has(f)) continue
    const sql = await readFile(new URL(f, migrationsDir), 'utf8')
    const ran = await db.tx(async (q) => {
      await lockMigrations(q)
      // Another copy may have applied it while this one waited.
      if ((await q.query('SELECT 1 FROM schema_migration WHERE name = $1', [f])).rowCount) return false
      for (const stmt of splitSql(sql)) await q.query(stmt)
      await q.query('INSERT INTO schema_migration (name) VALUES ($1)', [f])
      return true
    })
    if (ran) applied.push(f)
  }
  return applied
}

/** Split a migration on the semicolons that end a statement: not those inside a $$ function body. */
export function splitSql(sql: string): string[] {
  const text = sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
  const out = ['']
  text.split('$$').forEach((piece, i) => {
    const last = out.pop() ?? ''
    if (i % 2) out.push(`${last}$$${piece}$$`)
    else {
      const [first = '', ...rest] = piece.split(/;\s*(?:\n|$)/)
      out.push(last + first, ...rest)
    }
  })
  return out.map((s) => s.trim()).filter(Boolean)
}
