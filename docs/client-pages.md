# Client pages: one private page for each client

**What exists, 28 December 2026 (VERIFIED by the tests below).** A sender makes one page for a client, under the sender's own name and logo. It lists the [files sent to that client](35-deliveries.md) and the file requests waiting for them. The client needs no account, and keeps one address instead of a link for everything.

Server: `api/src/client-pages.ts`, `api/src/routes/client-pages.ts`, migration 0082 (`client_page`, `client_page_item`). Pages: `components/ClientPages.tsx` on Requests for the sender, `components/ClientPage.tsx` at `#client/{token}` for the client. Tests: `api/tests/client-pages.test.ts`, `tests/e2e/client-page.mjs`.

## Rules

- **A page opens no file.** It only leads to the links of deliveries and requests. Each keeps its own password, limit and end, and checks them again.
- The client sees what is live, and nothing about what ended, not even its name.
- Ending a page leaves the links it led to open. Ending a link takes it off the page by itself.
- A page ends after 30, 90 or 365 days, or when it is withdrawn. It can have a password.
- **Nothing from a department goes on a page.** Every editor of the workspace can read a page's address, so that would let them past the department. If files move into a department later, they leave the page.
- The page ends when its maker leaves the team, like their other links: they know the address, and it would go on showing new things.
- The logo is one version of a PNG, JPEG or WebP picture in the workspace. It passes the same checks as any shared file and leaves the page when the file goes to Trash, is marked as sensitive or is blocked. The clean-up keeps that version while the page is live.
- **DonLoft does not check who the sender is**, and the page says so. It can be reported, and staff can block it ([abuse reports](32-moderation.md)).
- A client's [answers](client-approval.md) show on the page. Openings are not counted for the page itself, only on the [receipt](receipts.md) of each thing sent.
- A backup that is restored does not bring a withdrawn page or a removed thing back (`deploy/backup/backup.sh`).

The limits (500 live pages in a workspace, 100 things on one) are first choices, not measured needs.

## Not there yet

- No email to the client when something new is on the page.
- A new delivery is put on the page by hand: in the Send panel once its link is made, or on Requests.
- Files behind a single review link cannot go on a page.
- The logo shows only here, not on the pages for one link.
