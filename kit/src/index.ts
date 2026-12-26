// The DonLoft kit for an app's own server (docs/31-apps.md). Node 22 or later, no packages.
// api/tests/apps.test.ts runs this file against the real API.
// Never run it in a browser: whoever has the private key is the app.
import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  randomUUID,
  sign,
  timingSafeEqual,
  type KeyObject,
} from 'node:crypto'

export interface Options {
  /** DonLoft's address, such as https://staging.donloft.com */
  url: string
  /** AccessLobby's sign-in address, shown on DonLoft's Developers page. */
  issuer: string
  /** The app's ID in AccessLobby. */
  appId: string
  /** The app's private key (P-256 or RSA), as PEM text or a key object. */
  privateKey: string | KeyObject
  /** How long one request may take, in ms. Default 60,000. Downloads are not cut off once they started. */
  timeout?: number
  fetch?: typeof fetch
}
export interface StoredFile {
  fileId: string
  versionId: string
  bytes: number
  sha256: string
}
/** One file or folder in the app's storage. */
export interface Item {
  id: string
  parentId: string | null
  name: string
  kind: 'file' | 'folder'
  revision: number
  state: string
  updatedAt: string
  versionId?: string
  bytes?: number
  mediaType?: string
  /** A temporary file: when DonLoft deletes it. */
  expiresAt?: string
}
/** A file a person gave to this app. */
export interface ReceivedFile {
  id: string
  name: string
  bytes: number
  sha256: string
  mediaType: string
  /** What it is for: the person's words, or yours when you asked for the file. */
  note?: string
  /** The person's name. */
  from: string
  createdAt: string
  expiresAt: string
  /** The app downloaded it before. */
  fetched: boolean
}
/** One of your own records. DonLoft keeps your name for it and nothing else about it. */
export interface AppRecord {
  /** Your kind of record, such as "drill". Lowercase letters, digits, dots, dashes and underscores. */
  type: string
  id: string
  /** What people see in DonLoft, such as "Drill 12". Without it they see the type and ID. */
  label?: string
  /** The record's page on the app's website. */
  url?: string
  /** What the file is to the record, such as "receipt". */
  purpose?: string
}
export interface Reference {
  id: string
  record: AppRecord
  fileId?: string
  versionId?: string
  receivedId?: string
  /** unavailable: the file is in Trash or deleted, or the person's permission ended. */
  state: 'available' | 'unavailable'
  createdAt: string
}
export type Days = 1 | 7 | 30 | 90
export interface PickRequest {
  /** What the file is for. The person sees it. */
  note?: string
  /** How long the app needs the file. The person can change it. Default 7. */
  days?: Days
  /** Kinds of file, such as image/* or application/pdf. Default any. */
  accept?: string[]
  /** The record it is for. DonLoft links the file to it when the person gives one. */
  record?: AppRecord
  /** Where the person goes afterwards, on the app's website. */
  returnUrl?: string
}
export interface Pick {
  id: string
  /** Send the person here. It works for an hour, for one file. */
  url: string
  state: 'open' | 'given' | 'expired'
  expiresAt: string
  /** The file, for receive(), once it was given. */
  receivedId?: string
}
export interface DonLoftEvent {
  /** The same in a webhook (its webhook-id) and in the event list. Handle each ID once. */
  id: string
  type: string
  timestamp: string
  data: { scopeId: string; resourceId?: string; revision?: number; [more: string]: unknown }
}
export interface EventPage {
  items: DonLoftEvent[]
  /** Save this after handling the items, and start from it next time. */
  cursor: string
  more: boolean
}

export interface MediaSize {
  profile: string
  name: string
  mediaType: string
  width: number | null
  height: number | null
  bytes: number
  durationMs?: number
  /** The part of the address to sign with your media key (see donloft-app-kit/media). */
  path: string
}
export interface MediaProfile {
  name: string
  kind: 'photo' | 'clip' | 'audio' | 'document' | 'poster'
  owner: 'donloft' | 'app'
  appScopeId?: string
  description?: string
}
/** Separate storage for one shop or customer of your app. */
export interface SpaceInfo {
  id: string
  /** Your own lasting ID for the shop or customer. */
  key: string
  name: string
  createdAt: string
  usedBytes: number
  limitBytes: number
}
export class DonLoftError extends Error {
  readonly status: number
  /** A fixed word, safe to log and to compare with, such as "app_off". */
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'DonLoftError'
    this.status = status
    this.code = code
  }
}

