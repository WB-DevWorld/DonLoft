# Every setting

**Read from the code on `main` at [`ea4fb4a`](https://github.com/WB-DevWorld/DonLoft/commit/ea4fb4a), 24 December 2026.** Sources: `api/src/config.ts`, `api/src/s3.ts`, `api/src/main.ts`, `deploy/`. A setting that is wrong stops the API at the start with a sentence that names it.

**Where values go:** in the hosting platform's environment screen. Never in Git, a pull request or a chat. Templates without values: [`api/.env.example`](../../api/.env.example), `deploy/dokploy/.env.example`, `deploy/production/.env.example`.

Secrets are marked 🔑.

## API: starting up

| Setting | Default | Meaning |
| --- | --- | --- |
| `NODE_ENV` | | `production` switches off every setting meant for local tests |
| `HOST`, `PORT` | `0.0.0.0`, `8787` | Where the API listens |
| `DATABASE_URL` 🔑 | | PostgreSQL. `PGHOST`, `PGUSER`, `PGPASSWORD` 🔑 and `PGDATABASE` work too. Without either, an embedded database is used: for trials only |
| `DONLOFT_DATA_DIR` | `./.data/pg` | Where the embedded database keeps its files |
| `DONLOFT_MIGRATE_ON_START` | on | `0`: do not apply migrations; run `npm run migrate` |
| `DONLOFT_DEBUG` | off | Any value prints full errors. They can hold private data: local use only |

## API: sign-in

| Setting | Default | Meaning |
| --- | --- | --- |
| `DONLOFT_AUTH_MODE` | `oidc` | `dev` trusts the `X-Dev-Person` header. Never on a public address |
| `DONLOFT_ALLOW_DEV_AUTH` | off | `1` allows `dev` with `NODE_ENV=production`. Only on a closed staging host |
| `DONLOFT_DEV_TEAMS` | | JSON with test organizations. `dev` mode only |
| `DONLOFT_OIDC_ISSUER` | | AccessLobby's issuer. Makes the next two required |
| `DONLOFT_OIDC_CLIENT_ID` | | DonLoft's client |
| `DONLOFT_OIDC_REDIRECT_URI` | | Public address of `/auth/callback`, exactly as registered |
| `DONLOFT_OIDC_CLIENT_SECRET` 🔑 | empty | Empty for a public client |
| `DONLOFT_OIDC_POST_LOGOUT_URI` | `/server/` on the same site | Where "sign out of all apps" returns |
| `DONLOFT_OIDC_SCOPE` | `openid profile email` | |
| `DONLOFT_OIDC_PERSON_CLAIM` | `sub` | Used only without an AccessLobby API |
| `DONLOFT_OIDC_ALLOW_HTTP` | off | Local tests only; ignored in production |
| `DONLOFT_ACCESSLOBBY_API` | | AccessLobby's API. Needed for teams, apps and session receipts |
| `DONLOFT_ACCESSLOBBY_WEB` | worked out from the API's address | AccessLobby's website |
| `DONLOFT_ACCESSLOBBY_AUDIENCE` | `accesslobby-api` | Audience the access token must have |
| `DONLOFT_SESSION_HOURS` | `8` | Longest sign-in |
| `DONLOFT_STANDING_SERVICE_ID`, `DONLOFT_STANDING_KEY` 🔑 | empty: off | DonLoft's own service in AccessLobby and its private key (PEM in base64, on one line), to [ask who closed their account or left a team](../ops/accesslobby.md#ask-who-closed-their-account-or-left). Both or neither |

How to register and test: [AccessLobby runbook](../ops/accesslobby.md).

## API: people with extra rights

| Setting | Default | Meaning |
| --- | --- | --- |
| `DONLOFT_OPERATORS` | nobody | AccessLobby person IDs that may open Operations, Reports, Support and set plans |
| `DONLOFT_APP_DEVELOPERS` | nobody | Who may connect apps: DonLoft account IDs, or `*` for everyone. Name people in production |
| `DONLOFT_SHARED_APPS` | none | App IDs that everyone may give files to |

## API: limits

| Setting | Default | Meaning |
| --- | --- | --- |
| `DONLOFT_DEFAULT_QUOTA_BYTES` | 2 GB | Space for a new personal workspace |
| `DONLOFT_TEAM_QUOTA_BYTES` | 2 GB | Space for a new team workspace |
| `DONLOFT_MAX_UPLOAD_BYTES` | 5 GB | Largest file |
| `DONLOFT_PART_SIZE` | 8 MB | Size of one uploaded part. The proxy refuses bodies above 64 MB |
| `DONLOFT_UPLOAD_TTL_SECONDS` | 1 day | How long an unfinished upload keeps its space |
| `DONLOFT_MAX_OPEN_UPLOADS` | `20` | Per workspace |
| `DONLOFT_TRASH_RETENTION_DAYS` | `30` | `0` keeps Trash until emptied by hand. A plan can have its own ([rules](../32-keeping-files.md)) |
| `DONLOFT_ACCOUNT_CLOSING_DAYS` | `30` | Days in which a person can change their mind after [closing their account](../closing-an-account.md). At least 1. The terms name the same number: change both |
| `DONLOFT_PUBLIC_DAILY_BYTES` | `53687091200` (50 GB) | What one workspace's links and public pages may send in a day, UTC. `0`: no limit. Used until an operator saves a limit in Operations ([rules](../31-usage-and-plans.md#the-daily-limit-on-links-and-public-pages)) |
| `DONLOFT_RATE_LIMIT_PER_PERSON` | `600` | Requests a minute. `0`: no limit |
| `DONLOFT_RATE_LIMIT_PER_IP` | `6000` | Requests a minute from one address |
| `DONLOFT_SIGN_IN_LIMIT_PER_IP` | `120` | Sign-ins started a minute from one address |
| `DONLOFT_CLIENT_IP_HEADER` | the connection | Header with the visitor's address, such as `cf-connecting-ip`. `cf-connecting-ip` counts only when the request came from one of [Cloudflare's addresses](../../api/src/cloudflare.ts); set another header only if every request passes that proxy, otherwise anyone can write it |

