# Running more than one copy of the API

**Status: ready, not used.** Staging runs one copy. Tests start two real servers on one database
(`api/tests/copies.test.ts`).

## What the copies share

| Work | How copies stay out of each other's way |
| --- | --- |
| Starting up | Migrations run under a database lock. Copies starting together take turns and each file is applied once. |
| Timed cleanup (expired uploads, trash, old sessions, receipts, events) | One row per job in `scheduled_job` (`src/jobs.ts`). A copy leases a due job, so it runs in one place, about once a minute. |
| Photo sizes | Every copy works on them. Each photo is leased to one copy (`processing_job`), tried up to three times with a wait between. |
| Webhooks | Every copy sends. Each delivery is leased to one copy (`webhook_delivery`). |
| Request limits | Counted in the database (`rate_limit`), so the limit is the same however many copies run. |
| Sign-in, uploads, repeated requests | Already kept in the database. |

A copy that stops cleanly hands its timed jobs back at once. If it crashes, another copy takes them
over within two minutes, a photo within about six and a webhook within about two. After a crash a
webhook may arrive twice, which its contract allows (`docs/30-webhooks.md`).

## Before starting a second copy

1. **Storage.** Every copy must see the same files. On one server they can share the `objects`
   volume. On several servers use object storage (`storage.md`), and move files still on the old
   disk first.
2. **Database connections.** Each copy opens up to 10, and one more while it applies migrations. PostgreSQL allows 100 by default.
3. **Traffic.** Check that Caddy sends requests to every copy; its `dynamic a` upstreams look the
   name up again as copies come and go.
4. **Memory.** Each copy makes one photo's sizes at a time, so two copies can do two at once.

## Seeing the timed jobs

```sql
select name, last_finished_at, failures, last_error, lease_until from scheduled_job order by name;
```

A job that keeps failing has `failures` above 0 and says why; the API log has `timed job failed`.
