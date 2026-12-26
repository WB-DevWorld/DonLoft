import { createPublicKey } from 'node:crypto'
import { calculateJwkThumbprint, importPKCS8 } from 'jose'
import * as client from 'openid-client'
import { keepAccount, startClosing } from './account.ts'
import { askStanding, STANDING_LIMIT, type MembershipQuestion, type StandingAnswer } from './accesslobby.ts'
import type { Config, OidcConfig } from './config.ts'
import type { Db, Queryable } from './db.ts'
import { endReviewLinks } from './departments.ts'
import { ApiError } from './errors.ts'
import { endMembership, teamRef } from './teams.ts'

/*
 * DonLoft asks AccessLobby whether the people and memberships it knows still stand, because somebody who
 * closed their account there, or left an organization, may never come back here (docs/closing-an-account.md).
 *
 *   person closed           the same waiting time starts as when they close their DonLoft account themselves
 *   active, suspended       a waiting time that AccessLobby's word started ends again; nothing else
 *   membership ended        they leave the team here too, as they would at their next visit
 *   membership not_shared   the review links they made for the team close; their place stays
 *   unknown, no answer      nothing at all
 *
 * Nothing is deleted here. closeDueAccounts does that, and only after AccessLobby has said `closed` again.
 */

/** Each person is asked about once an hour, so nobody's answer is older than that by much. */
const EVERY = `interval '1 hour'`
const PEOPLE = 50
/** Most rounds in one run. The next run goes on with the rest. */
const ROUNDS = 20
const UUID = '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}'

/** Signs DonLoft's service in with its own key. The token lasts five minutes at most, so each run asks for one. */
export function serviceToken(o: OidcConfig, s: NonNullable<Config['standing']>) {
  let discovered: Promise<client.Configuration> | null = null
  async function discover() {
    const alg = s.key.asymmetricKeyType === 'ec' ? 'ES256' : 'RS256'
    const key = await importPKCS8(s.key.export({ type: 'pkcs8', format: 'pem' }) as string, alg)
    // AccessLobby names a key by its fingerprint.
    const kid = await calculateJwkThumbprint(createPublicKey(s.key).export({ format: 'jwk' }) as never)
    return client.discovery(new URL(o.issuer), `machine-${s.serviceId}`, undefined, client.PrivateKeyJwt({ key, kid }), {
      timeout: 10,
      ...(o.allowHttp ? { execute: [client.allowInsecureRequests] } : {}),
    })
  }
  return async () => {
    const cfg = await (discovered ??= discover().catch((e) => {
      discovered = null
      throw e
    }))
    return (await client.clientCredentialsGrant(cfg)).access_token
  }
}

interface Person {
  principal_id: string
  id: string
}
interface Membership extends MembershipQuestion {
  principalId: string
  scopeId: string
}

export async function checkStanding(db: Db, config: Config, token: string, f: typeof fetch = fetch) {
  const o = config.oidc!
  const done = { asked: 0, closing: 0, undone: 0, left: 0, links: 0, appsOn: 0 }
  for (let round = 0; round < ROUNDS; round++) {
    const people = (
      await db.query<Person>(
        `SELECT p.id AS principal_id, substr(p.person_ref, length($1::text) + 1) AS id
         FROM principal p LEFT JOIN person_standing t ON t.principal_id = p.id
         WHERE p.kind = 'person' AND p.status = 'active' AND starts_with(p.person_ref, $1) AND substr(p.person_ref, length($1::text) + 1) ~* '^${UUID}$'
           AND (t.asked_at IS NULL OR t.asked_at <= now() - ${EVERY})
         ORDER BY t.asked_at NULLS FIRST, p.id LIMIT ${PEOPLE}`,
        [`${o.issuer}#`],
      )
    ).rows
    if (!people.length) break
    const byPrincipal = new Map(people.map((p) => [p.principal_id, p]))
    const prefix = teamRef(o.issuer, '')
    const memberships = (
      await db.query<{ principal_id: string; scope_id: string; org: string }>(
        `SELECT b.principal_id, b.scope_id, substr(s.owner_ref, length($2::text) + 1) AS org FROM scope_binding b JOIN storage_scope s ON s.id = b.scope_id
         WHERE b.principal_id = ANY($1::uuid[]) AND b.status IN ('active', 'pending') AND s.kind = 'organization' AND s.state <> 'closed'
           AND starts_with(s.owner_ref, $2) AND substr(s.owner_ref, length($2::text) + 1) ~* '^${UUID}$'
         ORDER BY b.principal_id, b.scope_id`,
        [people.map((p) => p.principal_id), prefix],
      )
    ).rows.map((m): Membership => ({ principalId: m.principal_id, scopeId: m.scope_id, personId: byPrincipal.get(m.principal_id)!.id, organizationId: m.org }))

    let closedAt: (string | null)[] = []
    // The people first, so that the first question holds all of them.
    for (let at = 0; at === 0 || at < memberships.length; ) {
      const who = at === 0 ? people : []
      const which = memberships.slice(at, at + STANDING_LIMIT - who.length)
      const started = performance.now()
      const answer = await askStanding(
        o.accessLobbyApi,
        token,
        o.clientId,
        who.map((p) => p.id),
        which.map(({ personId, organizationId }) => ({ personId, organizationId })),
        f,
      )
      const age = () => performance.now() - started
      if (who.length) closedAt = answer.people.map((p) => p.closedAt)
      for (const [i, p] of who.entries()) await person(db, config, p.principal_id, answer.people[i]!, done)
      for (const [i, m] of which.entries()) await membership(db, o.issuer, m, answer.memberships[i]!.standing, age, done)
      if (!which.length) break
      at += which.length
    }
    await db.query(
      `INSERT INTO person_standing (principal_id, asked_at, closed_at)
       SELECT p.id, now(), a.closed_at FROM unnest($1::uuid[], $2::timestamptz[]) a (id, closed_at) JOIN principal p ON p.id = a.id AND p.status = 'active'
       ON CONFLICT (principal_id) DO UPDATE SET asked_at = now(), closed_at = EXCLUDED.closed_at`,
      [people.map((p) => p.principal_id), closedAt],
    )
    done.asked += people.length
    if (people.length < PEOPLE) break
  }
  return done
}

