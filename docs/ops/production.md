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
| Database backups | Nightly, 14 kept | Every hour: 48 hours of them on the server and one a day for 14 days, plus a copy of each off the server (gate 4) |
| Logs | Limited by size | Also by age: 60 days, checked weekly (gate 8) |
| Virus scanner | Off until its memory is known to be free | Off until switched on; decide before people outside the company upload ([file safety](../33-file-safety.md)) |

## What the opening release holds

The owner decided on 2 January 2027, for all projects: everything completed on staging before the launch goes live, and
only what is not completed there may stay out ([DD-38](../knowledge/DECISION_REGISTER.md)). The release already works
that way: "Release to production" takes exactly the version that staging runs and that passed its checks, so no finished
feature is left behind by the code ([releases](releases.md)).

Settings can still hold something back. Compared on 2 January 2027, from the two environment templates:

| Part | On staging | In production, unless set | To do before the opening |
|---|---|---|---|
| Connecting apps | Everyone let into staging | Nobody | Put the named people in `DONLOFT_APP_DEVELOPERS`. Opening it to everyone is the owner's choice |
| Email, virus scanner, pictures of Office files | Off by default in both; not tried on staging by our records | Off | Completed only once it has run on staging. The owner decides on each |
| Small pictures of iPhone photos | Not merged | Not there | Waits for a licence answer |

## Gates before the first deploy

Each gate needs evidence, not a promise.

1. **Owner's go-ahead** for production, the domain and the server. The server is DonLoft's own: no other project runs on it.
   Hourly backups and storage are switched on only there.
2. **AccessLobby production client** registered like staging (request, DNS proof, review,
   activation) with the production callback, sign-out and back-channel URLs.
   Evidence: sign-in, Join, refusal without a grant, both sign-outs, back-channel logout pass on
   staging first. AccessLobby's production has the release that team workspaces and connected apps
   need since 28 December 2026, by their word.
3. **Object storage**: a private, encrypted bucket and a key limited to that bucket, made in one step together
   with gate 4 ([production storage](production-storage.md)).
   Evidence: the S3 adapter tests pass against it, and an upload/download round trip on staging.