interface Call {
  json?: unknown
  bytes?: Uint8Array
  headers?: Record<string, string>
  /** Asking twice does no harm, so ask again after a lost answer. */
  repeat?: boolean
}
interface Upload {
  id: string
  stage: string
  fileId: string
  versionId: string | null
  partSize: number
  partCount: number
  parts: { index: number; sha256: string }[]
}

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const query = (values: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(values)) if (v !== undefined) q.set(k, String(v))
  return q.size ? `?${q}` : ''
}

const TRIES = 3
/** Longer waits than this are the caller's to plan. */
const LONGEST_WAIT = 20_000

export type DonLoft = ReturnType<typeof donloft>

export function donloft(o: Options) {
  const f = o.fetch ?? fetch
  const url = o.url.replace(/\/+$/, '')
  const issuer = o.issuer
  const timeout = o.timeout ?? 60_000
  const key = typeof o.privateKey === 'string' ? createPrivateKey(o.privateKey) : o.privateKey
  const ec = key.asymmetricKeyType === 'ec'
  const clientId = `machine-${o.appId}`
  // The key's own fingerprint (RFC 7638), which AccessLobby uses to name it.
  const jwk = createPublicKey(key as never).export({ format: 'jwk' })
  const kid = createHash('sha256')
    .update(
      JSON.stringify(
        ec
          ? { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }
          : { e: jwk.e, kty: jwk.kty, n: jwk.n },
      ),
    )
    .digest('base64url')
  let endpoint: string | undefined
  let token: { value: string; until: number } | undefined
  let asking: Promise<{ value: string; until: number }> | undefined
  let own: Promise<string> | undefined

  /** fetch, with a limit on the time until the answer starts but not on reading it. */
  async function send(address: string, init: RequestInit) {
    const stop = new AbortController()
    const timer = setTimeout(
      () => stop.abort(new DonLoftError(0, 'timeout', 'No answer in time.')),
      timeout,
    )
    try {
      return await f(address, { ...init, signal: stop.signal })
    } catch (e) {
      if (e instanceof DonLoftError) throw e
      const cause = (e as { cause?: unknown }).cause
      throw Object.assign(new DonLoftError(0, 'unreachable', 'The server could not be reached.'), {
        cause: cause ?? e,
      })
    } finally {
      clearTimeout(timer)
    }
  }

  /** A signed note that proves this is the app, exchanged for a token of five minutes. */
  async function newToken() {
    if (!endpoint) {
      const r = await send(`${issuer}/.well-known/openid-configuration`, {})
      const d = (await r.json().catch(() => ({}))) as { token_endpoint?: string }
      if (!r.ok || !d.token_endpoint)
        throw new DonLoftError(r.status, 'sign_in_failed', 'AccessLobby did not answer.')
      endpoint = d.token_endpoint
    }
    const now = Math.floor(Date.now() / 1000)
    const text = `${b64({ alg: ec ? 'ES256' : 'RS256', typ: 'JWT', kid })}.${b64({
      iss: clientId,
      sub: clientId,
      aud: issuer,
      jti: randomUUID(),
      iat: now,
      exp: now + 60,
    })}`
    const proof = sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' })
    const r = await send(endpoint, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: `${text}.${proof.toString('base64url')}`,
      }),
    })
    const body = (await r.json().catch(() => ({}))) as {
      access_token?: string
      expires_in?: number
      error?: string
    }
    if (!r.ok || !body.access_token)
      throw new DonLoftError(
        r.status,
        body.error ?? 'sign_in_failed',
        'AccessLobby did not sign this app in.',
      )
    return { value: body.access_token, until: Date.now() + ((body.expires_in ?? 60) - 30) * 1000 }
  }
  async function signedIn() {
    if (token && token.until > Date.now()) return token
    // Many requests at once need one token.
    asking ??= newToken().finally(() => (asking = undefined))
    return (token = await asking)
  }

  /** Any operation of the API document (docs/06-api.yaml) that lists appToken. */
  async function call(method: string, path: string, c: Call = {}): Promise<Response> {
    const repeat = c.repeat ?? (method === 'GET' || !!c.headers?.['idempotency-key'])
    for (let n = 1; ; n++) {
      const t = await signedIn()
      let problem: DonLoftError
      let ms = 500 * 2 ** n
      try {
        const r = await send(`${url}/v1${path}`, {
          method,
          headers: {
            authorization: `Bearer ${t.value}`,
            ...(c.json !== undefined ? { 'content-type': 'application/json' } : {}),
            ...(c.bytes ? { 'content-type': 'application/octet-stream' } : {}),
            ...c.headers,
          },
          body: c.json !== undefined ? JSON.stringify(c.json) : (c.bytes as BodyInit | undefined),
        })
        if (r.ok) return r
        const p = (await r.json().catch(() => ({}))) as { code?: string; message?: string }
        problem = new DonLoftError(
          r.status,
          p.code ?? 'error',
          p.message ?? `DonLoft answered ${r.status}.`,
        )
        if (r.status === 401) {
          // Another request may have fetched a new one already.
          if (token === t) token = undefined
          if (n === 1) continue
        }
        // Refused before anything happened, so any request may come again.
        const busy = r.status === 429 || problem.code === 'app_sign_in_unavailable'
        if (!busy && !(repeat && r.status >= 500)) throw problem
        ms = Math.max(ms, (Number(r.headers.get('retry-after')) || 0) * 1000)
      } catch (e) {
        if (!(e instanceof DonLoftError) || e.status !== 0 || !repeat) throw e
        problem = e
      }
      if (n >= TRIES || ms > LONGEST_WAIT) throw problem
      await wait(ms)
    }
  }
  const json = async <T>(method: string, path: string, c?: Call) =>
    (await (await call(method, path, c)).json()) as T
  /** The ID of the app's own storage. */
  const scope = () =>
    (own ??= json<{ id: string }[]>('GET', '/scopes').then(
      (all) => all[0]!.id,
      (e) => {
        own = undefined
        throw e
      },
    ))
  /** Everything that works on one storage: the app's own, or one space. */
  const storage = (scope: () => Promise<string>) => {
    const at = async (path: string) => `/scopes/${await scope()}${path}`
    async function every<T>(path: string, values: Record<string, string | undefined> = {}) {
      const all: T[] = []
      let cursor: string | undefined
      do {
        const page = await json<{ items: T[]; nextCursor?: string }>(
          'GET',
          (await at(path)) + query({ ...values, cursor, limit: 200 }),
        )
        all.push(...page.items)
        cursor = page.nextCursor
      } while (cursor)
      return all
    }

    const events = async (from: { cursor?: string; from?: 'end'; limit?: number } = {}) =>
      json<EventPage>('GET', (await at('/events')) + query(from))

    return {
      call,
      scope,

      /**
       * Store one file. Names are unique in a folder, so start the name with your own attachment ID.
       * Give the same `once` when you repeat this after a lost answer, and nothing is stored twice.
       * Keep fileId and versionId: that version never changes. A Blob is read part by part, so for a
       * large file on disk use `await openAsBlob(path)` from node:fs.
       * With keepHours the file is temporary: DonLoft deletes it for good that many hours later.
       */
      async put(
        name: string,
        data: Blob | Uint8Array | string,
        {
          folderId = null,
          once = randomUUID(),
          keepHours,
        }: { folderId?: string | null; once?: string; keepHours?: number } = {},
      ): Promise<StoredFile> {
        const body = data instanceof Blob ? data : new Blob([data as BlobPart])
        const whole = createHash('sha256')
        for await (const chunk of body.stream() as unknown as AsyncIterable<Uint8Array>)
          whole.update(chunk)
        const digest = whole.digest('hex')
        const u = await json<Upload>('POST', await at('/uploads'), {
          json: { name, parentId: folderId, bytes: body.size, sha256: digest, keepHours },
          headers: { 'idempotency-key': once },
        })
        const path = await at(`/uploads/${u.id}`)
        // Repeated after it had finished: the first answer is replayed, so look at the upload now.
        const now = await json<Upload>('GET', path)
        const stored = (x: Upload) => ({
          fileId: x.fileId,
          versionId: x.versionId!,
          bytes: body.size,
          sha256: digest,
        })
        if (now.stage === 'ready') return stored(now)
        const parts = []
        for (let i = 1; i <= u.partCount; i++) {
          const slice = body.slice((i - 1) * u.partSize, i * u.partSize)
          const part = new Uint8Array(await slice.arrayBuffer())
          const sha = sha256(part)
          if (!now.parts.some((p) => p.index === i && p.sha256 === sha))
            await call('PUT', `${path}/parts/${i}`, {
              bytes: part,
              headers: { 'x-part-sha256': sha },
              repeat: true,
            })
          parts.push({ index: i, bytes: part.length, sha256: sha })
        }
        return stored(
          await json<Upload>('POST', `${path}/complete`, {
            json: { parts, sha256: digest },
          }),
        )
      },
      /** One exact version, as a Response to stream on. Check your own user's rights first. */
      async get(fileId: string, versionId: string, { range }: { range?: string } = {}) {
        return call('GET', await at(`/items/${fileId}/versions/${versionId}/content`), {
          headers: range ? { range } : {},
        })
      },
      item: async (fileId: string) => json<Item>('GET', await at(`/items/${fileId}`)),
      /** Everything in the app's storage that is not in Trash. */
      list: () => every<Item>('/items', { view: 'all' }),
      async createFolder(name: string, parentId: string | null = null) {
        return json<Item>('POST', await at('/folders'), {
          json: { name, parentId },
          headers: { 'idempotency-key': randomUUID() },
        })
      },
      /** Keep a temporary file after all. */
      async keep(fileId: string) {
        const path = await at(`/items/${fileId}`)
        const { revision } = await json<Item>('GET', path)
        await call('PATCH', path, {
          json: { expiresAt: null },
          headers: { 'if-match': `"${revision}"`, 'idempotency-key': randomUUID() },
        })
      },
      /** Move a file to Trash. DonLoft deletes it for good after its time there (30 days). */
      async remove(fileId: string) {
        const path = await at(`/items/${fileId}`)
        const { revision } = await json<Item>('GET', path)
        await call('POST', `${path}/trash`, {
          headers: { 'if-match': `"${revision}"`, 'idempotency-key': randomUUID() },
        })
      },

      /**
       * Ask a person for a file: send them to the answer's url. First check in your own app that this
       * person may add a file to the record, and keep the pick's ID with that person.
       */
      askForFile: async (ask: PickRequest = {}) =>
        json<Pick>('POST', await at('/picks'), { json: ask }),
      /** What became of it. The person's browser only says that it is time to look. */
      pick: async (id: string) => json<Pick>('GET', await at(`/picks/${encodeURIComponent(id)}`)),
      /** Files people gave to this app and that it can download now, oldest first. */
      received: () => every<ReceivedFile>('/received'),
      /** One received file, as a Response to stream on. The person sees that you downloaded it. */
      receive: async (id: string) => call('GET', await at(`/received/${id}/content`)),

      /**
       * Note which of your records uses a file, so that people see it before they delete the file or
       * stop your access. Give it again to change the label or address.
       */
      link: async (
        record: AppRecord,
        file: { fileId: string; versionId?: string } | { receivedId: string },
      ) =>
        json<Reference>('POST', await at('/references'), {
          // Only these: put() answers with more.
          json:
            'fileId' in file
              ? { record, fileId: file.fileId, versionId: file.versionId }
              : { record, receivedId: file.receivedId },
          repeat: true,
        }),
      async unlink(referenceId: string) {
        await call('DELETE', await at(`/references/${referenceId}`))
      },
      /** The links of one record, one file, or everything. */
      links: (of: { type?: string; record?: string; fileId?: string; receivedId?: string } = {}) =>
        every<Reference>('/references', of),

      /** Every size of one version, each with an address that works for five minutes. */
      mediaLinks: async (fileId: string, versionId: string) =>
        json<{ sizes: (MediaSize & { url: string })[]; expiresAt?: string }>(
          'GET',
          await at(`/items/${fileId}/versions/${versionId}/media-links`),
        ),
      /** The size recipes DonLoft and connected apps have declared. */
      mediaProfiles: async () =>
        (await json<{ items: MediaProfile[] }>('GET', '/media-profiles')).items,
      /** Declare a size recipe of your own. The first app to use a name keeps it. */
      declareProfile: (name: string, kind: MediaProfile['kind'], description?: string) =>
        json<MediaProfile>('PUT', `/media-profiles/${encodeURIComponent(name)}`, {
          json: { kind, ...(description ? { description } : {}) },
          repeat: true,
        }),
      /** Add a size you made of one of your files, under a profile you declared. Replaces the same name. */
      async addSize(
        fileId: string,
        versionId: string,
        profile: string,
        name: string,
        data: Uint8Array,
        size: {
          mediaType: 'image/webp' | 'image/jpeg' | 'video/mp4' | 'audio/mp4'
          width?: number
          height?: number
          durationMs?: number
        },
      ) {
        const path = `/items/${fileId}/versions/${versionId}/renditions/${encodeURIComponent(profile)}/${encodeURIComponent(name)}`
        return json<MediaSize>(
          'PUT',
          (await at(path)) +
            query({ width: size.width, height: size.height, durationMs: size.durationMs }),
          {
            bytes: data,
            headers: { 'content-type': size.mediaType },
            repeat: true,
          },
        )
      },
      /** Your media key, to sign addresses yourself with mediaSigner from donloft-app-kit/media. */
      async mediaKey() {
        const k = await json<{ kid: string; key: string; base: string; maxSeconds: number }>(
          'POST',
          await at('/media-key'),
          { repeat: true },
        )
        // While the edge is off the base is the API's own path, under the address the kit was given.
        return { ...k, base: k.base.startsWith('/') ? url + k.base : k.base }
      },
      /** End a media key: every address it signed stops working. */
      async endMediaKey(kid: string) {
        await call('DELETE', await at(`/media-key/${encodeURIComponent(kid)}`), { repeat: true })
      },

      /** One page of events after a saved position; without one, from the oldest still kept. */
      events,
      /** Handle everything that happened since a saved position, a page at a time, in order. Gives the
       * position reached; `save` gets it after every page. Fails with code events_gone when events were
       * dropped since: list your files, then start from the end. */
      async catchUp(
        cursor: string | undefined,
        handle: (event: DonLoftEvent) => unknown,
        save?: (cursor: string) => unknown,
      ): Promise<string> {
        for (;;) {
          const page = await events({ cursor })
          for (const event of page.items) await handle(event)
          if (page.cursor !== cursor) await save?.(page.cursor)
          cursor = page.cursor
          if (!page.more) return cursor
        }
      },
    }
  }

  const main = storage(scope)
  const ids = new Map<string, Promise<string>>()
  /** Make the space, or bring its name up to date. Asking again changes nothing else. */
  const makeSpace = async (key: string, name: string) =>
    json<SpaceInfo>('PUT', `/scopes/${await scope()}/spaces/${encodeURIComponent(key)}`, {
      json: { name },
      repeat: true,
    })
  /** All spaces of the app, with the storage each uses. */
  const spaces = async () =>
    (await json<{ items: SpaceInfo[] }>('GET', `/scopes/${await scope()}/spaces`)).items
  return {
    ...main,

    /**
     * The storage of one shop or customer, apart from the app's other files: an ID from one space
     * is not found in another. It is made when first used. `key` is your own lasting ID for it;
     * `name` is what people see in DonLoft. Take the key from your own server's settings, never from
     * the visitor. Files people give your app, records and your media key stay in the main storage.
     */
    space(key: string, name: string = key): Space {
      const id = () => {
        const known = ids.get(key)
        if (known) return known
        const asked = makeSpace(key, name).then(
          (s) => s.id,
          async (e) => {
            // With Read only access an app opens the spaces that are there.
            const there = e.code === 'app_read_only' && (await spaces()).find((s) => s.key === key)
            if (!there) throw e
            return there.id
          },
        )
        ids.set(key, asked)
        asked.catch(() => ids.delete(key))
        return asked
      }
      const s = storage(id)
      return {
        scope: s.scope,
        put: s.put,
        get: s.get,
        item: s.item,
        list: s.list,
        createFolder: s.createFolder,
        keep: s.keep,
        remove: s.remove,
        mediaLinks: s.mediaLinks,
        events: s.events,
        catchUp: s.catchUp,
      }
    },
    makeSpace,
    spaces,
  }
}
/** What works inside a space. */
export type Space = {
  [
    K in
      | 'scope'
      | 'put'
      | 'get'
      | 'item'
      | 'list'
      | 'createFolder'
      | 'keep'
      | 'remove'
      | 'mediaLinks'
      | 'events'
      | 'catchUp'
  ]: DonLoft[K]
}

