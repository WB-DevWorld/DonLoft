# Files that must be kept

Some files are evidence: a proof of delivery, a signed contract, a file named in a dispute. A **hold**
keeps such a file from being deleted for good. This page is for developers of connected apps and for
DonLoft's operators. People who only use DonLoft never set this up; they see *Must be kept* in a
file's details, and *Delete forever* explains why it is refused.

## What a hold does

| | |
| --- | --- |
| Covers | One file, with every version it has now or gets later |
| Refuses | *Delete forever*, the automatic emptying of Trash, and deleting a folder that has the file anywhere in it (409 `file_held`) |
| Allows | Everything else: opening, renaming, moving, a new version, Trash and restoring |
| Storage | The file still counts against its workspace's storage |
| Several holds | The file is free when all of them have ended |

There are two kinds:

- **`retention`** ends by itself on a date. In `governance` mode (the default) it can be ended or
  shortened, with a reason. In **`compliance`** mode nobody can do that, DonLoft's operators included;
  the date can only move later. Check the date before sending it: up to 30 years is accepted.
- **`legal_hold`** has no date. It lasts until someone ends it, with a reason.

## Who may place one

- **A connected app**, on files in its own storage. It needs *Read and change*. It cannot hold files
  people gave it: those stay theirs. To keep such a file as evidence, the app downloads it and stores
  its own copy.
- **DonLoft's operators**, on any file, by its IDs. The workspace sees that the file is kept, but not
  why. An app cannot end these.

```js
const hold = await files.call('POST', `/items/${saved.fileId}/holds`, {
  kind: 'retention',
  until: '2033-12-31T00:00:00Z',
  reason: 'Proof of delivery, kept for seven years',
  reference: 'TRIP-1042',
})
```

The operations are `placeHold`, `listHolds`, `moveHold` and `releaseHold` in the
[API document](06-api.yaml). Each change sends [`retention.changed`](30-webhooks.md) and is written to
the audit record.

## What stands behind it

The database refuses too, whatever the code above it does (`api/migrations/0033_file_holds.sql`): a
held file cannot be marked as deleted, the stored copy it reads from cannot be retired, and a hold
cannot be deleted or, in compliance mode, shortened. Code that deletes files by itself has to choose
with `heldFile`, `heldVersion` or `heldBelow` from `api/src/holds.ts`.

## What it does not do

- **It is DonLoft's rule, not the storage provider's.** Someone with the keys to the storage or the
  database could still delete the bytes. Object lock at the provider would close that. It needs a
  bucket created for it, so it waits for the production storage.
- **A restored database backup** knows only the holds that existed when it was made.
- **It is not legal advice**, and DonLoft has no certificate for any retention law.
