# Watching the API

Two things show what the API is doing, with no outside account: its log, and `/metrics`.

## The log

Every request ends in one JSON line:

```json
{"level":30,"time":1766374000000,"reqId":"7c0e…","method":"GET","route":"/v1/links/:token","status":404,"ms":6,"code":"link_unavailable","msg":"request"}
```

| Field | Meaning |
|---|---|
| `reqId` | The `Request-ID` header of the answer, also `requestId` in every error the app receives. Search for it to find what happened to one request. |
| `route` | The route pattern. The real address is never written. `unmatched` is an address the API does not have. |
| `code` | The error code the caller got. |
| `aborted` | The caller left, or a download broke off, before the answer was complete. |
| `level` | 30 normal, 40 warning (an answer of 500 or above), 50 error. |

An unexpected failure also writes an error line with the same `reqId`, with the error's type, code
and stack. Successful `/health` and `/metrics` requests are not logged.

On staging: Dokploy → project DonLoft → `donloft-staging` → Logs → the `api` container. Or, in the
compose folder:

```sh
docker compose logs api --no-log-prefix | grep '"level":[45]0'     # problems only
docker compose logs api --no-log-prefix | grep '<Request-ID>'       # one request
```

Docker keeps the newest 50 MB of log for each container (5 files of 10 MB) and deletes older lines, so
logs cannot fill the server's disk. The limit is the `logging` part of the compose files in `deploy/`,
and CI (`scripts/check-log-limits.sh`) refuses a service without one. A new limit applies when the
container is made again, and that also ends its old log.

## Metrics

`https://staging.donloft.com/metrics` (staging user and password) answers in Prometheus text format.

| Metric | Shows |
|---|---|
| `donloft_http_requests_total` | Requests by method, route and status (`aborted` when the caller left first) |
| `donloft_http_request_duration_seconds` | How long answers take, by method and route |
| `donloft_log_problems_total` | Warnings and errors logged, background work included |
| `donloft_database_up` | 0 when the database did not answer within 2 seconds |
| `donloft_queue_waiting`, `_failed`, `_oldest_seconds` | Photo sizes, file checks, webhook deliveries and emails: how many wait, how many were given up on, how old the oldest is. A failed photo waits a few minutes on purpose before its next try. |
| `donloft_job_failures` | Timed jobs: runs failed since the last good one. Above 0 is a problem; the log says `timed job failed` |
| `donloft_job_since_finished_seconds` | Timed jobs: time since the last run ended. They run about once a minute (`storage-report` and `read-stored-files` once a day), so much longer means they stopped |
| `donloft_storage_report`, `_age_seconds` | What the daily comparison of storage with the records counted. `missing` and `wrongSize` should be 0 ([storage](storage.md#is-everything-stored-accounted-for)) |
| `donloft_storage_damaged` | Stored copies that did not read back as what was saved. `damaged` should be 0 ([storage](storage.md#are-the-files-still-what-was-saved)) |
| `nodejs_*`, `process_*` | Memory, CPU and event loop delay |

Counts start at zero when the API restarts. They belong to one API process: with several copies,
collect from each one. The queue and job numbers come from the database and are the same everywhere.

**Who can see it.** The route asks for no sign-in, so it exists only with `DONLOFT_METRICS=1`. The
staging files set it, and Caddy keeps it behind the staging password; the staging smoke test checks
that after each merge and about three times a day. `deploy/production` neither sets it nor passes `/metrics` on. To collect
metrics there, read `api:8787/metrics` from inside the private network.

## A watcher outside

| Address | 200 means | Anything else |
|---|---|---|
| `/health` | The web server, the API and the database answer | The app is down |
| `/health/backups/ok` | The last backup, its copy elsewhere and the restore check are in order, and the backup service reported within three hours | Read `/health/backups` for what is wrong |

Both need no password and say nothing private. `/health/backups` itself always answers 200, so don't
let a watcher rely on it. The second one works without the database and writes no log lines. The teams'
[monitoring](https://github.com/WB-DevWorld/Monitoring-Stack) asks staging's `/health` every 30 seconds.

## What must stay out

No file names, email addresses, session values, share-link tokens or signed storage addresses, in
either place, nor in Caddy's log, where both Caddyfiles leave out the address and headers of a failed
request. `api/src/observe.ts` cleans error text, and `api/tests/observe.test.ts` checks it. When
adding a log line, log IDs or counts, and pass errors as `{ err }`. When adding a metric, use only
labels with a small fixed set of values.
