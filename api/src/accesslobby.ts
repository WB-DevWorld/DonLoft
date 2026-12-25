// AccessLobby identity API (docs: AccessLobby integration contract v0.1).
// The backend calls it with the signed-in person's access token; nothing here reaches a browser.

/** Why a sign-in was refused, as the sign-in pages explain it (SIGN_IN_REFUSALS in lib/api.ts). */
export type Refusal =
  | 'denied'
  | 'closed'
  | 'suspended'
  | 'retry'
  | 'wait'
  | 'unavailable'
  | 'cancelled'
  | 'expired'
  | 'setup'
  | 'refused'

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
  /** Present when this AccessLobby gives receipts: proof of this sign-in that can be asked about later. */
  receipt: { value: string; expiresAt: number } | null
}

/** Receipts that follow the sign-in instead of the 15-minute access token (contract, "Receipt v0.2"). */
const RECEIPT_CONTRACT = 'accesslobby.peer-session.v0.2'

async function call(api: string, path: string, accessToken: string, f: typeof fetch, headers: Record<string, string> = {}) {
  try {
    const r = await f(api + path, {
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json', ...headers },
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

/** Codes that say something about this person or this app (AccessLobby docs/peers/errors.md). */
const REASONS: Record<string, Refusal> = {
  identity_suspended: 'suspended',
  application_entry_denied: 'denied',
  application_signup_closed: 'closed',
  invalid_peer_session: 'denied',
  application_unavailable: 'setup',
  session_receipt_unavailable: 'setup',
}

/** An unknown code is a problem with this sign-in, never a decision about the person. */
function refuse(path: string, status: number, body: Record<string, unknown>): never {
  const c = code(body)
  const known = Object.hasOwn(REASONS, c) ? REASONS[c]! : null
  const reason =
    status === 429 ? 'wait' : status >= 500 ? 'unavailable' : (known ?? (status === 401 ? 'retry' : 'refused'))
  throw new SignInRefused(reason, `${path} ${status} ${c}`)
}

/** GET /v1/me: the durable AccessLobby person for this access token, with a receipt when offered. */
export async function resolvePerson(api: string, accessToken: string, f: typeof fetch = fetch): Promise<AccessLobbyPerson> {
  const { status, body } = await call(api, '/v1/me', accessToken, f, { 'x-accesslobby-session-receipt': '2' })
  if (status !== 200) refuse('/v1/me', status, body)
  const person = body.person as { id?: unknown; status?: unknown } | undefined
  if (body.contract !== 'accesslobby.identity.v0.1' || typeof person?.id !== 'string' || !person.id)
    throw new SignInRefused('unavailable', '/v1/me answered an unknown contract')
  if (person.status !== 'active') throw new SignInRefused('suspended', `/v1/me person ${String(person.status)}`)
  // An older AccessLobby leaves peerSession out. One that is there must be right.
  if (body.peerSession === undefined) return { id: person.id, receipt: null }
  const r = body.peerSession as { contract?: unknown; receipt?: unknown; expiresAt?: unknown } | null
  if (
    r?.contract !== RECEIPT_CONTRACT ||
    typeof r.receipt !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(r.receipt) ||
    !Number.isSafeInteger(r.expiresAt) ||
    (r.expiresAt as number) * 1000 <= Date.now()
  )
    throw new SignInRefused('unavailable', '/v1/me answered an unknown receipt')
  return { id: person.id, receipt: { value: r.receipt, expiresAt: r.expiresAt as number } }
}

/** POST /v1/peer-sessions/status: is this sign-in still good? 'unknown' means AccessLobby could not say. */
export async function receiptStatus(
  api: string,
  clientId: string,
  receipt: string,
  f: typeof fetch = fetch,
): Promise<'active' | 'ended' | 'unknown'> {
  try {
    const r = await f(api + '/v1/peer-sessions/status', {
      method: 'POST',
      headers: { authorization: `PeerSession ${receipt}`, 'x-accesslobby-client-id': clientId, accept: 'application/json' },
      signal: AbortSignal.timeout(5_000),
    })
    const body = (await r.json()) as Record<string, unknown>
    if (r.status === 401 && code(body) === 'invalid_peer_session') return 'ended'
    if (r.status !== 200 || body.contract !== RECEIPT_CONTRACT || typeof body.active !== 'boolean') return 'unknown'
    return body.active ? 'active' : 'ended'
  } catch {
    return 'unknown'
  }
}

/** GET /v1/application-entry: may this person enter DonLoft now (broad entry, not permissions). */
export async function checkEntry(api: string, accessToken: string, clientId: string, f: typeof fetch = fetch) {
  const { status, body } = await call(api, '/v1/application-entry', accessToken, f)
  if (status !== 200) refuse('/v1/application-entry', status, body)
  if (body.contract !== 'accesslobby.app-entry.v0.1' || body.admitted !== true || body.clientId !== clientId)
    throw new SignInRefused('unavailable', '/v1/application-entry answered an unknown contract')
}

const MEMBERSHIPS_CONTRACT = 'accesslobby.memberships.v0.3'
const CHOICES = ['not_chosen', 'chosen', 'none', 'ended'] as const
const ORG_ROLES = ['owner', 'administrator', 'member'] as const
const ORG_STATUSES = ['active', 'suspended'] as const
export interface OrganizationAnswer {
  personId: string
  state: (typeof CHOICES)[number]
  organization: { id: string; name: string; role: (typeof ORG_ROLES)[number]; status: (typeof ORG_STATUSES)[number] } | null
}

const STANDING_CONTRACT = 'accesslobby.standing.v0.1'
/** People and memberships together, in one question. */
export const STANDING_LIMIT = 100
const PERSON_STANDINGS = ['active', 'suspended', 'closed', 'unknown'] as const
const MEMBERSHIP_STANDINGS = ['active', 'suspended', 'ended', 'not_shared', 'unknown'] as const
export interface MembershipQuestion {
  personId: string
  organizationId: string
}
export interface StandingAnswer {
  /** In the order asked. closedAt is there exactly when the account is closed. */
  people: { id: string; standing: (typeof PERSON_STANDINGS)[number]; closedAt: string | null }[]
  memberships: (MembershipQuestion & { standing: (typeof MEMBERSHIP_STANDINGS)[number] })[]
}

/**
 * POST /v1/standing: do these people and memberships still stand? Asked with a service's own token, about
 * people who are not here. Anything but a complete, clear answer throws, so that nothing is done because of it.
 */
export async function askStanding(
  api: string,
  accessToken: string,
  clientId: string,
  people: string[],
  memberships: MembershipQuestion[],
  f: typeof fetch = fetch,
): Promise<StandingAnswer> {
  const r = await f(api + '/v1/standing', {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ clientId, people, memberships }),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })
  const body = ((await r.json().catch(() => null)) ?? {}) as Record<string, any>
  if (r.status !== 200) throw new Error(`/v1/standing ${r.status} ${code(body).slice(0, 80)}`)
  const same = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase()
  if (
    body.contract !== STANDING_CONTRACT ||
    body.clientId !== clientId ||
    !Array.isArray(body.people) ||
    !Array.isArray(body.memberships) ||
    body.people.length !== people.length ||
    body.memberships.length !== memberships.length ||
    !people.every((id, i) => {
      const a = body.people[i]
      return (
        same(a?.id, id) &&
        PERSON_STANDINGS.includes(a.standing) &&
        (a.standing === 'closed' ? typeof a.closedAt === 'string' && Date.parse(a.closedAt) <= Date.now() + 300_000 : a.closedAt === null)
      )
    }) ||
    !memberships.every((m, i) => {
      const a = body.memberships[i]
      return same(a?.personId, m.personId) && same(a.organizationId, m.organizationId) && MEMBERSHIP_STANDINGS.includes(a.standing)
    })
  )
    throw new Error('/v1/standing answered an unknown contract')
  return {
    people: people.map((id, i) => ({ id, standing: body.people[i].standing, closedAt: body.people[i].closedAt })),
    memberships: memberships.map((m, i) => ({ ...m, standing: body.memberships[i].standing })),
  }
}

/** Where a person chooses the organization DonLoft may see, on the AccessLobby website. */
export const choicePath = (clientId: string) => `/apps/connected/${clientId}/organization`

/**
 * GET /v1/my-organizations v0.3: the one organization the person chose for DonLoft, if any. It says
 * who belongs where, never what they may do here. Anything but a clear answer is a reason it is not known.
 */
export async function chosenOrganization(
  api: string,
  accessToken: string,
  clientId: string,
  f: typeof fetch = fetch,
): Promise<OrganizationAnswer | 'sign_in' | 'unavailable' | 'unsupported'> {
  let status: number
  let body: Record<string, any>
  try {
    const r = await f(api + '/v1/my-organizations', {
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json', 'x-accesslobby-memberships-contract': MEMBERSHIPS_CONTRACT },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    })
    status = r.status
    body = (await r.json()) as Record<string, any>
  } catch {
    return 'unavailable'
  }
  if (status === 400 && code(body) === 'unsupported_memberships_contract') return 'unsupported'
  if (status === 401 || (status === 403 && code(body) === 'identity_suspended')) return 'sign_in'
  const { choice, organizations } = body
  if (
    status !== 200 ||
    body.contract !== MEMBERSHIPS_CONTRACT ||
    typeof body.person?.id !== 'string' ||
    !CHOICES.includes(choice?.state) ||
    choice.path !== choicePath(clientId) ||
    !Array.isArray(organizations) ||
    organizations.length !== (choice.state === 'chosen' ? 1 : 0)
  )
    return 'unavailable'
  const o = organizations[0]
  if (!o) return { personId: body.person.id, state: choice.state, organization: null }
  if (
    typeof o.id !== 'string' ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(o.id) ||
    typeof o.name !== 'string' ||
    !o.name.trim() ||
    o.name.length > 120 ||
    !ORG_ROLES.includes(o.role) ||
    !ORG_STATUSES.includes(o.organizationStatus)
  )
    return 'unavailable'
  return {
    personId: body.person.id,
    state: choice.state,
    organization: { id: o.id.toLowerCase(), name: o.name, role: o.role, status: o.organizationStatus },
  }
}
