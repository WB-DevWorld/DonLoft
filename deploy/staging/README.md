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
read, writes a SHA-256 next to it and keeps the newest 14. CI takes a backup, restores it into a
scratch database and compares every table's row count with the live one.

| Task | Command (in the compose folder, or Dokploy's terminal for the `backup` container) |
|---|---|
| Back up now | `docker compose exec backup backup.sh once` |
| List backups | `docker compose exec backup ls -l /backups` |
| Test a restore (scratch database, live data untouched) | `docker compose exec backup backup.sh verify` |
| Restore into the live database | `docker compose stop api && docker compose exec backup backup.sh restore /backups/donloft-<time>.dump && docker compose start api` |
| Copy a backup off the server | `docker compose cp backup:/backups/donloft-<time>.dump .` |

Settings: `BACKUP_INTERVAL_SECONDS` (default 86400) and `BACKUP_KEEP` (default 14). The container
reports unhealthy when no backup succeeded within two intervals.

These copies sit on the same server as the database, so they protect against mistakes and bad
migrations, not against losing the server. Off-server copies come next: once the B2 bucket
exists, the `backups` volume gets copied there too (Dokploy's volume backups, or an upload step
in this service).