## API: storage and file safety

| Setting | Default | Meaning |
| --- | --- | --- |
| `DONLOFT_MEDIA_MAKERS` | on when ffmpeg and pdftoppm are installed | `off`: make no clips or audio, and no page previews outside the closed service |
| `DONLOFT_DOCUMENTS` | off | Path of the socket of the [closed document service](../document-previews.md). In the deploy kits `COMPOSE_PROFILES=documents` starts it and sets this |
| `DONLOFT_TEXT_SEARCH` | on | `off`: find files by name only, and delete the words kept for [searching](../text-search.md) |
| `DONLOFT_STORAGE_DIR` | `./.data/objects` | Files on disk. Still read after a bucket is set |
| `DONLOFT_S3_BUCKET` | | Setting it sends new files to a bucket |
| `DONLOFT_S3_ENDPOINT`, `DONLOFT_S3_REGION` | , `auto` | The provider's address and region |
| `DONLOFT_S3_ACCESS_KEY_ID` 🔑, `DONLOFT_S3_SECRET_ACCESS_KEY` 🔑 | | Required with a bucket |
| `DONLOFT_S3_PREFIX` | none | Folder inside the bucket |
| `DONLOFT_S3_KEEP_DELETED` | off | `1`: deleting only hides the object, and the bucket's rule ends it later. Needs a bucket that keeps versions ([deleted by mistake](../ops/storage.md#files-deleted-by-mistake)) |
| `DONLOFT_S3_PATH_STYLE` | off | `1` for providers that need the bucket in the path |
| `DONLOFT_S3_ACCOUNT` | `s3-primary` | The name kept in the database. Do not change it once files exist |
| `DONLOFT_S3_PUBLIC_ENDPOINT` | | DonLoft's own storage address. Files then skip the API |
| `DONLOFT_EXTRA_STORES` 🔑 | none | More storages, as a JSON list on one line. It holds their keys. `account` is kept in the database: never change or reuse one ([several storages](../ops/storage.md#several-storages-at-once)) |
| `DONLOFT_EXTRA_ADDRESSES` | none | Read by the deploy kits, not the API: public addresses of those storages, separated by spaces, for the site's security policy |
| `DONLOFT_SCANNER` | off | `host:port` of the virus scanner. In the deploy kits `COMPOSE_PROFILES=scanner` starts one and sets this ([file safety](../33-file-safety.md)) |
| `DONLOFT_SCAN_MAX_BYTES` | 512 MB | Largest file sent to the scanner. Raise the scanner's own limits with it |
| `DONLOFT_MEDIA_SIGNING_SECRET` 🔑 | made once, kept in the database | At least 32 characters. Signs short-lived addresses of picture sizes. The media edge needs the same value. Set it to keep it out of database backups; changing it ends every address and app key |
| `DONLOFT_MEDIA_BASE` | the API's `/v1/media` | Address of the media edge, once it is switched on ([media](../29-media.md)) |
| `DONLOFT_SECRETS_KEY` 🔑 | new at each start | At least 32 characters. Seals keys customers lend while their files are copied out. Without it a copy pauses at each deploy |
| `DONLOFT_MEDIA_SIGNING_SECRET` 🔑 | one kept in the database | At least 32 characters. Signs [media addresses](../29-media.md). Without it the key is in every database backup, so the production kit requires it |

Order of steps: [storage runbook](../ops/storage.md#turning-it-on).

## API: messages, pages and watching

| Setting | Default | Meaning |
| --- | --- | --- |
| `DONLOFT_SITE_URL` | the site of the sign-in return address | Links in emails |
| `DONLOFT_SMTP_HOST` | | Switches email on. Makes the sender required |
| `DONLOFT_SMTP_PORT`, `DONLOFT_SMTP_TLS` | `587`, `starttls` | `implicit` on 465 and 2465. `none` is refused in production |
| `DONLOFT_SMTP_USER`, `DONLOFT_SMTP_PASSWORD` 🔑 | empty | |
| `DONLOFT_EMAIL_FROM` | | Sender, on a verified domain |
| `DONLOFT_CORS_ORIGINS` | none | Other sites allowed to call the API from a browser |
| `DONLOFT_BACKUP_STATUS` | `/status/backups.json` | The report the backup service writes. `/health/backups/ok` answers 200 or 503 from it |
| `DONLOFT_METRICS` | off | `1` answers `/metrics` without sign-in. Only behind a password or a private network |
| `DONLOFT_WEBHOOKS_ALLOW_LOCAL`, `DONLOFT_EXPORTS_ALLOW_LOCAL` | off | Local tests only; ignored in production |

## Web app, when it is built

| Setting | Meaning |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | The API's address. Without it the build is the demo. Read at build time: changing it needs a new build |
| `NEXT_PUBLIC_SITE_URL` | The site's own address, for page details |

## Deployment

| Setting | Where | Meaning |
| --- | --- | --- |
| `SITE_HOST` | Both | Host name |
| `POSTGRES_PASSWORD` 🔑 | Both | Database password |
| `STAGING_USER`, `STAGING_PASSWORD_HASH` 🔑 | Staging | The password gate |
| `BACKUP_INTERVAL_SECONDS`, `BACKUP_KEEP`, `BACKUP_KEEP_DAYS` | Staging, production | Staging: one day, 14 copies. Production: one hour, 48 copies, and the first of each of 14 days |
| `BACKUP_S3_BUCKET`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_ACCESS_KEY_ID` 🔑, `BACKUP_S3_SECRET_ACCESS_KEY` 🔑 | Both | Copies of backups off the server. This key must not be able to delete |
| `DONLOFT_DOCUMENTS_IMAGE` | Both | Another image for the document service. Not read in a release, which names its own |
| `COMPOSE_PROFILES` | Both | `scanner` starts the virus scanner, `documents` the [document service](../document-previews.md); `scanner,documents` both. Look at the server's free memory first |
| `PRODUCTION_URL` | GitHub repository variable | Switches on the production check |

The media edge has its own settings in its [README](../../deploy/media-edge/README.md).

## Test and tool settings

`TEST_DATABASE_URL` and `TEST_S3_ENDPOINT` make the API tests use a real PostgreSQL and S3 server. `LOAD_DATABASE_URL` and `LOAD_SECONDS` belong to [`scripts/load-test.mjs`](../../scripts/load-test.mjs).

## Adding a setting

Read it in `config.ts` with a safe default, refuse a wrong value with a sentence, and add it here and to the templates in the same pull request.
