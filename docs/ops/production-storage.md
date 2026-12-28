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
| Kept | Until deleted, then [30 more days](storage.md#files-deleted-by-mistake) | 90 days, then 7 more |
| Key may | List, read, write in this bucket only | The same |
| Key may not | Delete for good, or change the bucket | The same |

Someone with the key can still hide files. For files there are then 30 days to bring them back. For backups there are
7 days: each night copies the ones still on the server again, and the weekly check fails when it finds no copy.

Backblaze's documentation, read on 28 December 2026: [rights each call needs](https://www.backblaze.com/docs/cloud-storage-s3-compatible-app-keys),
[rules that end files](https://www.backblaze.com/docs/cloud-storage-lifecycle-rules), [making a bucket](https://www.backblaze.com/apidocs/b2-create-bucket),
[making a key](https://www.backblaze.com/apidocs/b2-create-key).
