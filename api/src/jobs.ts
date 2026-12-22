import { randomUUID } from 'node:crypto'
import type { Db } from './db.ts'

/**
 * Timed work shared by every copy of the API. Each job has one row in scheduled_job; a copy takes
 * a due job by leasing its row, so a job runs in one place at a time and at most once per
 * interval. If that copy stops, the lease runs out and another copy takes the job over. A copy
 * that only stalled may then overlap with it, so every job must still be safe to repeat.
 */
export interface Job {
  name: string
  everyMs: number
  run: () => Promise<unknown>
}

export interface JobOptions {
  /** How long a lease outlives its last renewal. Renewed three times as often while a job runs. */
  leaseMs?: number
  onError?: (error: unknown, job: string) => void
}

/** Add jobs this version knows; existing rows keep their schedule. */
export async function registerJobs(db: Db, jobs: Job[]) {
  await db.query(`INSERT INTO scheduled_job (name) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING`, [
    jobs.map((j) => j.name),
  ])
}

export interface JobRunner {
  /** Take and run whatever is due and not already running here. Resolves when those runs end. */
  tick(): Promise<string[]>
  /** Take nothing more, wait up to `waitMs` for running jobs, and hand back the rest. */
  stop(waitMs?: number): Promise<void>
}

export function jobRunner(db: Db, jobs: Job[], opts: JobOptions = {}): JobRunner {
  const leaseMs = opts.leaseMs ?? 120_000
  const token = randomUUID()
  const running = new Map<string, Promise<void>>()
  let stopped = false
  let claiming: Promise<unknown> = Promise.resolve()

  async function claim(names: string[]) {
    const r = await db.query<{ name: string }>(
      `UPDATE scheduled_job SET lease_token = $2, lease_until = now() + $3::float8 * interval '1 millisecond', last_started_at = now()
       WHERE name IN (
         SELECT name FROM scheduled_job
         WHERE name = ANY($1::text[]) AND next_run_at <= now() AND (lease_until IS NULL OR lease_until <= now())
         FOR UPDATE SKIP LOCKED)
       RETURNING name`,
      [names, token, leaseMs],
    )
    return r.rows.map((x) => x.name)
  }

  async function run(job: Job) {
    const renew = setInterval(() => {
      db.query(
        `UPDATE scheduled_job SET lease_until = now() + $3::float8 * interval '1 millisecond' WHERE name = $1 AND lease_token = $2`,
        [job.name, token, leaseMs],
      ).catch((e) => opts.onError?.(e, job.name))
    }, leaseMs / 3)
    renew.unref()
    let error: string | null = null
    try {
      await job.run()
    } catch (e) {
      error = String((e as Error)?.message ?? e).slice(0, 500)
      opts.onError?.(e, job.name)
    } finally {
      clearInterval(renew)
    }
    // lease_token: if another copy took over meanwhile, the row is its to finish.
    await db
      .query(
        `UPDATE scheduled_job SET lease_token = NULL, lease_until = NULL, last_finished_at = now(),
           next_run_at = now() + $3::float8 * interval '1 millisecond',
           last_error = $4, failures = CASE WHEN $4::text IS NULL THEN 0 ELSE failures + 1 END
         WHERE name = $1 AND lease_token = $2`,
        [job.name, token, job.everyMs, error],
      )
      .catch((e) => opts.onError?.(e, job.name))
  }

  return {
    async tick() {
      const idle = jobs.filter((j) => !running.has(j.name))
      if (stopped || !idle.length) return []
      const claimed = claim(idle.map((j) => j.name))
      claiming = claimed.catch(() => {})
      const names = await claimed
      const runs = idle
        .filter((j) => names.includes(j.name))
        .map((j) => {
          const p = run(j).finally(() => running.delete(j.name))
          running.set(j.name, p)
          return p
        })
      await Promise.all(runs)
      return names
    },
    async stop(waitMs = 5_000) {
      stopped = true
      await claiming
      let timer: NodeJS.Timeout | undefined
      await Promise.race([
        Promise.all(running.values()),
        new Promise<void>((r) => (timer = setTimeout(r, waitMs))),
      ])
      clearTimeout(timer)
      await db.query(`UPDATE scheduled_job SET lease_token = NULL, lease_until = NULL WHERE lease_token = $1`, [token])
    },
  }
}
