# Incidents and recovery

What to do when something is wrong. 24 December 2026. The commands come from the runbooks linked beside them. **Only staging exists. No real incident has been handled with this page yet**, and the loss of a server has been rehearsed only in CI.

## First ten minutes

1. **Write down the time and what you see.** Use a private place if it concerns people or access.
2. **Is it DonLoft?** Open `/health`. Then `scripts/staging-smoke.sh https://staging.donloft.com`, which needs no password.
3. **Can someone see what they should not, or is data being lost?** Then close first and explain later: stop `api` in the hosting platform. Files stay where they are.
4. **Did it start with a merge?** Go back: redeploy the previous commit. Migrations only add, so the older API runs on the newer database.
5. **Tell the owner** what is affected, since when, and what you did. Say what you do not know.

DonLoft shares its staging server. **Never restart, stop or clean anything there that is not DonLoft's.**

| How bad | Means | Act |
| --- | --- | --- |
| 1 | Someone can open files they should not, or files are being lost | Close now. Tell the owner at once |
| 2 | Nobody can sign in, upload or open | Now |
| 3 | One function fails, or a backup is late | The same day |
| 4 | Cosmetic | An ordinary change |

RECOMMENDED: these levels have not been approved by the owner. Nobody is on call.

## What tells you

| Signal | Where |
| --- | --- |
| Issue `staging-down` | Opened by the [staging check](../../.github/workflows/staging-smoke.yml), planned every 3 hours and after merges. GitHub starts the planned ones about three times a day |
| Failed job on `main` | An issue opened by CI |
| `/health/backups` | When the last backup and restore check passed, and `freeGiB`, the free space on the server's disk, read about every five minutes. Always answers 200: read its text |
| `/health/backups/ok` | 200 while backups are in order, 503 when one failed, is late, or the backup service stopped. For a watcher outside GitHub |
| `/metrics`, the API's log | [Monitoring](monitoring.md) |
| Operations page | Queues, jobs, storage report |

A person who meets an error sees a request ID. Search the log for it, or use the [support lookup](../32-moderation.md#helping-a-customer).

## Common cases

### Staging does not answer

Look at the containers in the hosting platform. `db` unhealthy: read its log and check the server's disk space. `api` restarting: its first log line usually names a wrong setting ([all settings](../guide/CONFIGURATION.md)). `web` up and `api` down gives 502. If other products are down too, it is the server, not DonLoft.

### The database does not answer

`/health` and everything else answer 503 `unavailable`, after up to about 15 seconds. The API keeps running and goes on by itself once `db` is back: don't restart it. The log says `a database connection broke`, then `The database cannot be reached`. Look at the `db` container and the disk. One statement may take two minutes; a longer one is stopped, and its request answers 500 with code `57014` in the log. Migrations have no limit.

### AccessLobby does not answer

People get 503 `sign_in_unconfirmed` 90 seconds after the last good answer. Sessions are kept and work again when AccessLobby does. Do not switch to test sign-in: it lets anyone claim any name. Check AccessLobby's status and tell its team.

### A file does not open

Look it up by its ID in Support. Run `node dist/storage-cli.js report` in the `api` container: **Missing** or **another size** means the bytes are gone or cut short. Restore that object from a copy of the storage. On staging there is no such copy.

### Someone has access they should not have

1. The owner of the file removes it, or an operator [blocks](../32-moderation.md#blocking) the file or workspace.
2. Read the audit records for that file: who shared it, and when.
3. The panel shows which devices confirmed they let go of their copy. What was downloaded cannot be recalled; say so.
4. If the code let it happen: close, write the failing test, fix, and check whether others were affected.

### A key or password leaked

1. **Make a new one and switch to it before anything else.** Deleting the message or commit does not help.
2. Stop the old one at its provider.
3. Look for use you cannot explain since it leaked.
4. Then remove it from where it was. Do not rewrite shared Git history without the owner's word.

| Secret | Effect of changing it |
| --- | --- |
| Storage key | None for people, if the new one works first |
| Database password | A short stop. Change it in the database and the settings together |
| `DONLOFT_SECRETS_KEY` | Copies to customers' storage pause until the owner enters their key again |
| `DONLOFT_MEDIA_SIGNING_SECRET` | Every signed media address stops working. Give the media edge the same new value; apps need new keys |
| Email password | Emails wait and are tried again |
| An app's key | Changed in AccessLobby, not here |

### Webhooks or emails pile up

`donloft_queue_waiting` grows. The log says why. Deliveries are retried (webhooks about three days, emails about one), so fixing the cause is usually enough.

### The disk is full

On the shared server this hits everyone. Find out what grew before deleting. Never delete the volumes `db`, `objects` or `backups`.

## Recovery

| What is lost | How to get it back | You lose | Proven |
| --- | --- | --- | --- |
| A bad version | Redeploy the previous commit | Nothing | Tests of old code on new tables: not automatic |
| The database | [Restore a nightly backup](../../deploy/staging/README.md#database-backups) | Up to a day | Each week on staging, in a throwaway database |
| The whole server | [Production kit](production.md#if-the-server-is-lost) | Up to a day | In CI, with made-up keys. Never for real |
| A file someone deleted | Trash, for 30 days | Nothing | API tests |
| Files on staging's disk | **They cannot be recovered** | Everything | There is no copy |
| Files in a bucket | The provider's versions, if switched on | Depends on the bucket | UNKNOWN: no bucket yet |

**After restoring the database:**

- Read the log. It says which withdrawn access was closed again, from when the record of it is, and what needs a person to look at. If the restore stopped, it changed nothing and says what to choose.
- Files added since the backup have no record any more. The storage report lists them as "without a record", and they are the only copy. **Do not delete them.**
- Tell people what period is missing. After the loss of the database, what they withdrew in its last minutes may be open again.

The targets are not decided: how much may be lost (today a day), and how long a recovery may take (UNKNOWN, never timed). The owner decides.

## If people's data was exposed

Laws can require telling the authority and the people within a short time. For example, the EU's GDPR asks for notice to the authority within 72 hours where it applies. Which laws apply to DonLoft, and who sends the notice, is for the owner and a lawyer (UNKNOWN). Keep the times, what was exposed, whose it was and what you did.

## Afterwards

Within two days, write down what happened, the cause and what now prevents it. The part that others can use goes in [lessons learned](../knowledge/LESSONS_LEARNED.md); the fault people met goes in the [experience audit](../quality/EXPERIENCE-AUDIT.md). No names and no private details: this repository is public.
