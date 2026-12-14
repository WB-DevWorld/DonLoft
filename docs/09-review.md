# Review record and limits

**14 December 2026 · Phase 6, frontend evaluation**

The registered project contained no source commit and no saved version. This review build was reconstructed from the two identical December 13 briefs, project material and recovered media sheet. The complete account export could not be located. See [product evidence](01-product.md).

## Results

| Check | Evidence | Scope |
| --- | --- | --- |
| Strict TypeScript and production export | Passed | Next.js static output and generated service worker |
| Automated suite | 17 passed, zero failed | 12 domain tests and 5 transfer tests. The transfer harness emulates browser storage and download controls. |
| Automated byte comparison | 8,408,611 bytes each way, SHA-256 ba70a4d04707fd45ce16e232939fe9dfd7130aa78424db092ea83f2607e2200a | Local transfer through the queue |
| Browser byte comparison | 899,319 bytes each way, SHA-256 e0fa756272a565efcf858435a238aeafa8520e97b0810c880def4fd8efecb331 | Generated local text file, browser drop, reload and a real desktop download. Compared the downloaded file on disk against the original. |
| Local browser interactions | Created and reopened folder after reload, pinned image, checked offline shell readiness, opened review link in a second tab, confirmed revocation, restored PDF revision as v3 | Desktop Chromium with browser-local data |
| Responsive checks | Desktop, 768, 390 and 320 CSS px | Before the final styling pass. The narrowest view split a file extension. Added extension grouping, shorter dates and fitting for PDF covers. The final narrow-screen pass still needs visual confirmation. |
| Contract | OpenAPI 3.1 parsed, 33 operations on 28 paths, 26 component schemas and 18 request-shape checks | Proposed design. No running API. |

Run the unit checks with `npm test`. For an isolated responsive browser test, copy `tests/responsive.html` into the locally served export after building. Open `/responsive.html` on the local origin. Use the drop and checksum buttons in a fresh test profile. The test page is excluded from published output. It creates a temporary test file in the profile. Use a clean profile before repeating to avoid duplicate names.

## Known limits

- The final MP4 system file-picker check was interrupted. No claim of passing this specific path. The browser transfer comparison used the drop path. Verify the picker on target phones and with a real folder. Test installation, cold launch without a network, mobile media codecs and assistive technology on devices.
- This environment uses localStorage for the catalogue, IndexedDB for uploads, session storage for interrupted tickets and a service worker for sample assets and the application shell. Local copies lack backup, independent access control, server scanning, transactional coordination across stores and guaranteed persistence. Navigation out of preview is not sign-out. Shared devices need additional work.
- Review links follow new versions and require the same browser profile. Public previews use a fixed version. No invitations, notifications or external requests for app processing are sent. An offline pin organizes local contents. It cannot guarantee persistence against device eviction.
- Folder input depends on browser support. Upload recovery after reload requires reselection. Same-session pauses retain in-memory slices. ZIP downloads assemble in memory and are capped at 200 MiB. Arbitrary PDFs require downloading. Catalogue JSON excludes bytes and access tokens. Production export is still a design.
- No AccessLobby client, provider, NestJS service, PostgreSQL database, billing, real AI processing or production storage is connected. Confirm the product review before proceeding. See the operations guide for the connected test plan.

## Decisions for the owner

Review the opening page, link-following versus pinned publication, workspace cues and small-screen navigation. Decide which peer should participate in the first live integration. Commercial quotas and provider selection remain open until qualification. The first production proof should upload one authenticated file, authorize retrieval, verify its digest, reject cross-scope access, and restore independently.