/**
 * Check a webhook and read it. Give the body exactly as it arrived, before any JSON parsing. Fails
 * unless DonLoft signed it with this secret in the last five minutes.
 */
export function readWebhook(
  secret: string,
  rawBody: string | Uint8Array,
  headers: Headers | Record<string, string | string[] | undefined>,
): DonLoftEvent {
  const header = (name: string) => {
    const v = headers instanceof Headers ? headers.get(name) : headers[name]
    return (Array.isArray(v) ? v[0] : v) ?? ''
  }
  const bad = (why: string) => new DonLoftError(400, 'bad_webhook', why)
  const id = header('webhook-id')
  const time = header('webhook-timestamp')
  if (!id || !/^\d+$/.test(time)) throw bad('This is not a DonLoft webhook.')
  if (Math.abs(Date.now() / 1000 - Number(time)) > 300) throw bad('This webhook is too old.')
  const mine = createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64'))
    .update(`${id}.${time}.`)
    .update(rawBody)
    .digest()
  const good = header('webhook-signature')
    .split(' ')
    .some((s) => {
      const theirs = Buffer.from(s.replace(/^v1,/, ''), 'base64')
      return s.startsWith('v1,') && theirs.length === mine.length && timingSafeEqual(theirs, mine)
    })
  if (!good) throw bad('The signature does not match.')
  return { id, ...JSON.parse(Buffer.from(rawBody as Uint8Array).toString()) }
}
