# Staging deployment

One Linux server with Docker runs the whole staging stack: PostgreSQL 16, the API and the static
frontend behind Caddy, which gets HTTPS certificates by itself.

## Steps

1. Point the staging host name (for example `staging.example.com`) at the server's IP address.
2. On the server: `git clone https://github.com/WB-DevWorld/DonLoft && cd DonLoft/deploy/staging`
3. `cp .env.example .env` and fill in `SITE_HOST`, `POSTGRES_PASSWORD` and the basic-auth hash.
4. `docker compose up -d --build`
5. Open `https://<SITE_HOST>/server/`, enter the staging password, then any test name.

To update: `git pull && docker compose up -d --build`. Data lives in the `db` and `objects`
volumes and survives updates. Database backups are automatic (see below).

## Why it is shaped this way

- The site and the API share one host (`/v1` is proxied), so the browser needs no CORS and one
  password closes everything.
- The API uses **test sign-in** until AccessLobby is connected, so the staging site must stay
  behind the password. It is marked `noindex`.
- Files stay on the server's disk unless `DONLOFT_S3_BUCKET` is set.

## Behind Dokploy (Traefik already on 80 and 443)

Add the Dokploy override so Caddy publishes no ports and Traefik routes `SITE_HOST` to it:

```sh
docker compose -f docker-compose.yml -f docker-compose.dokploy.yml up -d --build
```

The override expects Dokploy's defaults: network `dokploy-network`, entry points `web` and
`websecure`, resolver `letsencrypt`, middleware `redirect-to-https@file`. Check them in
`/etc/dokploy/traefik/traefik.yml` and adjust the labels if they differ.

## Managed by Dokploy (current staging)

Staging at `staging.donloft.com` is a Dokploy Compose service built from `main`, using
`deploy/dokploy/docker-compose.yml`. See the header of that file for the Dokploy settings.

## Database backups

The `backup` service ([deploy/backup](../backup/backup.sh)) dumps the database two minutes after
it starts and then every 24 hours into the `backups` volume. It checks that each dump can be
read, writes a SHA-256 next to it and keeps the newest 14. A restart
does not take an extra backup, so many deploys in a day cannot push out the older days.

**Restore check, every week.** The same container checks every kept backup's checksum, then
restores the newest and the oldest into a throwaway PostgreSQL server that exists only inside the
container. The restored contents must match the fingerprint of every table taken with the backup.
The live database is only read. `https://SITE_HOST/health/backups` answers without the password
with times, pass or fail and the free disk space, and the staging smoke test (every 3 hours) opens a GitHub issue when
the backup is old, the check failed or the container stopped. CI runs [test.sh](../backup/test.sh),
which feeds it damaged, cut-off and altered backups, and restores one for real under the app.

**A restore closes withdrawn access again.** A backup holds the shares, links, invitations, public pages,
galleries, memberships, sign-ins, apps, media keys and webhooks of its own moment. Whatever was no longer
allowed is closed in the same step that restores the data: a lower role stays low, a picture taken out of a
gallery stays out, a link that got a password since is ended, and a deleted webhook comes back paused. What
staff blocked and what failed the virus check since is blocked again. The log says how many of each.

**Also when the database is lost.** Every five minutes the backup service writes down what is open and what
was closed, in `access-<id>` next to the backups (and off the server, when copies are on). A new, empty
database has another ID, so it never writes over that record. A restore into it uses the record, and the log
says from when it is. What a person withdrew in the last minutes before the loss is in no record and opens
again: tell people so when you tell them what period is missing. The file is as private as a backup.

Two cases need a person:

- **No record, or only one older than the backup.** The restore stops and changes nothing. Look for a newer
  record first (`offsite.sh fetch`). Without one, choose: `--close-access` ends all sharing, app access and
  team memberships except owners', and people share again; `--keep-access` opens everything the backup has.
- **Rows that vanished.** The app never deletes shares, links, invitations, accounts or memberships, so if
  the live database lacks one that the backup has, it was lost, not withdrawn. If the record says that it was
  closed, it stays closed. Otherwise it comes back open and the log has a `WARNING`.

Not brought back: holds placed since the backup ([evidence](../../docs/32-evidence.md)), and a download limit
that was lowered since, unless it was already used up. A block that staff lifted since is a block again.

**Accounts people closed stay closed**, also with `--keep-access` and on a new server. `closed-accounts`, next to
the backups, lists their random IDs; never delete it ([how](../../docs/closing-an-account.md#a-restored-backup-does-not-bring-an-account-back)).

If the live database closed access by mistake, and that is why you restore, add `--keep-access`.
The weekly check rehearses the closing step on its throwaway copy.
The database as it was stays in `/backups/before-restore-<time>.dump` to compare with; delete that
file by hand when the restore is accepted.

| Task | Command (in the compose folder, or Dokploy's terminal for the `backup` container) |
|---|---|
| Back up now | `docker compose exec backup backup.sh once` |
| List backups | `docker compose exec backup ls -l /backups` |
| Run the weekly restore check now (live data untouched) | `docker compose exec backup backup.sh check` |
| List the copies made before each update ([releases](../../docs/ops/releases.md)) | `docker compose exec backup sh -c 'ls -l /backups/before-update-*'` |
| Check one backup | `docker compose exec backup backup.sh verify /backups/donloft-<time>.dump` |
| Restore into the live database | `docker compose stop api && docker compose exec backup backup.sh restore /backups/donloft-<time>.dump`, read what the log says about access, then `docker compose start api` |
| Copy a backup off the server | `docker compose cp backup:/backups/donloft-<time>.dump .` |

Settings: `BACKUP_INTERVAL_SECONDS` (default 86400), `BACKUP_KEEP` (default 14), `RECORD_INTERVAL_SECONDS` (default 300) and
`RESTORE_CHECK_INTERVAL_SECONDS` (default 604800). The container reports unhealthy when no backup
succeeded within two intervals, when the record of access is over an hour late, or when the last restore check failed.

These copies sit on the same server as the database. **Copies off the server** are made by the same
container ([offsite.sh](../backup/offsite.sh)) once the `BACKUP_S3_*` values name a bucket: every
backup is copied after it is made, and once a week the newest copy is fetched and restored into the
throwaway server. The key must not be allowed to delete; the bucket removes old copies itself.
`/health/backups` then says `"offsite":"ok"`, or `"off"` without a bucket. Staging has none yet.

| Task | Command (`backup` container) |
|---|---|
| Copy now | `offsite.sh push` |
| List the copies | `offsite.sh list` |
| Prove the newest copy restores | `offsite.sh check` |
| Bring a copy back | `offsite.sh fetch [donloft-<time>.dump]`, then `backup.sh restore` as above |
