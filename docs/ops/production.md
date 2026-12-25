# Production launch kit

**Status: prepared, not deployed.** Nothing here has run against the production server.
Production is changed only after the owner says go, and only through these steps.

The kit is `deploy/production/` (Dokploy Compose file, Caddyfile, environment template).
CI rehearses the whole kit with `deploy/production/rehearse.sh`: it starts every service with made-up
keys and a throwaway storage server, and runs the production smoke test against it. It also proves
that the deploy stops while a required value is empty or the legal pages are drafts, that no host port
is published and that only AccessLobby sign-in is possible. Anyone with Docker can run the same script.
What it cannot prove: the real server, domain, Backblaze bucket and AccessLobby client.

## How production differs from staging

| | Staging (`deploy/dokploy`) | Production (`deploy/production`) |
|---|---|---|
| Password gate | Yes (basic auth) | No |
| Sign-in | Test names or AccessLobby | AccessLobby only; test sign-in is forced off |
| Files | Server disk or object storage | Object storage required |
| Search engines | `noindex` | Indexed |
| HSTS | No | One year, subdomains |
| Database backups | Nightly, 14 kept | Same, plus a copy of each off the server (gate 4) |
| Logs | Limited by size | Also by age: 60 days, checked weekly (gate 8) |
| Virus scanner | Off until its memory is known to be free | Off until switched on; decide before people outside the company upload ([file safety](../33-file-safety.md)) |

## Gates before the first deploy

Each gate needs evidence, not a promise.

1. **Owner's go-ahead** for production, the domain and the server.
2. **AccessLobby production client** registered like staging (request, DNS proof, review,
   activation) with the production callback, sign-out and back-channel URLs.
   Evidence: sign-in, Join, refusal without a grant, both sign-outs, back-channel logout pass on
   staging first. Team workspaces and connected apps also need a newer AccessLobby release than the
   14 December one its production runs; everything else works without it.
3. **Object storage**: a private, encrypted bucket and a key limited to that bucket.
   Evidence: the S3 adapter tests pass against it, and an upload/download round trip on staging.
4. **Backups off the server**: built (`deploy/backup/offsite.sh`), needs its bucket. Make a second
   private bucket with encryption on, a rule that removes files after 90 days (every version gone within 97 days, because [old copies of
   moved files](storage.md#several-storages-at-once) stay that long), and versioning or object
   lock. Its key may list, read and write files in that bucket, and must not delete. The
   backup service then copies every backup there and restores one copy a week into a scratch
   database. Evidence: `/health/backups` says `"offsite":"ok"`, or `offsite.sh check` passes.
5. **Legal pages approved**: placeholders in `app/legal/details.ts` filled and `DRAFT = false`.
6. **Domain and DNS**: production host in Cloudflare (proxied), certificate issued by Dokploy.
7. **Monitoring**: built (`.github/workflows/production-smoke.yml`). After the first deploy, set the
   repository variable `PRODUCTION_URL`. It then checks every hour and opens a GitHub issue labelled
   `production-down`. GitHub often starts scheduled runs late, so add an outside uptime
   check on `/health` for faster alarms.

8. **Logs end within 90 days**, as the privacy notice says. Docker limits logs by size only, so
   `deploy/production/renew-logs.sh` makes each container older than 60 days again, which ends its log. The
   data is in volumes and stays; DonLoft answers nothing for a few seconds. After the first deploy, make a
   weekly schedule in Dokploy, at a quiet hour, that runs
   `bash <the app's folder>/code/deploy/production/renew-logs.sh <App Name>`: a "Dokploy Server" job, or a
   "Server" job when Dokploy runs elsewhere. INFERRED from Dokploy's documentation: the folder is
   `/etc/dokploy/compose/<App Name>`; look before you save it. Run it once by hand.
   Evidence: `/health/backups` shows `logsSince`. The hourly check fails while it is empty or older than
   90 days. To keep a log for an investigation, copy it out first, and switch the schedule off meanwhile.

## Deploy (after the gates)

1. In Dokploy on the production server: new project `DonLoft`, Compose service `donloft`,
   GitHub `WB-DevWorld/DonLoft`, branch `main`, Compose Path `./deploy/production/docker-compose.yml`.
2. Environment: copy `deploy/production/.env.example` and fill every value in Dokploy (never in Git).
3. Domains: `SITE_HOST` → service `web`, port 80, HTTPS, Let's Encrypt.
4. Deploy, then check: containers healthy, `https://SITE_HOST/health` is `ok`, sign-in works, a
   test upload and download return the same bytes, `node dist/storage-cli.js check https://SITE_HOST`
   passes in the `api` container, and `scripts/staging-smoke.sh https://SITE_HOST production` passes
   once the first backup has been copied and restored (a few minutes).
5. Name the people who run DonLoft. Each signs in and opens `/#operations`, which shows their ID: put it in
   `DONLOFT_OPERATORS`. For people who may connect apps, the Developers page shows a
   different ID, which goes in `DONLOFT_APP_DEVELOPERS`.
   Until then nobody can open those pages, not even the owner. Deploy again.
6. Leave autodeploy **off** for production at first; deploy deliberately after staging is green.

## If the server is lost

On a new server: deploy as above with the same environment, stop `api`, then in the `backup` container
run `offsite.sh fetch` and `backup.sh restore /backups/<the file it names>`. The
fetch also brings the last record of who may open what, so withdrawn access stays closed; the log says from
when the record is. If the restore stops because there is no usable record, choose as described under
[Database backups](../../deploy/staging/README.md#database-backups). Everyone is signed out. Read the log, then start `api`. People's files are in object storage and are not on the server. CI
tests this order with an empty server.

## Rollback

- App: redeploy the previous commit in Dokploy. Migrations so far add tables and columns and loosen one rule, so the previous API runs on
  the newer schema. Migration 0023 also ends sharing on files already in Trash, and going back does not bring that sharing back.
- Data: stop `api`, `backup.sh restore /backups/<file>`, read what the log says about access
  (see [Database backups](../../deploy/staging/README.md#database-backups)), start `api`. Files in object storage are
  not touched by a database restore; purged files are gone unless the bucket keeps versions.