4. **Backups off the server**: built (`deploy/backup/offsite.sh`), needs its bucket. Make a second
   private bucket with encryption on, rules that remove the copies of `donloft/` after 90 days and those of `donloft-hourly/` after 7 (every version gone within 97 days, because [old copies of
   moved files](storage.md#several-storages-at-once) stay that long), and versioning or object
   lock. Its key may list, read and write files in that bucket, and must not delete. The
   backup service makes a backup every hour ([how](production-storage.md#backups-every-hour)), copies it there and restores one copy a week into a scratch
   database. Evidence: `offsite.sh ready` passes in the `backup` container, and later `/health/backups` says `"offsite":"ok"`, or `offsite.sh check` passes.
5. **Legal pages approved**: placeholders in `app/legal/details.ts` filled and `DRAFT = false`.
6. **Domain and DNS**: production host in Cloudflare (proxied), certificate issued by Dokploy.
7. **Monitoring**: built (`.github/workflows/production-smoke.yml`). After the first deploy, set the
   repository variable `PRODUCTION_URL`. It opens a GitHub issue labelled `production-down` when
   something is wrong. It is planned for every hour, but GitHub starts it about four times a day, with gaps of
   up to 11 hours ([counted](../knowledge/LESSONS_LEARNED.md#63-a-check-planned-for-every-hour-runs-four-times-a-day)).
   So a watcher outside GitHub must ask `/health` and `/health/backups/ok` before the opening. The teams' own
   [monitoring](https://github.com/WB-DevWorld/Monitoring-Stack) can: it asks DonLoft's staging every 30 seconds
   and emails the owner after 2 minutes without a 200. Adding production needs its address and the
   owner's yes, a day ahead ([issue 3](https://github.com/WB-DevWorld/Monitoring-Stack/issues/3)).
   Not `/health/backups`: that is a file and answers 200 even when backups fail.
   Evidence: both addresses are watched, and stopping the `backup` container for over three hours, once before
   the opening, brings an email.

8. **Logs end within 90 days**, as the privacy notice says. Docker limits logs by size only, so
   `deploy/production/renew-logs.sh` makes each container older than 60 days again, which ends its log. The
   data is in volumes and stays; DonLoft answers nothing for a few seconds. After the first deploy, make a
   weekly schedule in Dokploy, at a quiet hour, that runs
   `bash <the app's folder>/code/deploy/production/renew-logs.sh <App Name>`: a "Dokploy Server" job, or a
   "Server" job when Dokploy runs elsewhere. INFERRED from Dokploy's documentation: the folder is
   `/etc/dokploy/compose/<App Name>`; look before you save it. Run it once by hand.
   Evidence: `/health/backups` shows `logsSince`. The hourly check fails while it is empty or older than
   90 days. To keep a log for an investigation, copy it out first, and switch the schedule off meanwhile.

9. **Robots kept in check at Cloudflare**, set up as described under [Robots](#robots). Evidence: the tests
   named there.

## Deploy (after the gates)

1. In Dokploy on the production server: new project `DonLoft`, Compose service `donloft`,
   GitHub `WB-DevWorld/DonLoft`, branch `deploy-production`, which [Release to production](releases.md#production)
   makes and which holds finished, tested images, Compose Path `./deploy/production/docker-compose.yml`.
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

## Robots

What already helps, read in the code on 26 December 2026:

- The site is ready-made files. A robot that opens its pages costs almost nothing, and there is no shop basket.
- The secret of a share link stands after a `#`, which browsers never send. A robot without JavaScript that opens such a link only
  gets a ready-made page.
- The API refuses an address after 6,000 requests a minute (120 sign-in starts), and a person after 600.
  Once it has refused an address, it does so without asking the database until the minute ends.
- Files of links and public pages have a daily limit for each workspace.

What does not: **many addresses at once.** Every request to `/p/`, `/embed/`, `/v1/` and `/auth/` reaches the API and the
database, and each address stays under its own limit. A flood can be spread over so many addresses that each
asks only a few times, and then a limit per address misses most of it.

How much that takes: on a test computer, one copy of the API answered about 700 public pages a second, every one asked
for from a new address, and nothing failed ([load test](load.md), 26 December 2026). That test had no Cloudflare and no other apps on
the computer, so a real server will manage less.

**If DonLoft's address is part of a domain that other sites use**, agree every rule with their teams first and never
replace one that is there. The free plan allows one rate limiting rule and five custom rules, which we read as: for the whole domain
(the documentation makes rules for a domain and does not say it outright). On the free plan the rate limiting rule can only look at
the path, so it would also count `/p/` pages of the other sites. Custom rules can name DonLoft's host.

Do these before opening. The names of settings and the limits of each plan are from Cloudflare's documentation on
26 December 2026. None of it has been tried on DonLoft yet.

1. **Let only Cloudflare reach the site.** Otherwise robots go around every rule below. They cannot make up the
   address the API counts by: `cf-connecting-ip` counts only on requests from Cloudflare's addresses, and others count by
   where they came from. That needs the hosting platform's proxy to pass on who called it. If the API's log says
   `the address limits cannot tell whether requests come through Cloudflare`, it does not, and the header is believed.
   Cloudflare's list is kept in `api/src/cloudflare.ts`. The weekly CI run compares it with the published one
   (`scripts/check-cloudflare.mjs`) and opens an issue when they differ: then correct the list and release. Until that release,
   visitors who arrive through a new address share one limit; nobody is shut out for being unknown. Use a firewall that lets in only
   [Cloudflare's addresses](https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/), or
   [another of its ways](https://developers.cloudflare.com/fundamentals/security/protect-your-origin-server/). On a
   shared server, agree it with the other teams first.
   Test: a request to the server's own address with DonLoft's host name gets no answer from DonLoft.
2. **One [custom rule](https://developers.cloudflare.com/waf/custom-rules/), made now and left switched off.** This is the one that
   helps against many addresses. Action: Managed Challenge.

   ```
   http.host eq "SITE_HOST" and not cf.client.bot
   and ((starts_with(http.request.uri.path, "/p/") and not http.request.uri.path contains "/picture/")
     or http.request.uri.path eq "/auth/login")
   ```

   People see a short check, usually without a puzzle; the robots Cloudflare knows as good, such as search engines, pass.
   Previews of links in some chat apps may stop while it is on, and public pages are made to be passed on. So switch it on only
   during a flood, and off afterwards. Picking out only likely robots needs a paid plan (Super Bot Fight Mode, from Pro).
   It names only addresses that a person opens as a page. Pictures of public pages are left out, because other websites
   show them in embedded pages.
   Try it on staging first, with staging's host name, then once in production before opening. While it is on, all of this must work: open
   a public page and a gallery, show one embedded in another website, open a share link, sign in, sign out of all apps, upload and
   download a file, and one call from a connected app. Then switch it off.
3. **One [rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/)**, against a single address that asks
   too often. The free plan counts each address over 10 seconds:

   ```
   (starts_with(http.request.uri.path, "/p/") and not http.request.uri.path contains "/picture/")
   or starts_with(http.request.uri.path, "/embed/")
   or http.request.uri.path eq "/auth/login"
   ```

   Block after 100 requests in 10 seconds, for 10 seconds. The number is a careful first guess, because a mobile network
   or an office can be one address; lower it after a week of real numbers. Pictures are left out because one page can have many.
   Test: 150 quick requests to `/p/test` from one computer end in 429, and a gallery still opens.
4. **Never challenge what a program asks for.** A challenge is a web page, and
   [only a browser that opens a page can answer it](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/).
   Anything else fails, often without anyone noticing. In DonLoft that is:

   | Address | Who asks |
   |---|---|
   | `/v1/` | DonLoft's own pages in the background, connected apps, uploads, downloads, share links, and media addresses that other websites show |
   | `/p/…/picture/…`, `/embed/` | Pages inside other websites, and link previews |
   | `/auth/session`, `/auth/logout`, `/auth/callback` | DonLoft's own pages, and people on their way back from AccessLobby |
   | `/auth/backchannel-logout` | AccessLobby, when somebody signs out of all apps |
   | `/health`, `/health/…` | Our checks and the server itself |
   | The storage and media host names, if used ([storage](storage.md)) | Uploads, downloads and pictures |

   The webhooks DonLoft sends go out to other servers, so these rules do not touch them; the receiver's rules do.
   For the same reason keep [Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/) off:
   it covers the whole domain and no rule can make an exception.
5. **Notice it early.** Look at Security > Analytics in Cloudflare after the first day and the first week. During a flood:
   switch the custom rule on, and if the flood is on `/v1/links/`, block its networks or countries there for a while.

## If the server is lost

On a new server: deploy as above with the same environment, stop `api`, then in the `backup` container
run `offsite.sh fetch` and `backup.sh restore /backups/<the file it names>`. The
fetch also brings the last record of who may open what, so withdrawn access stays closed; the log says from
when the record is. If the restore stops because there is no usable record, choose as described under
[Database backups](../../deploy/staging/README.md#database-backups). Everyone is signed out. Read the log, then start `api`. People's files are in object storage and are not on the server. CI
tests this order with an empty server.

## Rollback

- App: [Release to production](releases.md#production) with the action `back`, then Deploy. Migrations so far add tables and columns and loosen one rule, so the previous API runs on
  the newer schema. Migration 0023 also ends sharing on files already in Trash, and going back does not bring that sharing back.
- Data: stop `api`, `backup.sh restore /backups/<file>`, read what the log says about access
  (see [Database backups](../../deploy/staging/README.md#database-backups)), start `api`. Files in object storage are
  not touched by a database restore; purged files are gone unless the bucket keeps versions.
