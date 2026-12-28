# Production storage in one step

**Status, 28 December 2026: built and tested against a stand-in for Backblaze's API. Not run against Backblaze yet.**

DonLoft needs two private places at Backblaze B2: one for people's files, one for copies of the database.
[`storage-setup.mjs`](../../deploy/production/storage-setup.mjs) makes both, with their rules and one key each.
The owner runs it, because it needs the account's own key. That key is used once and never stored or sent to anyone else.

## Before

- A Backblaze account whose region is **EU Central**. An account stays in the region chosen when it was opened, and the
  script stops if it is another one.
- Payment details in the account. Without them Backblaze sets low daily limits.
- The web address DonLoft will have, [Node](https://nodejs.org) 22 or newer, and a copy of this repository.

## Steps

1. On Backblaze's website, under Application Keys, make a new **master** key. It replaces the earlier master key, so first
   check that nothing else uses that one.
2. In a terminal, in the folder of this repository: `node deploy/production/storage-setup.mjs https://SITE_HOST`.
   Paste the keyID and the applicationKey when it asks. The second one is not shown.
3. Copy the eleven lines it prints into Dokploy, Environment, in place of the empty ones. They are shown once. Close the terminal.
4. After the deploy, check both. Every line must begin with `ok`:

   | Container | Command | What it proves |
   |---|---|---|
   | `api` | `node dist/storage-cli.js check https://SITE_HOST` | Write, read, delete, bring back, and that the key cannot delete for good |
   | `backup` | `offsite.sh ready` | Write and read, that a file written over is kept, and that the key cannot delete for good |

If the script stops half way, it names what it had made. Delete that on Backblaze's website and run it again.

## What it makes

| | Files | Backups |
|---|---|---|
| Kept | Until deleted, then [30 more days](storage.md#files-deleted-by-mistake) | The first of each day 90 days, the other hours 7 days, then 7 more |
| Key may | List, read, write in this bucket only | The same |
| Key may not | Delete for good, or change the bucket | The same |

Someone with the key can still hide files. For files there are then 30 days to bring them back. For backups there are
7 days: each hour copies the ones still on the server again, and the weekly check fails when it finds no copy.

## Backups every hour

- **What is copied:** the database, every hour. People's files need no hourly copy: they go straight to Backblaze when they are uploaded.
- **What can be lost:** if the server is lost, at most about an hour of changes. Who may open what is written down every five minutes.
- **Encrypted:** on the way (HTTPS), and by Backblaze where they are kept (SSE-B2, on for both buckets). Backblaze holds that key.
  A key of our own on top is not built: whoever loses it loses every backup, so it needs the owner's decision.
- **On the server itself** the backups are ordinary files that only its administrators can read.
- **Proved:** each week the newest copy is fetched and restored. `/health/backups` fails when a copy is more than two hours late.
- **Watched from outside (optional):** the Monitoring-Stack's
  [missing backups](https://github.com/WB-DevWorld/Monitoring-Stack#missing-backups) alert can watch the folder
  `donloft-hourly/` with a limit of 4 hours, because the first backup of a day goes to `donloft/`. Don't have it watch
  `donloft/`: the record of access arrives there all day and would hide a missing backup. Its warning about size doesn't
  work here, because the last file of each backup is the small checksum.
- **Its own server:** production runs on a server that it shares with no other project. Nothing here is switched on before that.
- **When the database grows:** each backup reads the whole database. If one takes longer than a few minutes, set
  `BACKUP_INTERVAL_SECONDS` higher in Dokploy, or move to continuous archiving.

Backblaze's documentation, read on 28 December 2026: [rights each call needs](https://www.backblaze.com/docs/cloud-storage-s3-compatible-app-keys),
[rules that end files](https://www.backblaze.com/docs/cloud-storage-lifecycle-rules), [making a bucket](https://www.backblaze.com/apidocs/b2-create-bucket),
[making a key](https://www.backblaze.com/apidocs/b2-create-key).