type Done = Awaited<ReturnType<typeof checkStanding>>

async function person(db: Db, config: Config, principalId: string, a: StandingAnswer['people'][number], done: Done) {
  if (a.standing === 'unknown') return
  try {
    await db.tx(async (q) => {
      const p = await q.query(`SELECT 1 FROM principal WHERE id = $1 AND status = 'active' FOR NO KEY UPDATE`, [principalId])
      if (!p.rowCount) return
      const c = (
        await q.query<{ lobby: boolean; closed: boolean }>(
          'SELECT accesslobby_closed_at IS NOT NULL AS lobby, closed_at IS NOT NULL AS closed FROM account_closing WHERE principal_id = $1',
          [principalId],
        )
      ).rows[0]
      // Their own request, or staff's, needs nobody's word.
      if (c && (!c.lobby || c.closed)) return
      if (a.standing !== 'closed') {
        if (!c) return
        await keepAccount(q, principalId, { actorId: null, undone: true })
        done.undone++
        return
      }
      if (c) {
        await q.query('UPDATE account_closing SET confirmed_at = now(), accesslobby_closed_at = $2 WHERE principal_id = $1', [principalId, a.closedAt])
        return
      }
      const kept = await q.query('SELECT 1 FROM person_standing WHERE principal_id = $1 AND kept_closed_at = $2', [principalId, a.closedAt])
      if (kept.rowCount) return
      await startClosing(q, config, principalId, { actorId: null, accessLobbyClosedAt: a.closedAt! })
      done.closing++
    })
  } catch (e) {
    // An app they connected may still be in use. Staff see it with `account-cli.js gone` and decide.
    if (!(e instanceof ApiError && e.code === 'apps_on')) throw e
    done.appsOn++
  }
}

async function membership(db: Db, issuer: string, m: Membership, standing: StandingAnswer['memberships'][number]['standing'], age: () => number, done: Done) {
  if (standing !== 'ended' && standing !== 'not_shared') return
  await db.tx(async (q) => {
    await q.query('SELECT 1 FROM principal WHERE id = $1 FOR NO KEY UPDATE', [m.principalId])
    if (await saidSince(q, issuer, m, age())) return
    if (standing === 'not_shared') {
      done.links += await endReviewLinks(q, m.scopeId, [m.principalId])
      return
    }
    await endMembership(q, m.scopeId, m.principalId, 'removed')
    done.left++
  })
}

/** The person was here while we asked, and AccessLobby said that they do belong to this team. */
async function saidSince(q: Queryable, issuer: string, m: Membership, ageMs: number) {
  const r = await q.query(
    `SELECT 1 FROM team_membership WHERE principal_id = $1 AND org_ref = $2 AND checked_at > now() - $3::float8 * interval '1 millisecond'`,
    [m.principalId, teamRef(issuer, m.organizationId), ageMs],
  )
  return !!r.rowCount
}
