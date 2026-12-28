# File safety

What DonLoft checks before a file can be opened or shared. For developers of connected apps and for
the people who run DonLoft.

## The checks

**While an upload finishes** (`api/src/filetype.ts`), for uploads and for file requests alike:

| Check | What happens |
| --- | --- |
| Real type | The type is read from the first bytes. When they do not match the name, the type from the bytes is recorded, or `application/octet-stream` when they show nothing. The name stays as it is |
| Program under another name | A Windows, Linux or Mac program called `invoice.pdf` is refused: 422 `disguised_program`. Under its own name (`setup.exe`) it is accepted, and scanned |
| Archive bomb | A zip (Office files included) or gzip that says it opens into more than 1 GB **and** more than 200 times its own size, or a zip with more than a million entries, is refused: 422 `archive_bomb` |

**Files sent to a file request** come from people without an account, and the scanner may be off, so more is refused (`requireAccepted` in `api/src/drops.ts`, `inspectSent` in `api/src/filetype.ts`):

| Check | What happens |
| --- | --- |
| Type | Only photos, video, audio, documents and ZIP, by name: the list is `DROP_TYPES`. Programs, scripts, web pages, SVG, Office files with macros (`.docm`) and Office files from before 2007 (`.doc`) are refused: 415 `type_not_accepted` |
| Program under any name | Refused, also when DonLoft does not know the name's type: 422 `disguised_program` |
| Program or macro inside | A ZIP that lists a Windows program or script (`.exe`, `.lnk`, `.vbs` and similar), or an Office file that holds macros: 422 `program_inside` |
| Cannot be looked into | A damaged ZIP, an Office file with a password, or an old one under a newer name: 422 `cannot_check` |

An archive inside another archive is not opened, and JavaScript files inside a ZIP are allowed because websites hold them. Only the scanner covers those.

A refused upload ends as `rejected`, its bytes are removed and its space is given back.

**The virus scanner** (`api/src/safety.ts`, `api/src/scanner.ts`) is [ClamAV](https://docs.clamav.net/).
It is off until it is [switched on](#switching-the-scanner-on). With it on, every new file waits until
it passes. Until then nobody can open, share, publish, export or hand it over, its owner included.

## What a file's `safety` says

It is on every file and version in the API.

| `safety` | Can be opened | Meaning |
| --- | --- | --- |
| `unscanned` | yes | There was no scanner when it arrived |
| `pending` | no: 409 `being_checked`, with `Retry-After` | Waiting for the scanner, usually for seconds |
| `clean` | yes | Nothing was found |
| `skipped` | yes | The scanner could not check all of it. `safetyReason`: `too_large`, `too_complex` or `check_failed` |
| `blocked` | no: 409 `file_blocked` | `safetyReason`: `malware`, `archive_bomb` (it opened past the scanner's limits) or `check_failed` (the scanner broke on it five times) |

- **It belongs to the bytes**, so a copy of a blocked file is blocked too.
- A review link that follows edits keeps showing the newest version that passed.
- A blocked file stays in its workspace, counts against its storage and can be deleted. Nothing
  deletes it by itself. Its public page and links stop working, and people it was shared with no longer see it.
- What was found is never shown to people or apps, only to DonLoft's staff.

An app that uploads and reads back at once should wait for `safety` to stop being `pending`, or for
the [`version.available` or `version.blocked` message](30-webhooks.md). SQL that chooses files to serve must use
`safeSql()` from `api/src/safety.ts`; code that opens one version uses `liveVersion()`, which checks.

## When the scanner is away

New files wait. They are never let through because the scanner is down, and the time it is down
does not count against them. Operations then shows *Virus scanner failed*, how many *File checks* wait
and since when. The same warning comes when its virus list is more than seven days old.

## Switching the scanner on

ClamAV keeps its whole virus list in memory. **Look at the server's free memory and disk first**
(`free -h`, `df -h`): it uses about 1 GB of memory at rest (measured), more while it scans or loads a new list, is stopped at 3 GB, and takes about 1 GB of disk.

1. Add `COMPOSE_PROFILES=scanner` (`scanner,documents` when the [document service](document-previews.md) is on too) to the deploy's environment and deploy. This starts the scanner's
   container ([`deploy/scanner.yml`](../deploy/scanner.yml)) and tells the API to use it. The first start loads the virus list,
   which takes a few minutes; new files wait until then.
2. `node dist/safety-cli.js status`, in the api container, names the scanner, the date of its list and
   how many files are in each state.
3. Files from before are checked in the background, after every new file, and stay usable meanwhile. Each is read
   once from storage, which a provider may charge for.

To switch it off, remove the setting and deploy. Files still waiting are let through as `unscanned`
within a minute; blocked ones stay blocked. A scanner somewhere else is set with `DONLOFT_SCANNER=host:port`. It
has no password, so it must be on a private network.

`DONLOFT_SCAN_MAX_BYTES` (512 MB) is the largest file sent to the scanner. To raise it, raise the
scanner's own limits in `deploy/scanner.yml` as well. ClamAV itself stops at 2 GB.

## For DonLoft's staff

In the api container:

| Command | Does |
| --- | --- |
| `node dist/safety-cli.js status` | The scanner, its list and the state of all files |
| `node dist/safety-cli.js blocked` | The newest 100 blocked files by ID, why, and what was found |
| `node dist/safety-cli.js release <content ID>` | Let a wrongly blocked file through |
| `node dist/safety-cli.js rescan` | Check everything again, for example after a new threat. Files stay usable meanwhile |

## What it does not do

- An archive states its own sizes and can lie, and one inside another is not opened while the upload finishes. The scanner
  covers both, so without it only the simple cases are caught.
- Nothing can look inside an archive or document with a password.
- Files over the size limit are marked `skipped`, not refused.
- ClamAV finds known viruses. It does not make opening an unknown program safe.
- Stored files are not checked again by themselves when the virus list changes. Use `rescan`.
