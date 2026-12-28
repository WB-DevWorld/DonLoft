# File storage

Files live on the server's disk until `DONLOFT_S3_BUCKET` is set, then in that S3-compatible bucket
(Backblaze B2 is the planned provider). New files then go to the bucket. Files saved on disk before
the switch stay readable from disk until [they are moved](#moving-the-files-already-on-disk), so
keep the `objects` volume.

## Two routes for the bytes

| | Through the API | Straight to storage |
| --- | --- | --- |
| On when | Always available | `DONLOFT_S3_PUBLIC_ENDPOINT` is set |
| Upload | `PUT …/parts/{n}` | `POST …/parts/{n}/address`, then `PUT` to the address |
| Download | `GET …/content` | `GET …/content?address=1` answers with an address valid for 2 minutes |
| Who checks each part's SHA-256 | The API | The storage: the signature covers the length and SHA-256 |

The web app uses the direct route when it is offered. If a network blocks the storage address, it
carries on through the API by itself. Served photo sizes and file-request drops always go through
the API.

With a bucket, both routes write parts into the final object and the provider joins them, so
nothing is read back at the end. The API hashed every byte of a one-part file or a file on disk
(`content.digest_basis = 'whole'`). For a larger file in a bucket, every part was checked on
arrival and the whole file's SHA-256 comes from the uploader (`'parts'`). An uploader that sends no
whole-file SHA-256 makes the API read the object once to compute it.

**Withdrawal.** Permission is checked when an address is handed out. Someone who already holds a
download address can use it until it lapses, at most 2 minutes later.

## The storage address

The provider stays hidden from users (docs/05), so browsers use a DonLoft address such as
`files.donloft.com`. It is a small Cloudflare Worker, `deploy/storage-edge`, that passes signed
requests on and removes the provider's name from answers. It holds no keys. Without it, leave
`DONLOFT_S3_PUBLIC_ENDPOINT` empty.

## Turning it on

1. Create a private bucket and a key limited to it. Set `DONLOFT_S3_BUCKET`, `DONLOFT_S3_ENDPOINT`,
   `DONLOFT_S3_REGION`, `DONLOFT_S3_ACCESS_KEY_ID` and `DONLOFT_S3_SECRET_ACCESS_KEY` in Dokploy and
   deploy. In the `api` container run `node dist/storage-cli.js check https://staging.donloft.com`.
   Files now go to the bucket, through the API.
2. Let the site's pages reach the bucket: `node dist/storage-cli.js cors https://staging.donloft.com`.
   The key needs permission to change bucket settings, which Backblaze never gives a key limited to one bucket.
   There `storage-setup.mjs` sets the rule; or add it in the provider's console (methods GET and PUT, all request headers).
3. Fill `STORAGE_ENDPOINT`, `BUCKET` and `routes` in `deploy/storage-edge/wrangler.jsonc` and run
   `npx wrangler deploy` there with a Cloudflare token for donloft.com.
4. Set `DONLOFT_S3_PUBLIC_ENDPOINT` to that address in Dokploy, deploy, and run `check` again. It
   also adds the address to the site's security policy.

To go back to the API route, empty `DONLOFT_S3_PUBLIC_ENDPOINT` and deploy.

## Several storages at once

The settings above are the **main** storage. More are listed in `DONLOFT_EXTRA_STORES`, as JSON on one
line in single quotes, and take only the files a rule sends them:

    DONLOFT_EXTRA_STORES='[{"account":"r2-eu","bucket":"…","endpoint":"https://…","region":"auto","accessKeyId":"…","secretAccessKey":"…"}]'

`account` is the name operators see and is written with every file, so never change or reuse one.
Optional: `prefix`, `forcePathStyle` and `publicEndpoint`. A public address must also be in
`DONLOFT_EXTRA_ADDRESSES` (separated by spaces), which adds it to the site's security policy;
without one, files on that storage go through the API.

**Rules** are on the Operations page, under Where files go. The first that fits decides. They can
look at the workspace, its kind or plan, the kind and size of file, whether it is current, an
earlier version, in Trash or public, and its age. A rule can also ask for a second copy elsewhere.
A rule whose storage is not set up is passed over. Customers never see any of this.

**Moving.** New files follow the rules at once. Files already stored wait until an operator presses
Start moving files, after seeing how many would move. Each copy is read back and compared with its
SHA-256 before it is used. File IDs, links and names in storage stay the same. The old copy stays 97
days, longer than any database backup: 14 nights on the server and 90 days in the
[copy away from it](production.md). **Keep the numbers in that order** if you change either
(`KEEP_OLD_DAYS` in `api/src/copy-storage.ts`): a database restored from a backup made before the
move looks for the file in the old place. Both providers charge for the file until then. An old copy
also stays while either copy is [known to be damaged](#are-the-files-still-what-was-saved). Changing a rule stops moving. Failed files stay where they are and are tried again.

**Second copies** are made while moving is on. When a storage does not answer within 10 seconds, or no
longer has a file, DonLoft reads any other copy. New files are never sent to another provider because
theirs is down: uploads there fail until it is back or an operator changes the rule. Previews have no
second copy, because they can be made again.

**Health.** Every five minutes DonLoft writes, reads and deletes a small object in each storage. The
Operations page and `/metrics` (`donloft_storage_check_*`) show the result.

### Leaving a provider

1. Set another storage as the main one, and list the old one in `DONLOFT_EXTRA_STORES` with
   the same settings and the **same account name** (`DONLOFT_S3_ACCOUNT`, `s3-primary` by default). Deploy.
2. Remove rules that name the old one, then press Start moving files.
3. When nothing is left to move and no old copies are left (97 days), take it out of the list. Leaving sooner is
   possible, but a database backup from before the move can then no longer open those files directly.

If a provider is lost without warning, start at step 1 without listing it. Files with a second copy
open at once and are moved to where they belong; the others cannot be read.

Files on the server's disk from before the first bucket are moved with the command
[below](#moving-the-files-already-on-disk), not by rules.

This was tested with an S3 stand-in. No real provider has been tried yet: run the check in
[Turning it on](#turning-it-on) for each one, and try moving a few test files first.

## Is everything stored accounted for?

Once a day the API compares each storage with its own records and writes the counts to its log
(`storage report`), to `/metrics` and to the Operations page. To see it now, in the `api` container:

    node dist/storage-cli.js report          # add --list for the storage key of each finding

| It says | Meaning |
| --- | --- |
| Without a record | Objects older than two days that no file, photo size or open upload points to. They cost space and nobody can open them. |
| Too new to say | Without a record, but younger than two days. |
| Earlier copies | Copies the provider keeps after a key is written again or deleted. |
| Unfinished writes | Uploads to the provider, or temporary files on disk, that never ended. The provider also charges for these. |
| Missing, another size | A record whose bytes are gone or cut short. That file cannot be opened: find its object in a copy of the storage. The command then ends with an error. |

**Nothing is deleted.** After restoring an older database backup, files added since that backup show
up here as "without a record", and they are the only copy. Deleting leftovers needs a person's
decision and a check that no restore is being undone.

## Are the files still what was saved?

The daily comparison above sees names and sizes, not contents. So once a day the API also reads some
stored files from beginning to end and compares them with the SHA-256 recorded when they were saved
(job `read-stored-files`, `api/src/reread.ts`). Second copies and old copies left by a move count too.
Previews do not: they can be made again.

- New files are read once after a day. After that each copy comes round about every 90 days, and never
  more than once in 30, because providers may charge for downloads. A day's share is 500 files and
  2 GB of new files, and the same of older ones, or a ninetieth of the storage where that is more. A
  run ends after two hours and the next one goes on from there.
- A copy is read twice before anything is said about it. When reading fails, DonLoft first checks that
  the storage itself works.

**People get the good copy.** When the copy they get is damaged, gone or cut short, DonLoft reads the
file's other copies: a second copy, or an old one left by a move. If one matches what was saved, it is
served from then on. Only the record of which copy is read changes. Each time is written down in
`storage_repair`. Without a good copy nothing changes, and it is tried again every week.

**The damaged copy stays**, and nothing is written over it, also not by the storage rules: the file
stays on the other storage and has no second copy until an operator decides. To let it go, use
**Delete the damaged copy** on the Operations page, under Health. DonLoft first reads the good copy
once more from beginning to end, and deletes the damaged one only if that is fine (job
`remove-damaged-copies`). The rules then make a new copy while moving is on.

Findings are on the Operations page, in the log (`stored files are not what was saved`) and in
`/metrics` (`donloft_storage_damaged`). `node dist/storage-cli.js report --list` names each one:

| It says | Meaning and what to do |
| --- | --- |
| `contents` | Same size, other bytes. With `not the copy people get`, the good one has taken over. If it is the only copy, look for an earlier one at the provider or in a copy of the disk. |
| `unreadable` | It is there, but reading it fails while the rest of the storage works. On a disk this can be the first sign that the disk is failing. |
| `missing`, `size` | It is gone, or longer or shorter than what was saved. The daily comparison counts these too. |
| `unproven` | It differs from a SHA-256 that only the uploading device worked out, and DonLoft has never read any copy well. The device may have been wrong. Ask the owner to open the file. |

A finding is looked at again every week and goes away once the copy reads well.

## Files deleted by mistake

With `DONLOFT_S3_KEEP_DELETED=1`, deleting for good only hides the object at the provider, and the bucket's own
rule ends it 30 days later. DonLoft's key then needs no right to delete for good, so neither a mistake
in DonLoft nor somebody who took over the server can destroy files at once. The privacy notice says so.
In `DONLOFT_EXTRA_STORES` the same setting is `"keepDeleted":true`.

- **The bucket must keep versions and end hidden ones after 30 days**, and the key must not have
  `deleteFiles`. [`storage-setup.mjs`](production-storage.md) makes both that way. `storage-cli.js check` fails when
  a deleted object cannot be brought back or when the key can delete for good.
- **To bring files back**, in the `api` container: `node dist/storage-cli.js bring-back`, then `report`. It
  brings back only what DonLoft's records still name; what people deleted themselves stays deleted.
  After an attack, first change the keys, and restore the database if records are gone too.
- The provider charges for those 30 days. They count as earlier copies in the report.

It is not a second copy: if the provider or the account is lost, so are the files. A
[second copy](#several-storages-at-once) with another provider covers that.

## Moving the files already on disk

After step 1, in the `api` container:

    node dist/storage-cli.js copy

It copies every file and photo size on disk to the bucket, including old versions and files in
Trash. It reads each copy back, compares its size and SHA-256 with DonLoft's record, and only then
reads that file from the bucket. People can keep working meanwhile.

- **Run it only after the API is deployed with the bucket settings.** An API without them cannot
  read files that have moved.
- **Repeat it until it prints `Every file is in the bucket.`** (exit code 0). It carries on where it
  stopped, and stops by itself when storage fails three times in a row. Uploads that were open
  during the switch still end up on disk. They are counted, and finish or expire within 24 hours.
- **`FAIL` lines name a file it could not move.** That file is still read from disk. `missing` or
  `damaged in the old storage` means the disk itself no longer holds what was saved. Repeating will
  not help: restore that object from a copy of the volume. Other failures are worth another run.

The disk copies are kept. Deleting a file for good removes both copies. Keep the `objects` volume
until the command prints `Every file is in the bucket.` and every database backup from before that
has been replaced (`BACKUP_KEEP`, 14 nights by default, and 90 days once backups are also kept away
from the server), because restoring an older backup makes
DonLoft read those files from disk again. There is no command that moves files from the bucket
back to disk.
