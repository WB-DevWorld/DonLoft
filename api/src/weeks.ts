import type { Queryable } from './db.ts'
import { countingSince } from './usage.ts'

/** Ways to give a file to somebody else. An app that gets a file is not a person who opens it. */
export const SENT = `('access.granted', 'invite.created', 'review.created', 'page.published', 'collection.published', 'delivery.sent')`
/** A visitor's comment, approval or wish for changes, or files sent to a file request. The workspace's own comments are not in the history. */
export const ANSWERED = `('comment.added', 'request.received', 'review.approved', 'review.changes', 'delivery.approved', 'delivery.changes')`
const WEEKS = 12

export interface Week {
  /** Its Monday, UTC. */
  from: string
  complete: boolean
  /** People who sent something for the first time in their life here. */
  firstSends: number
  /** Things sent that somebody opened for the first time. Null for weeks before this was counted. */
  opened: number | null
  /** Things sent that a visitor commented on, approved or wants changed, and requests that received files. */
  answered: number
  /** Of firstSends: those who sent again on a later day, within 14 days. */
  sentAgain: number
  /** Whether those 14 days are over for all of them. */
  sentAgainFinal: boolean
  /** Paying customers who stayed. Null: DonLoft knows no payments (docs/31-usage-and-plans.md). */
  payingStayed: null
}

/**
 * The last weeks in five totals, newest first. They come from records DonLoft keeps anyway; no name of a
 * file, person or workspace leaves the database. When an account closes, its part leaves the past too.
 */
export async function weeklyTotals(q: Queryable, now = new Date()): Promise<{ openedSince: string; weeks: Week[] }> {
  const since = await countingSince(q, '0076_weekly_totals.sql')
  const r = await q.query<{ week: string; first_sends: number; again: number; opened: number; answered: number }>(
    `WITH week AS (
       SELECT date_trunc('week', $1::timestamptz AT TIME ZONE 'UTC') - n * interval '7 days' AS w FROM generate_series(0, $2::int - 1) n
     ), sent AS (
       SELECT a.actor_id AS who, a.at AT TIME ZONE 'UTC' AS at FROM activity a JOIN principal p ON p.id = a.actor_id AND p.kind = 'person'
       WHERE a.action IN ${SENT}
     ), first AS (
       SELECT who, min(at) AS at FROM sent GROUP BY who
     ), started AS (
       SELECT date_trunc('week', f.at) AS w, count(*)::int AS n,
         count(*) FILTER (WHERE EXISTS (SELECT 1 FROM sent s WHERE s.who = f.who AND s.at::date > f.at::date AND s.at <= f.at + interval '14 days'))::int AS again
       FROM first f GROUP BY 1
     ), opening AS (
       SELECT first_opened_at AT TIME ZONE 'UTC' AS at FROM file_link WHERE first_opened_at IS NOT NULL
       UNION ALL SELECT first_opened_at AT TIME ZONE 'UTC' FROM delivery WHERE first_opened_at IS NOT NULL
       UNION ALL SELECT claimed_at AT TIME ZONE 'UTC' FROM access_invite WHERE claimed_at IS NOT NULL
       UNION ALL SELECT min(day)::timestamp FROM page_view GROUP BY token
     ), opened AS (
       SELECT date_trunc('week', at) AS w, count(*)::int AS n FROM opening GROUP BY 1
     ), answered AS (
       -- One thing sent is one answer a week, however many comments, approvals or files came. A request has only its title in the history.
       SELECT date_trunc('week', at AT TIME ZONE 'UTC') AS w,
         count(DISTINCT (scope_id, CASE WHEN action = 'request.received' THEN 'request ' || (detail->>'title')
           WHEN action LIKE 'delivery.%' THEN 'delivery ' || (detail->>'delivery') ELSE item_id::text END))::int AS n
       FROM activity WHERE action IN ${ANSWERED} GROUP BY 1
     )
     SELECT to_char(week.w, 'YYYY-MM-DD') AS week, coalesce(started.n, 0) AS first_sends, coalesce(started.again, 0) AS again,
       coalesce(opened.n, 0) AS opened, coalesce(answered.n, 0) AS answered
     FROM week LEFT JOIN started USING (w) LEFT JOIN opened USING (w) LEFT JOIN answered USING (w) ORDER BY week.w DESC`,
    [now.toISOString(), WEEKS],
  )
  const DAY = 86_400_000
  return {
    openedSince: since.toISOString(),
    weeks: r.rows.map((x) => {
      const end = new Date(`${x.week}T00:00:00Z`).getTime() + 7 * DAY
      return {
        from: x.week,
        complete: end <= now.getTime(),
        firstSends: x.first_sends,
        opened: end <= since.getTime() ? null : x.opened,
        answered: x.answered,
        sentAgain: x.again,
        sentAgainFinal: end + 14 * DAY <= now.getTime(),
        payingStayed: null,
      }
    }),
  }
}
