# DonLoft · Frontend QA by version

## 0.2.0 · 14 December 2026

The [0.2.0 review guide](11-review-guide.md) records current browser results. The automated suite passed **41 tests**. The static export check verified **54 offline assets**, manifest icon dimensions and the cache digest.

| Automated coverage | Tests |
| --- | ---: |
| File model, transfers and folder archives | 21 |
| Recipient access and offline behavior | 8 |
| Entry, workspace journeys and app use | 8 |
| Workspace export | 4 |

Run the [source checks](../README.md) against the new project. Browser-local tests cannot validate a connected identity service, tenant isolation, provider durability or remote revocation. The backend remains pending owner review.

## Archived 0.1.1 results · 14 December 2026

Everything below records the earlier build at `31d3e1030065ed10bc5f1940de67c7feae713aa8`. The historical test counts, browser observations and checksums apply only to 0.1.1. Use that checkout to reproduce them.

The release is an owner-only frontend evaluation. Use disposable test files. A browser profile holds all uploaded bytes and metadata. Clearing site data can erase them. The owner has deferred the connected backend.

The earlier build at `187668801c301dfd9d6e3ffe7960ff2ac714eb97` remains the baseline. Its initial reconstruction used the two matching 13 December briefs, project material and recovered media sheet. The complete account export could not be located. See [product evidence](01-product.md).

### Release checks

| Check | Result |
| --- | --- |
| Dependency installation, strict TypeScript and production export | Passed with Node 24.24.0, npm 11.21.3 and the checked-in lockfile. No runtime dependencies were added for this patch. |
| Automated tests | 29 passed, zero failures and zero skipped. 13 model, 5 transfer, 5 service worker, 3 recipient access and 3 ZIP tests. |
| Static export | 53 cached resources. Checked entry references, nonempty files, manifest icon sizes and the digest of the worker, file list and contents. Both local QA pages excluded. |
| Local browser | Ran the exported app in desktop Chromium. Reviewed the 320, 390, 768 and 1440 CSS pixel frames in list and grid views. These are responsive layouts, with desktop scrollbars, not physical devices. |
| Offline | With the local server stopped, reloaded the Offline page, opened the pinned image at 557 × 463, opened the local 12-second MP4 and downloaded identical bytes. After restarting the server, removed the pin and found the original in Private. |
| Backend | Held for review. The existing API and database documents are proposals. The earlier contract check counted 33 operations, 28 paths, 26 schemas and 18 request-shape checks. No live service was exercised. |

### What changed during QA

- A published link could display a newer thumbnail than its pinned download. The recipient view, public filter, ordering, inline preview and export now resolve the pinned revision. Missing or withdrawn versions do not fall back to the latest draft. Expired review links no longer mark a file as shared unless another grant remains.
- A resize could dismiss a phone menu. It now stays open, keyboard navigation includes Home, End, arrows and Tab, and Escape restores trigger focus without clearing search or selection. An open mobile navigation drawer makes the work area inactive.
- A text replacement failed when the saved file had a charset parameter. The app now compares the underlying media types and still rejects a different type. A blocked storage check gives a warning and retry action. Preference writes report failures.
- ZIP downloads reject path collisions, oversized selections and files from other workspaces. Offline media supports suffix and open-ended ranges. A failed new installation discards its partial cache. Changes to the caching code invalidate the shell, and Windows build paths are normalized.

### Browser evidence by requirement

| Requirement | Observed result |
| --- | --- |
| R01 · Entry | Exit preview opened the introduction with the local-data notice. Explore DonLoft returned to Private without collecting credentials. |
| R02 · Workspace | Searched for a personal file, selected it, then changed to CETECH. The query, selection and location cleared. Only the CETECH examples appeared. Returning to Personal restored its own files. |
| R03 · Layout and keyboard | The long text filename wrapped with its extension intact. Grid and list checks found zero horizontally overflowing file labels or controls at the four frame sizes. Checked the 320 px action menu and both sort directions. End moved focus to the last item and Escape returned to the opener. Ctrl+K opened search. The selected theme and layout survived reload. |
| R04 · Local files | Used the desktop file chooser to import an MP4, reopened it, played the full 12 seconds and downloaded it. Copied it, renamed the copy, moved it and checked both independent entries. A separate folder-input fixture imported three files into two nested subfolders and the root. |
| R05 · Search | A text query plus Images produced a helpful empty state. Clear restored Private. Escape from a file menu preserved the query. |
| R06 · Batch | Selected two MP4s, chose a destination and cancelled. The selection remained. Repeated and confirmed the copy. Both filenames appeared once in the target and Activity recorded a single two-item copy. Automated checks reject descendant destinations. |
| R07 · Preview | Opened an image, text, MP4 and sample PDF. The uploaded PDF offered Download file when inline rendering was unavailable. |
| R08 · Links | Earlier cross-tab review-link revocation passed. For this patch, published the sample PDF as v3 in the local simulation, restored another revision as v4, and confirmed the recipient thumbnail and bytes remained v3. Withdrawing it made the old URL show Link unavailable. |
| R09 · Recovery | Trashed and restored the MP4 copy. Changed a 334-byte text file to a 13-byte second version and restored the first as version three. All three were visible. The embedded phone download event did not resolve in the test driver. A fresh top-level download verified the restored bytes. |
| R10 · Offline | Confirmed the shell was ready. A request for the last eight video bytes returned HTTP 206 with bytes 626594–626601 of 626602. Server-stopped reload and byte comparison passed. |
| R11 · Peer app | Checked the version, purpose and consent control, saw that confirmation was disabled, then cancelled. The demo records only local activity on confirmation. No connected processing was tested. |
| R12 · Storage and failures | The sidebar and Storage both reported 5.8 MB used in the test profile. Activity reflected copies, restores and unpinning. A denied-storage fixture showed the retry screen without erasing data. Cancelled an interrupted test ticket. Automated checks cover missing bytes, oversize inputs, retry, cancellation and rollback. |

