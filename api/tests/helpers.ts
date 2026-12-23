import { randomUUID } from 'node:crypto'
import { buildApp } from '../src/app.ts'
import { loadConfig, type Config } from '../src/config.ts'
import { embedded, migrate, postgres, type Db } from '../src/db.ts'
import { memoryStore, type BlobStore } from '../src/storage.ts'
import { watch } from './contract.ts'

export type MemoryStore = ReturnType<typeof memoryStore>

/**
 * Embedded PostgreSQL by default. With TEST_DATABASE_URL set (as in CI), use a real server and a
 * fresh schema per setup, so tests never see each other's rows. `another` opens a second pool on the
 * same data, as another copy of the API would (the embedded server has one connection to share).
 */
export async function freshDb(): Promise<{ db: Db; another: () => Db; url?: string }> {
  const url = process.env.TEST_DATABASE_URL
  if (!url) {
    const db = await embedded()
    return { db, another: () => ({ ...db, close: async () => {} }) }
  }
  const schema = `t_${randomUUID().replaceAll('-', '')}`
  const admin = postgres(url, 1)
  await admin.exec(`CREATE SCHEMA ${schema}`)
  await admin.close()
  const u = new URL(url)
  u.searchParams.set('options', `-c search_path=${schema}`)
  const db = postgres(u.toString(), 4)
  return {
    db: {
      ...db,
      close: async () => {
        await db.exec(`DROP SCHEMA ${schema} CASCADE`)
        await db.close()
      },
    },
    another: () => postgres(u.toString(), 4),
    url: u.toString(),
  }
}

export async function setup<S extends BlobStore = MemoryStore>(
  overrides: Partial<Config> = {},
  given?: S,
) {
  const store = given ?? (memoryStore() as BlobStore as S)
  const { db, another, url } = await freshDb()
  await migrate(db)
  const config = { ...loadConfig({ DONLOFT_AUTH_MODE: 'dev' }), ...overrides }
  const app = buildApp({ db, config, store })
  // Every request and answer in every test is compared with docs/06-api.yaml.
  watch(app)
  await app.ready()
  const as = (person: string) => {
    const headers = (extra: Record<string, string> = {}) => ({ 'x-dev-person': person, ...extra })
    return {
      get: (url: string, extra?: Record<string, string>) => app.inject({ method: 'GET', url, headers: headers(extra) }),
      post: (url: string, payload: unknown, extra: Record<string, string> = { 'idempotency-key': randomUUID() }) =>
        app.inject({ method: 'POST', url, payload: payload as object, headers: headers(extra) }),
      /** The person's personal scope ID. */
      scope: async () => {
        const r = await app.inject({ method: 'GET', url: '/v1/scopes', headers: headers() })
        return (r.json() as { id: string; kind: string }[]).find((s) => s.kind === 'personal')!.id
      },
    }
  }
  return {
    db,
    another,
    url,
    app,
    store,
    config,
    as,
    close: async () => {
      await app.close()
      await db.close()
    },
  }
}
