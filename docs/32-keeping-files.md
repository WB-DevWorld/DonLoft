# How long files are kept

What DonLoft deletes for good, when, and who decides. The code is in `api/src/cleanup.ts`,
`api/src/routes/cleanup.ts` and `api/src/routes/lifecycle.ts`.

| What | Deleted by itself | Who decides |
| --- | --- | --- |
| A file's current version | Never, unless the file is in Trash or temporary | |
| Earlier versions | Never, unless the workspace has a limit | The workspace's owner |
| Items in Trash | After 30 days, or the days in the workspace's plan | The operator |
| Temporary files | When their time is over | The app that stored them, in its own storage only |

A [hold](32-evidence.md) (`api/src/holds.ts`) always wins: a protected file is not deleted by any of these.

## Earlier versions

There is no limit until an owner sets one on the Storage page. A version goes only when **both** are true:

- it is not among the newest *N* versions of its file, and
- it was replaced more than *D* days ago.

It stays while something still uses it: a person or invitation with access to it, a link, a gallery, a
published page, a file given to an app, a comment, a [client's answer](client-approval.md), an abuse report staff have not closed, an unfinished
[copy to the owner's own storage](32-moving-out.md), or sharing that a restore offers again. While newer
versions are [being checked or blocked](33-file-safety.md), the newest one that can be opened stays too. When a version
goes, the others keep their numbers, and its storage is given back unless another version of that file
has the same contents.

- **The owner sees it first.** The page shows how many versions and bytes a limit would delete today. The
  API takes that number back and answers 409 `preview_changed` if more would go by then.
- **Nothing goes for 7 days** after a limit is set or made stricter. Ending it in that time deletes nothing.
- An owner can also delete all earlier versions of one file at once.
- Activity shows both, and connected apps get `version.removed` ([webhooks](30-webhooks.md)).

**A new way to share or refer to one version must be added to `inUse`**, or this can delete a version that
somebody still uses.

## Trash

`DONLOFT_TRASH_RETENTION_DAYS` is the server's number (30). A plan can have its own
([plans](31-usage-and-plans.md)). Each item remembers the days it was promised when it was trashed. A plan
with fewer days later does not shorten that; a plan with more days lengthens it. The Trash page shows the
time each item has left.

## Temporary files

An app can store a file with `keepHours` in its own storage ([apps](31-apps.md)). After that time it is
deleted for good, without Trash. The time can be cancelled, never set or shortened later, and people's own
workspaces refuse it.

## Backups

Deleted contents can stay in database and storage backups until those are overwritten. This page is about
the live service.