### File comparisons

The matching digests below are SHA-256. The browser and automated checks have separate scopes. The automated transfer environment emulates IndexedDB, session storage and the download anchor.

| Path | Bytes | SHA-256 |
| --- | ---: | --- |
| Desktop file chooser, MP4 playback and download, repeated with server stopped | 626,602 | `a80049b406e5299f70d9e7ca51c4e62dc8ec0dff4ef78d0ff2ecf17309d4d684` |
| Owner PDF v4 | 24,369 | `43833823e99b9bda5fbf6cdc80b1dabd7859414ea82c2e1a1ec52dcf5aaa7c2a` |
| Pinned PDF v3 | 24,228 | `28ccf1f388e0f520e064d06c9244e0aaba81d8fe53102dfc44dd7c9414121335` |
| Restored text v3 | 334 | `bc26a3a5d705220780cd3e2b03904462ed283272ed78b0c7d0d850744e0b0a68` |
| Browser drop and download from the original review | 899,319 | `e0fa756272a565efcf858435a238aeafa8520e97b0810c880def4fd8efecb331` |
| Automated transfer queue | 8,408,611 | `ba70a4d04707fd45ce16e232939fe9dfd7130aa78424db092ea83f2607e2200a` |

Both downloaded ZIPs passed archive integrity checks. The Projects sample and the nested DonLoft-Folder fixture contained three files each. Each PDF, CSV and text entry was compared directly with its source. The nested paths were `Design/First.pdf`, `Budget/December.csv` and `Readme.txt` beneath DonLoft-Folder.

### Reproducing the checks

1. Follow the build guide in the 0.1.1 checkout. Run `npm run check`, `npm test`, `npm run build` and `node tests/export.mjs`.
2. On a disposable local build run `node tests/prepare-browser.mjs`. Serve the export on localhost. Open the root and wait for Settings to show the offline shell is ready. Reload after a worker update.
3. Open `/responsive.html` on that local origin. Use the width and measurement controls, the folder fixture and the offline check. The folder fixture supplies relative paths to the actual input change handler. To check replacement, open DonLoft-Folder, then Readme.txt → Versions. Use Load text revision in the harness. Restore v1 and download it from the top-level app. Compare against public/media/notes.txt.
4. Deny storage loads a copy of the built HTML whose storage getter throws in that one frame. Restrict frame is a separate stress case that can block script and style loading too. Use the regular top-level page for normal operation.
5. Stop the local server and reload the main app. Check both cached examples and a local upload. Restart the server. Remove test pages with `node tests/prepare-browser.mjs --clean`, then run `node tests/export.mjs` again before distributing the export.

### Remaining coverage and boundaries

- The browser driver accepted a regular MP4 but declined a native directory selection. Folder-input handling and ZIP output passed with supplied relative paths. The OS folder picker, physical Android and iOS devices, installed cold starts, screen readers and non-Chromium browsers remain unverified.
- The local catalogue uses localStorage, bytes use IndexedDB and transfer tickets use session storage. Interrupted transfers require reselection. Local files can be evicted. Pins, simulated links and workspace boundaries provide no independent access control, backup, or synchronization. Use a dedicated browser profile.
- The demo limits individual transfers and in-memory ZIPs to 200 MiB, and each workspace to 1 GiB subject to available browser storage. The catalogue JSON excludes bytes and tokens. Arbitrary uploaded PDFs use a download fallback.
- No connected identity, provider, external recipient, billing, AI, database or server is enabled. Review the interface, the two link behaviors and workspace cues before authorizing any connected development. R13 onward remains outside this frontend review.
