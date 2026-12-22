import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import type { Db } from '../src/db.ts'
import { EVENT_TYPES } from '../src/events.ts'
import { memoryStore } from '../src/storage.ts'
import { built, operations, planned, routeKey, schemaAt } from './contract.ts'

/**
 * Every route the server registers, with the optional ones switched on. Nothing is called, so there
 * is no database behind it.
 */
async function serverRoutes() {
  const routes = new Set<string>()
  const app = buildApp(
    { db: {} as Db, config: loadConfig({ DONLOFT_AUTH_MODE: 'dev', DONLOFT_METRICS: '1' }), store: memoryStore() },
    {
      onRoute: (r) => {
        for (const m of [r.method].flat()) if (m !== 'HEAD') routes.add(routeKey(m, r.url))
      },
    },
  )
  await app.ready()
  await app.close()
  return routes
}

test('docs/06-api.yaml lists exactly the routes the server has', async () => {
  const server = await serverRoutes()
  const listed = new Set(operations(built).map((o) => o.key))
  assert.ok(server.size > 50, 'the routes were collected')
  assert.deepEqual(
    [...server].filter((r) => !listed.has(r)),
    [],
    'These routes are missing from docs/06-api.yaml. Describe them there.',
  )
  assert.deepEqual(
    [...listed].filter((r) => !server.has(r)),
    [],
    'The server does not have these. Remove them from docs/06-api.yaml, or move them to docs/06-api-planned.yaml.',
  )
})

test('docs/06-api-planned.yaml lists only what is not built', async () => {
  const server = await serverRoutes()
  assert.equal(planned['x-status'], 'planned')
  assert.deepEqual(
    operations(planned)
      .map((o) => o.key)
      .filter((r) => server.has(r)),
    [],
    'These are built now. Describe them in docs/06-api.yaml and remove them from docs/06-api-planned.yaml.',
  )
})

test('both documents are complete and every reference resolves', () => {
  for (const [name, doc] of Object.entries({ built, planned })) {
    const ids = operations(doc).map((o) => o.op.operationId as string)
    assert.equal(new Set(ids).size, ids.length, `${name}: operation IDs are unique`)
    const walk = (v: unknown, at: string) => {
      if (v === null && !at.endsWith('/default')) assert.fail(`${name}: empty value at ${at}`)
      if (!v || typeof v !== 'object') return
      const ref = (v as { $ref?: unknown }).$ref
      if (typeof ref === 'string') {
        const target = ref
          .slice(2)
          .split('/')
          .reduce<any>((d, k) => d?.[k.replaceAll('~1', '/').replaceAll('~0', '~')], doc)
        assert.ok(ref.startsWith('#/') && target, `${name}: ${ref} at ${at}`)
      }
      for (const [k, x] of Object.entries(v)) walk(x, `${at}/${k}`)
    }
    walk(doc, '')
    for (const o of operations(doc)) {
      const inPath = [...o.at.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])
      const described = o.parameters.filter((p) => p.in === 'path').map((p) => p.name)
      assert.deepEqual(described.sort(), inPath.sort(), `${name}: path parameters of ${o.key}`)
    }
  }
  for (const name of Object.keys(built.components.schemas)) schemaAt(`/components/schemas/${name}`)
  assert.deepEqual(built.components.schemas.EventType.enum, [...EVENT_TYPES], 'event types')
})
