import { randomUUID } from 'node:crypto'
import type { Db } from './db.ts'
import { scrub } from './observe.ts'
import { activeStores, allStores, type BlobStore } from './storage.ts'

/*
 * Checks every store every few minutes the way files use it: write a small object, read it back,
 * delete it. Stores used before only get a question. The Operations page and /metrics show the
 * result. It changes nothing by itself: reads turn to a second copy whenever a store fails them
 * (readObject in src/storage.ts), and new files are never sent to another provider unasked.
 */

const ANSWER_MS = 20_000

export async function tryStore(s: BlobStore, writes: boolean) {
  const key = `health/${randomUUID()}`
  if (!writes) return void (await s.size(key))
  const body = Buffer.from(key)
  try {
    await s.put(key, body)
    const chunks: Buffer[] = []
    for await (const c of await s.read(key)) chunks.push(Buffer.from(c as Uint8Array))
    if (!Buffer.concat(chunks).equals(body)) throw new Error('The storage returned other bytes than it was given')
  } catch (e) {
    await s.remove(key).catch(() => {})
    throw e
  }
  await s.remove(key)
}

export async function checkStores(db: Db, store: BlobStore, answerMs = ANSWER_MS) {
  const active = activeStores(store)
  return Promise.all(
    allStores(store).map(async (s) => {
      const began = Date.now()
      let timer: NodeJS.Timeout | undefined
      const problem = await Promise.race([
        tryStore(s, active.includes(s)).then(
          () => null,
          (e: unknown) => scrub(String((e as Error)?.message ?? e)).slice(0, 300) || 'Unknown error',
        ),
        new Promise<string>((r) => (timer = setTimeout(() => r('The storage did not answer in time'), answerMs))),
      ])
      clearTimeout(timer)
      await db.query(
        `INSERT INTO storage_health AS h (account_id, checked_at, failures, failing_since, last_ok_at, milliseconds, last_error)
         VALUES ($1, now(), $2, CASE WHEN $2 = 1 THEN now() END, CASE WHEN $2 = 0 THEN now() END, $3, $4)
         ON CONFLICT (account_id) DO UPDATE SET checked_at = now(), milliseconds = $3, last_error = $4,
           failures = CASE WHEN $2 = 0 THEN 0 ELSE h.failures + 1 END,
           failing_since = CASE WHEN $2 = 0 THEN NULL ELSE coalesce(h.failing_since, now()) END,
           last_ok_at = CASE WHEN $2 = 0 THEN now() ELSE h.last_ok_at END`,
        [s.account, problem ? 1 : 0, Date.now() - began, problem],
      )
      return { account: s.account, ok: !problem }
    }),
  )
}
