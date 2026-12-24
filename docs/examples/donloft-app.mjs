// The first DonLoft client for an app's own server. Node 22 or later, no packages. It keeps working, but
// new apps should use the kit in kit/, which does all of this and more (docs/31-apps.md).
// Never run it in a browser: whoever has the private key is the app.
import { createHash, createPrivateKey, createPublicKey, randomUUID, sign } from 'node:crypto'

const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')
const sha256 = (b) => createHash('sha256').update(b).digest('hex')

export class DonLoftError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

/**
 * @param {object} o
 * @param {string} o.url DonLoft's address, such as https://staging.donloft.com
 * @param {string} o.issuer AccessLobby's sign-in address, shown on DonLoft's Developers page
 * @param {string} o.appId the app's ID in AccessLobby
 * @param {string} o.privateKey the app's private key (PEM; P-256 or RSA)
 */
export function donloft({ url, issuer, appId, privateKey, fetch: f = fetch }) {
  const key = createPrivateKey(privateKey)
  const ec = key.asymmetricKeyType === 'ec'
  const clientId = `machine-${appId}`
  // The key's own fingerprint (RFC 7638), which AccessLobby uses to name it.
  const jwk = createPublicKey(key).export({ format: 'jwk' })
  const kid = createHash('sha256')
    .update(JSON.stringify(ec ? { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y } : { e: jwk.e, kty: jwk.kty, n: jwk.n }))
    .digest('base64url')
  let endpoint
  let token
  let scope

  /** A signed note that proves this is the app, exchanged for a token of five minutes. */
  async function newToken() {
    endpoint ??= (await (await f(`${issuer}/.well-known/openid-configuration`)).json()).token_endpoint
    const now = Math.floor(Date.now() / 1000)
    const text = `${b64({ alg: ec ? 'ES256' : 'RS256', typ: 'JWT', kid })}.${b64({
      iss: clientId,
      sub: clientId,
      aud: issuer,
      jti: randomUUID(),
      iat: now,
      exp: now + 60,
    })}`
    const proof = sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
    const r = await f(endpoint, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: `${text}.${proof}`,
      }),
    })
    const body = await r.json().catch(() => ({}))
    if (!r.ok) throw new DonLoftError(r.status, body.error ?? 'sign_in_failed', 'AccessLobby did not sign this app in.')
    return { value: body.access_token, until: Date.now() + (body.expires_in - 30) * 1000 }
  }

  async function call(method, path, { json, bytes, headers = {} } = {}) {
    if (!token || token.until < Date.now()) token = await newToken()
    const r = await f(`${url}/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token.value}`,
        ...(json ? { 'content-type': 'application/json' } : {}),
        ...(bytes ? { 'content-type': 'application/octet-stream' } : {}),
        ...headers,
      },
      body: json ? JSON.stringify(json) : bytes,
    })
    if (r.ok) return r
    const p = await r.json().catch(() => ({}))
    if (r.status === 401) token = undefined
    throw new DonLoftError(r.status, p.code ?? 'error', p.message ?? `DonLoft answered ${r.status}.`)
  }
  const home = async () => (scope ??= (await (await call('GET', '/scopes')).json())[0].id)

  return {
    call,
    scope: home,
    /**
     * Store one file. Names are unique in a folder, so start the name with your own attachment ID.
     * Give the same `once` when you repeat this after a lost answer, and nothing is stored twice.
     * Keep fileId and versionId: that version never changes.
     * With keepHours the file is temporary: DonLoft deletes it for good that many hours later.
     */
    async put(name, data, { folderId = null, once = randomUUID(), keepHours } = {}) {
      const s = await home()
      const body = Buffer.from(data)
      const digest = sha256(body)
      const u = await (
        await call('POST', `/scopes/${s}/uploads`, {
          json: { name, parentId: folderId, bytes: body.length, sha256: digest, ...(keepHours ? { keepHours } : {}) },
          headers: { 'idempotency-key': once },
        })
      ).json()
      // Repeated after it had finished: the first answer is replayed, so look at the upload now.
      const now = await (await call('GET', `/scopes/${s}/uploads/${u.id}`)).json()
      if (now.stage === 'ready') return { fileId: now.fileId, versionId: now.versionId, bytes: body.length, sha256: digest }
      const parts = []
      for (let i = 1; i <= u.partCount; i++) {
        const part = body.subarray((i - 1) * u.partSize, i * u.partSize)
        const sha = sha256(part)
        if (!now.parts.some((p) => p.index === i && p.sha256 === sha))
          await call('PUT', `/scopes/${s}/uploads/${u.id}/parts/${i}`, { bytes: part, headers: { 'x-part-sha256': sha } })
        parts.push({ index: i, bytes: part.length, sha256: sha })
      }
      const done = await (
        await call('POST', `/scopes/${s}/uploads/${u.id}/complete`, { json: { parts, sha256: digest } })
      ).json()
      return { fileId: done.fileId, versionId: done.versionId, bytes: body.length, sha256: digest }
    },
    /** One exact version, as a fetch Response to stream on. Check your own user's rights first. */
    async get(fileId, versionId, { range } = {}) {
      return call('GET', `/scopes/${await home()}/items/${fileId}/versions/${versionId}/content`, {
        headers: range ? { range } : {},
      })
    },
    /** Files people handed to this app and that it can download now, oldest first. */
    async received() {
      const s = await home()
      const files = []
      let cursor = ''
      do {
        const page = await (await call('GET', `/scopes/${s}/received${cursor && `?cursor=${encodeURIComponent(cursor)}`}`)).json()
        files.push(...page.items)
        cursor = page.nextCursor ?? ''
      } while (cursor)
      return files
    },
    /** One received file, by its id from received(), as a fetch Response to stream on. */
    async receive(id) {
      return call('GET', `/scopes/${await home()}/received/${id}/content`)
    },
    /** Keep a temporary file after all. */
    async keep(fileId) {
      const s = await home()
      const item = await (await call('GET', `/scopes/${s}/items/${fileId}`)).json()
      await call('PATCH', `/scopes/${s}/items/${fileId}`, {
        json: { expiresAt: null },
        headers: { 'if-match': `"${item.revision}"`, 'idempotency-key': randomUUID() },
      })
    },
    /** Move a file to Trash. DonLoft deletes it for good after its time there (30 days). */
    async remove(fileId) {
      const s = await home()
      const item = await (await call('GET', `/scopes/${s}/items/${fileId}`)).json()
      await call('POST', `/scopes/${s}/items/${fileId}/trash`, {
        headers: { 'if-match': `"${item.revision}"`, 'idempotency-key': randomUUID() },
      })
    },
  }
}
