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

/** The database could not be reached, or the connection broke. The API answers 503: it may work in a moment. */
export class DatabaseUnavailable extends Error {
  override name = 'DatabaseUnavailable'
  constructor(cause: unknown) {
    super('The database cannot be reached', { cause })
  }
}

const LOST_CODES = new Set([
  // PostgreSQL stops, crashed or is starting, or has no connection left; class 08 is added below.
  ...['57P01', '57P02', '57P03', '53300'],
  ...['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN'],
])
/** node-postgres gives these no code. */
const LOST_TEXT = /^(Connection terminated|timeout exceeded when trying to connect|timeout expired|Query read timeout|Client (has encountered a connection error|was closed))/
function isLost(e: unknown) {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown }
  if (typeof code === 'string') return LOST_CODES.has(code) || /^08[0-9A-Z]{3}$/.test(code)
  return typeof message === 'string' && LOST_TEXT.test(message)
}

/** A statement that changes nothing, so it can be sent again when its answer was lost. */
const isRead = (sql: string) => /^\s*SELECT\b/i.test(sql) && !/\bFOR\s+(NO\s+KEY\s+)?UPDATE\b|\b(nextval|setval|set_config|pg_\w+)\s*\(/i.test(sql)

export interface PostgresOptions {
  /** Longest one statement may take, in milliseconds. 0: no limit, for migrations and commands run by hand. */
  statementMs?: number
  /** How long to wait for a connection, a free one in the pool included. */
  connectMs?: number
  /** How long to go on trying what is safe to repeat while the database is away. */
  retryMs?: number
  /** Told when a connection breaks while nobody uses it. */
  onLost?: (e: Error) => void
}

/**
 * A PostgreSQL pool. Without a connection string, node-postgres reads PGHOST, PGUSER, PGPASSWORD etc.
 *
 * It outlives the database: a restart breaks every connection, and new ones are made. Meanwhile
 * whatever changed nothing yet is tried again for a few seconds: connecting, opening a transaction,
 * and single reads. Anything else fails with DatabaseUnavailable, because it may have been saved.
 */
export function postgres(connectionString: string | undefined, max = 10, opts: PostgresOptions = {}): Db {
  const { statementMs = 0, connectMs = 10_000, retryMs = 5_000, onLost } = opts
  const pool = new pg.Pool({
    ...(connectionString ? { connectionString } : {}),
    max,
    connectionTimeoutMillis: connectMs,
    keepAlive: true,
    // The server ends a slow statement itself; the second limit is for a server that no longer answers.
    ...(statementMs ? { statement_timeout: statementMs, query_timeout: statementMs + 5_000 } : {}),
  })
  // Without a listener, Node ends the process when an unused connection breaks.
  pool.on('error', (e) => onLost?.(e))

  const send = async (c: pg.PoolClient, text: string, params?: unknown[]) => {
    try {
      return await c.query(text, params)
    } catch (e) {
      throw isLost(e) ? new DatabaseUnavailable(e) : e
    }
  }
  /** Lend out a connection. One that broke, or whose state is unknown, is not used again. */
  async function lend<T>(fn: (c: pg.PoolClient, discard: () => void) => Promise<T>): Promise<T> {
    let client: pg.PoolClient
    try {
      client = await pool.connect()
    } catch (e) {
      throw isLost(e) ? new DatabaseUnavailable(e) : e
    }
    let broken = false
    const discard = () => void (broken = true)
    // It can break between two statements too, and the pool does not listen while it is lent out.
    client.on('error', discard)
    try {
      return await fn(client, discard)
    } catch (e) {
      if (e instanceof DatabaseUnavailable) discard()
      throw e
    } finally {
      client.release(broken)
      client.off('error', discard)
    }
  }
  /** Repeat `fn` while the database is away, for as long as `safe` says that nothing was done yet. */
  async function retrying<T>(fn: () => Promise<T>, safe: () => boolean): Promise<T> {
    const end = Date.now() + retryMs
    for (let wait = 100; ; wait = Math.min(wait * 2, 1_000)) {
      try {
        return await fn()
      } catch (e) {
        if (!(e instanceof DatabaseUnavailable) || !safe() || Date.now() + wait > end) throw e
        await new Promise((r) => setTimeout(r, wait))
      }
    }
  }
  const run = (text: string, params?: unknown[]) => {
    let sent = false
    return retrying(
      () =>
        lend((c) => {
          sent = true
          return send(c, text, params)
        }),
      () => !sent || isRead(text),
    )
  }
  const answer = (r: pg.QueryResult) => ({ rows: r.rows, rowCount: r.rowCount ?? 0 })
  return {
    query: async (text, params) => answer(await run(text, params)),
    tx(fn) {
      let begun = false
      return retrying(
        () =>
          lend(async (c, discard) => {
            await send(c, 'BEGIN')
            begun = true
            try {
              const out = await fn({ query: async (text, params) => answer(await send(c, text, params)) })
              await send(c, 'COMMIT')
              return out
            } catch (e) {
              // A lost connection rolls back by itself, and a stuck one would keep this waiting.
              if (!(e instanceof DatabaseUnavailable)) await send(c, 'ROLLBACK').catch(discard)
              throw e
            }
          }),
        () => !begun,
      )
    },
    async exec(sql) {
      await run(sql)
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

/** A failed migration ends the program, which prints the whole error, and PostgreSQL's repeats the row it refused. */
function withoutRows(where: string, e: unknown) {
  const { code, table, constraint, message } = (e ?? {}) as Record<string, unknown>
  // Class 42 (a missing table or column) quotes only our own SQL.
  const what = [code, table, constraint, typeof code === 'string' && code.startsWith('42') ? message : ''].filter(Boolean)
  return new Error(`The migration ${where} failed: ${what.join(', ') || 'no code'}`)
}

/** Apply numbered SQL files from api/migrations once each, in order, each in its own transaction. */
export async function migrate(db: Db, dir = migrationsDir): Promise<string[]> {
  await db.tx(async (q) => {
    await lockMigrations(q)
    await q.query(`CREATE TABLE IF NOT EXISTS schema_migration (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`)
  })
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migration')).rows.map((r) => r.name))
  const files = (await readdir(dir)).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort()
  const applied: string[] = []
  for (const f of files) {
    if (done.has(f)) continue
    const sql = await readFile(new URL(f, dir), 'utf8')
    const ran = await db.tx(async (q) => {
      await lockMigrations(q)
      // Another copy may have applied it while this one waited.
      if ((await q.query('SELECT 1 FROM schema_migration WHERE name = $1', [f])).rowCount) return false
      // The database would write a refused row to its own log. Only a superuser may turn that off.
      await q.query(`SELECT set_config('log_min_messages', 'fatal', true) FROM pg_roles WHERE rolname = current_user AND rolsuper`)
      for (const [i, stmt] of splitSql(sql).entries()) {
        await q.query(stmt).catch((e: unknown) => {
          throw e instanceof DatabaseUnavailable ? e : withoutRows(`${f}, statement ${i + 1}`, e)
        })
      }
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
