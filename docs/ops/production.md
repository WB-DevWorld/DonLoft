# Production launch kit

**Status: prepared, not deployed.** Nothing here has run against the production server.
Production is changed only after the owner says go, and only through these steps.

The kit is `deploy/production/` (Dokploy Compose file, Caddyfile, environment template).
CI checks that it renders, publishes no host ports, forces AccessLobby sign-in, refuses to start
without object storage, and that the Caddyfile is valid.

## How production differs from staging

| | Staging (`deploy/dokploy`) | Production (`deploy/production`) |
|---|---|---|
| Password gate | Yes (basic auth) | No |
| Sign-in | Test names or AccessLobby | AccessLobby only; test sign-in is forced off |
| Files | Server disk or object storage | Object storage required |
| Search engines | `noindex` | Indexed |
| HSTS | No | One year, subdomains |
| Database backups | Nightly, 14 kept | Same, plus off-server copies (gate 4) |

## Gates before the first deploy

Each gate needs evidence, not a promise.

1. **Owner's go-ahead** for production, the domain and the server.
2. **AccessLobby production client** registered like staging (request, DNS proof, review,
   activation) with the production callback, sign-out and back-channel URLs.
   Evidence: sign-in, Join, refusal without a grant, both sign-outs, back-channel logout pass on
   staging first.
3. **Object storage**: a private, encrypted bucket and a key limited to that bucket.
   Evidence: the S3 adapter tests pass against it, and an upload/download round trip on staging.
4. **Backups off the server**: database dumps copied to storage the server cannot delete
   (separate key, versioning or object lock). Evidence: a restore from the off-server copy into a
   scratch database (`backup.sh verify FILE`).
5. **Legal pages approved**: placeholders in `app/legal/details.ts` filled and `DRAFT = false`.
6. **Domain and DNS**: production host in Cloudflare (proxied), certificate issued by Dokploy.
7. **Monitoring**: an uptime check on `/health`, one on `/health/backups` (must say
   `"status":"ok"` with a recent `at`), and an alert when the `backup` container is
   unhealthy.

## Deploy (after the gates)

1. In Dokploy on the production server: new project `DonLoft`, Compose service `donloft`,
   GitHub `WB-DevWorld/DonLoft`, branch `main`, Compose Path `./deploy/production/docker-compose.yml`.
2. Environment: copy `deploy/production/.env.example` and fill every value in Dokploy (never in Git).
3. Domains: `SITE_HOST` → service `web`, port 80, HTTPS, Let's Encrypt.
4. Deploy, then check: containers healthy, `https://SITE_HOST/health` is `ok`, sign-in works, a
   test upload and download return the same bytes, `backup.sh once` and `backup.sh check` pass.
5. Leave autodeploy **off** for production at first; deploy deliberately after staging is green.

## Rollback

- App: redeploy the previous commit in Dokploy. Migrations so far only add tables and columns, so the previous API runs on
  the newer schema.
- Data: stop `api`, `backup.sh restore /backups/<file>`, review the access it reports as open again
  (see [Database backups](../../deploy/staging/README.md#database-backups)), start `api`. Files in object storage are
  not touched by a database restore; purged files are gone unless the bucket keeps versions.
