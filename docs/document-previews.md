# Pictures of documents

Since 28 December 2026 DonLoft can draw the first page of Word, Excel, PowerPoint, OpenDocument, RTF and PDF files. Lists show it in place of an icon, an Office file opens on it, and somebody who may only look at an Office file sees that page and never gets the file.

Opening a stranger's document is the riskiest thing DonLoft does with a file: the programs that can do it are large and have had faults. So a **closed service** does it, in a container of its own. It is **off until an operator switches it on**. Without it, PDFs still get their picture, made in the API's own container as before, and Office files show an icon.

Service: `deploy/documents/` and [`deploy/documents.yml`](../deploy/documents.yml). API side: `api/src/documents.ts`, `api/src/makers.ts`. Page: `components/Visual.tsx`, `components/Preview.tsx`. Tests: `api/tests/documents.test.ts`, `scripts/test-documents.sh`, `tests/e2e/documents.mjs`.

## How it is closed in

- **No network at all.** The API reaches it over a socket in a folder that both containers see. A document can neither fetch anything nor send anything out.
- It gets one file at a time, without its name or whose it is. It has no keys and no way to the database or the storage.
- It cannot write to its own system, has no rights and is not root. Its working folder is in memory and emptied after each file.
- LibreOffice starts new for each file, with macros and links to other files switched off, and is stopped after 60 seconds.
- Memory, processor and number of programs are limited. After 200 files, or when it breaks, it starts again.
- DonLoft trusts nothing it answers: the picture must be a PNG and is drawn again as WebP.

What stays open: one service looks at files of different customers one after the other. A file that took over the service itself could see the files that come after it, until the next restart. It still could not send them anywhere, except as the picture of a later file.

## Switching it on

It needs **1.5 GB of memory** that is free at the busiest time (its limit; most files need far less) and room for its image. In CI on 28 December 2026 Docker gave the image's size as 273 MB (this may be the packed size; allow several times that on disk until it is measured on a server). The service used 15 MB at rest and 186 MB at most with a few small files; large files need more. CI prints these figures each time (job `documents`).

1. Add `documents` to `COMPOSE_PROFILES` in the deploy's environment: `COMPOSE_PROFILES=documents`, or `scanner,documents` with the virus scanner. The API reads the same setting.
2. Deploy. Documents that are there already get their picture too, 50 a minute, newest first.
3. Upload a Word file and look at the list.

A release holds this image too ([releases](ops/releases.md)), and a server fetches it only when the service is on. Switching off is the same in reverse; pictures that were made stay.

## When something goes wrong

| What happens | What DonLoft does |
| --- | --- |
| The service is away | The file keeps its icon and gets its picture within minutes after the service is back |
| The file has a password or is damaged | Asked once. It keeps its icon |
| The file breaks the service | Tried three times, then left |

The reason is in `processing_job.reason`.

## What was measured

On 28 December 2026, 391 real files from the test collection of [Apache Tika](https://github.com/apache/tika), many of them odd on purpose: **371 gave a picture (95%)**. 15 of the other 20 need a password; without those it is 371 of 376. Half took under 0.51 seconds, 95% under 0.72, the longest 14.6, four services at once on a computer with four processors. 24 pictures were blank. Most of those we looked at have nothing on their first page; at least one has text that did not show. This was LibreOffice 24.2 outside the container; CI runs a few files through the container itself.
