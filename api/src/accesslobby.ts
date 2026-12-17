// AccessLobby identity API (docs: AccessLobby integration contract v0.1).
// The backend calls it with the signed-in person's access token; nothing here reaches a browser.

/** Why a sign-in was refused, as the Server files page explains it. */
export type Refusal = 'denied' | 'closed' | 'suspended' | 'retry' | 'wait' | 'unavailable'

export class SignInRefused extends Error {
  constructor(
    readonly reason: Refusal,
    readonly detail: string,
  ) {
    super(`${reason}: ${detail}`)
  }
}

export interface AccessLobbyPerson {
  id: string
}

async function call(api: string, path: string, accessToken: string, f: typeof fetch) {
  try {
    const r = await f(api + path, {
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    })
    let body: Record<string, unknown> = {}
    try {
      body = (await r.json()) as Record<string, unknown>
    } catch {
      /* an empty or non-JSON answer is judged by its status */
    }
    return { status: r.status, body }
  } catch (e) {
    throw new SignInRefused('unavailable', `${path}: ${(e as Error).message}`)
  }
}

const code = (body: Record<string, unknown>) =>
  typeof body.error === 'string' ? body.error : typeof body.code === 'string' ? body.code : ''

/** Shared refusals for every identity call (contract: 401, 403, 429, 503). */
function refuse(path: string, status: number, body: Record<string, unknown>): never {
  const c = code(body)
  if (status === 401) throw new SignInRefused('retry', `${path} 401 ${c}`)
  if (status === 429) throw new SignInRefused('wait', `${path} 429 ${c}`)
  if (status === 403 && c === 'identity_suspended') throw new SignInRefused('suspended', `${path} 403 ${c}`)
  if (status === 403) throw new SignInRefused('denied', `${path} 403 ${c}`)
  throw new SignInRefused('unavailable', `${path} ${status} ${c}`)
}

/** GET /v1/me: the durable AccessLobby person for this access token. */
export async function resolvePerson(api: string, accessToken: string, f: typeof fetch = fetch): Promise<AccessLobbyPerson> {
  const { status, body } = await call(api, '/v1/me', accessToken, f)
  if (status !== 200) refuse('/v1/me', status, body)
  const person = body.person as { id?: unknown; status?: unknown } | undefined
  if (body.contract !== 'accesslobby.identity.v0.1' || typeof person?.id !== 'string' || !person.id)
    throw new SignInRefused('unavailable', '/v1/me answered an unknown contract')
  if (person.status !== 'active') throw new SignInRefused('suspended', `/v1/me person ${String(person.status)}`)
  return { id: person.id }
}

/** GET /v1/application-entry: may this person enter DonLoft now (broad entry, not permissions). */
export async function checkEntry(api: string, accessToken: string, clientId: string, f: typeof fetch = fetch) {
  const { status, body } = await call(api, '/v1/application-entry', accessToken, f)
  if (status === 403 && code(body) === 'application_signup_closed') throw new SignInRefused('closed', 'sign-up closed')
  if (status !== 200) refuse('/v1/application-entry', status, body)
  if (body.contract !== 'accesslobby.app-entry.v0.1' || body.admitted !== true || body.clientId !== clientId)
    throw new SignInRefused('denied', '/v1/application-entry did not admit this client')
}
