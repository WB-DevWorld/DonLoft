import { readFileSync, writeSync } from 'node:fs'
import addFormats from 'ajv-formats'
import { Ajv2020 } from 'ajv/dist/2020.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { parse } from 'yaml'

/** The API document, and a check that real requests and answers match it. */
type Json = Record<string, any>
const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']
const FILE = 'docs/06-api.yaml'

const read = (name: string) => parse(readFileSync(new URL(`../../docs/${name}`, import.meta.url), 'utf8')) as Json
export const built = read('06-api.yaml')
export const planned = read('06-api-planned.yaml')

/** "GET /v1/scopes/{}/items": the same for the document's {scopeId} and the server's :scopeId. */
export const routeKey = (method: string, path: string) => `${method.toUpperCase()} ${path.replace(/\{[^}]+\}|:[^/]+/g, '{}')}`

export interface Operation {
  key: string
  /** JSON pointer to the operation in the document. */
  at: string
  op: Json
  parameters: Json[]
}

/** Follow a local $ref, keeping where the target is. */
function follow(doc: Json, at: string): { at: string; value: Json } {
  const value = at
    .split('/')
    .slice(1)
    .reduce((v, k) => v?.[k.replaceAll('~1', '/').replaceAll('~0', '~')], doc) as Json
  if (value === undefined) throw new Error(`Nothing at ${at}`)
  // A $ref next to other keywords is a schema's business.
  return typeof value?.$ref === 'string' && Object.keys(value).length === 1 ? follow(doc, value.$ref.slice(1)) : { at, value }
}
const esc = (k: string) => k.replaceAll('~', '~0').replaceAll('/', '~1')

export function operations(doc: Json): Operation[] {
  return Object.entries(doc.paths as Json).flatMap(([path, item]) =>
    METHODS.filter((m) => item[m]).map((m) => {
      const at = `/paths/${esc(path)}/${m}`
      const list = (from: string, ps?: Json[]) => (ps ?? []).map((_, i) => follow(doc, `${from}/parameters/${i}`).value)
      return {
        key: routeKey(m, path),
        at,
        op: item[m],
        parameters: [...list(`/paths/${esc(path)}`, item.parameters), ...list(at, item[m].parameters)],
      }
    }),
  )
}

const byKey = new Map(operations(built).map((o) => [o.key, o]))
const ajv = new Ajv2020({ strict: true, strictRequired: false, strictTypes: false, allErrors: true })
;(addFormats as unknown as (a: Ajv2020) => void)(ajv)
ajv.addVocabulary(['openapi', 'info', 'servers', 'security', 'tags', 'paths', 'components'])
ajv.addSchema(built, 'api', false, false)

/** Compile the schema at a JSON pointer in the document. */
export function schemaAt(at: string) {
  const pointer = at
    .split('/')
    .map((k) => encodeURIComponent(k))
    .join('/')
  const ref = `api#${pointer}`
  return ajv.getSchema(ref) ?? ajv.compile({ $ref: ref })
}
const wrong = (at: string, value: unknown): string | null => {
  const check = schemaAt(at)
  return check(value) ? null : ajv.errorsText(check.errors, { dataVar: 'body', separator: '; ' })
}

/** What the document says about this content type: exact, then image/*, then anything. */
const contentAt = (content: Json, type: string) => [type, type.replace(/\/.*/, '/*'), '*/*'].find((t) => content[t] !== undefined)
const mediaOf = (h: unknown) => String(h ?? '').split(';')[0]!.trim().toLowerCase()

/** Differences between one request with its answer and the document. */
function differences(req: FastifyRequest, status: number, type: unknown, payload: unknown): string[] {
  const url = req.routeOptions.url
  // No such route, or a HEAD made from a GET.
  if (!url || req.method === 'HEAD') return []
  const o = byKey.get(routeKey(req.method, url))
  if (!o) return ['is not in the document']
  const out: string[] = []

  const code = o.op.responses[status] ? String(status) : 'default'
  if (code === 'default' && status < 400) return [`answered ${status}, which is not listed`]
  const answer = follow(built, `${o.at}/responses/${code}`)
  const media = mediaOf(type)
  if (payload !== null && payload !== undefined && payload !== '') {
    const t = contentAt(answer.value.content ?? {}, media)
    if (!t) out.push(`answered ${status} with ${media}, which is not listed`)
    else if (answer.value.content[t].schema && typeof payload === 'string') {
      const e = wrong(`${answer.at}/content/${esc(t)}/schema`, JSON.parse(payload))
      if (e) out.push(`answered ${status}: ${e}`)
    }
  } else if (Object.values((answer.value.content ?? {}) as Json).some((c) => c.schema) && status !== 304 && !answer.value.content['*/*'])
    out.push(`answered ${status} without the listed body`)

  // A request the server accepted must be one the document allows.
  if (status >= 400) return out
  const query = req.query as Json
  for (const name of Object.keys(query))
    if (!o.parameters.some((p) => p.in === 'query' && p.name === name)) out.push(`took ?${name}=, which is not listed`)
  for (const p of o.parameters)
    if (p.required && p.in === 'header' && req.headers[p.name.toLowerCase()] === undefined) out.push(`works without ${p.name}, listed as required`)
    else if (p.required && p.in === 'query' && query[p.name] === undefined) out.push(`works without ?${p.name}=, listed as required`)
  const none = req.body === undefined || req.body === null
  if (!o.op.requestBody) {
    if (!none && Object.keys(req.body as object).length) out.push('took a body, which is not listed')
    return out
  }
  const body = follow(built, `${o.at}/requestBody`)
  if (none) {
    if (body.value.required) out.push('works without a body, listed as required')
    return out
  }
  const t = contentAt(body.value.content, mediaOf(req.headers['content-type']))
  if (!t) out.push(`took ${mediaOf(req.headers['content-type'])}, which is not listed`)
  else if (body.value.content[t].schema) {
    const e = wrong(`${body.at}/content/${esc(t)}/schema`, req.body)
    if (e) out.push(`accepted a request the document refuses: ${e}`)
  }
  return out
}

const found = new Set<string>()

/**
 * Compare everything this app answers with the document. Differences fail the test file as it ends,
 * after every test has run and cleaned up.
 */
export function watch(app: FastifyInstance) {
  if (!process.listeners('exit').includes(report)) process.on('exit', report)
  app.addHook('onSend', async (req, reply, payload) => {
    try {
      for (const d of differences(req, reply.statusCode, reply.getHeader('content-type'), payload))
        found.add(`${req.method} ${req.routeOptions.url} ${d}`)
    } catch (e) {
      found.add(`${req.method} ${req.routeOptions.url} could not be compared: ${(e as Error).message}`)
    }
  })
}

function report() {
  if (!found.size) return
  writeSync(2, `The server and ${FILE} differ. Correct whichever is wrong:\n- ${[...found].join('\n- ')}\n`)
  process.exitCode = 1
}
