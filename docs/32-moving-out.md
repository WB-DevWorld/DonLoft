# Moving a workspace to your own storage

A workspace's owner can copy all of it into a bucket they control, at any S3-compatible service. It is
on the Storage page, under "Copy to your own storage", and in the API as
[`startExport`](06-api.yaml). Nothing in DonLoft changes or is deleted.

Built 24 December 2026. **Tested against a stand-in S3 server (versitygw), not yet against a real provider.**

## What arrives

Each copy gets a new folder, `DonLoft <date> <id>/`, so nothing already in the bucket is written over.

| Path | Holds |
| --- | --- |
| `Files/…` | The current version of each file, in its folders |
| `Versions/v1/Files/…`, `Versions/v2/…` | Earlier versions |
| `Trash/…` | Items in Trash, when chosen |
| `Long paths/<version id>/…` | Files whose full path is too long for an object name (1024 bytes) |
| `README.txt` | What is here, and the result |
| `manifests/files.json`, `folders.json` | Names, folders, dates |
| `manifests/versions.json` | Every version: size, SHA-256, who added it, and whether it arrived |
| `manifests/metadata.json` | Source, credit, licence, description and transcript of versions; the owner's own stars, colours and tags |
| `manifests/permissions.json` | Members, people a file is shared with, open invitations |
| `manifests/publications.json` | Review links, public pages, collections and file requests, without their secret addresses, and clients' answers |
| `manifests/external-references.json` | Files handed to connected apps |
| `manifests/comments.json`, `audit-export.json` | Review comments, and the workspace's history |
| `manifests/checksums.sha256` | `sha256sum -c manifests/checksums.sha256`, run in the folder, checks every file |
| `manifests/report.json` | The result, with every version that did not arrive and why |

Permissions are a description for people. They grant nothing in the new place.

The owner can leave out earlier versions, choose some folders or kinds of files, and add Trash. The copy
holds the workspace as it was when it started.

## How it is checked

1. Before anything starts, DonLoft writes a small file with the keys and reads it back.
2. It compares every version with the SHA-256 recorded when the file was saved, while sending it.
3. It reads every object back whole and compares again. Only then does the version count as copied.

A version that fails is reported and the rest goes on. "Try the failed files again" sends only those.
A file that is still [being checked](33-file-safety.md) counts as failed, and a blocked one is skipped.
Where a file's `digest_basis` is `parts`, the recorded SHA-256 came from the uploader (docs/ops/storage.md).

## The keys

- They are encrypted with a key that is not in the database (`DONLOFT_SECRETS_KEY`), so a database backup does not reveal them.
- They are deleted in the same step that ends, pauses or stops the copy, and after 7 days at the latest.
- No answer, log line or error holds them.
- **Without `DONLOFT_SECRETS_KEY`** each start of the API makes its own key. A copy that is running during a
  deploy then pauses, and its owner is asked for the keys again. Set at least 32 random characters
  (`openssl rand -hex 32`) before customers use this.

## The address

DonLoft connects from inside its own network to an address someone typed. The rule is the one for
[webhooks](30-webhooks.md): public HTTPS on port 443 only, no sign-in details in the address, checked again
against the addresses the name resolves to on every connection, and redirects are never followed. What the
other side answers is never shown, only which kind of problem it was.

## When something goes wrong

| It says | What happens |
| --- | --- |
| The storage does not answer | DonLoft tries again by itself for about a day, then pauses |
| Keys refused, bucket gone | It pauses at once and asks the owner |
| DonLoft's own storage fails | It waits and goes on. The owner is not blamed |
| The server stops or is replaced | Another copy of the API takes over after a minute |
| The person who started it no longer owns the workspace | It stops |

## Not built

- Making a workspace read-only, or closing it, after a copy. Its owner deletes files as usual.
- Bringing such a copy back into DonLoft.
- Storage providers' own locks against deletion are not carried over.
