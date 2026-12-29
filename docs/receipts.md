# Receipts for what was sent

**What exists, 28 December 2026 (VERIFIED by the tests below).** For everything sent through a link there is one page that says when it was sent, opened, downloaded, answered and ended, with the exact files. It can be printed or saved as a PDF.

These are not the sign-in receipts of `api/src/receipts.ts`, which come from AccessLobby.

Server: `api/src/sent-receipts.ts`, migration 0081. Page: `components/Receipt.tsx`. Tests: `api/tests/receipts-sent.test.ts`, `tests/e2e/receipts.mjs`.

| Address | Shows |
| --- | --- |
| `#receipt/sent/{deliveryId}` | A [link with several files](35-deliveries.md). The Send panel leads there |
| `#receipt/link/{fileId}/{linkId}` | One review link. "Receipt" next to the link in Share leads there |
| `#receipt/link/{fileId}` | The file's last 50 review links, ended ones too |

## Rules

- **Never who.** A link has no name behind it. The receipt says how often and when, and the page says that DonLoft does not know who opened it.
- Openings by one browser within an hour count as one, kept in a cookie for that link only. Checks that ask only for headers do not count. Something that runs the page like a browser does count, a mail scanner included.
- **What was not counted is never shown as zero.** Links from before migration 0081 have no count of openings, and the page says "not known".
- Downloads are the counts the links already had: once an hour for each version of a review link, once a day for a link with several files. Viewing counts as a download.
- The files are named with their version and SHA-256. A review link that follows edits has no fixed version, and the receipt says so.
- An answer keeps the files it was about, also when one is taken out of the link later. The names people type are not checked: a receipt is a record of what DonLoft saw, never a signature or a legal proof.
- It stays after the link ends, and goes when the files are deleted for good.
- Only people who may edit the file see it. For several files, only those who may open every one.

## Not there yet

- The client gets no copy.
- No list of links that have ended. The Send panel lists the ones that are still open.
