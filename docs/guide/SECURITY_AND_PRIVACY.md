# Security and privacy

**Checked against the code on `main` at [`ea4fb4a`](https://github.com/WB-DevWorld/DonLoft/commit/ea4fb4a), 24 December 2026.** This is our own reading of our own code. No outside security test has been done (VERIFIED: none is recorded). To report a weakness, see [SECURITY](../../SECURITY.md).

## What we protect, and from what

| What | From | Main protection |
| --- | --- | --- |
| File contents | Someone who was never let in | Every read asks the database again. Hidden pages never grant anything |
| File contents | Someone whose access ended | Withdrawal, expiry and Trash count at the next read. Copies already downloaded cannot be recalled |
| The fact that a file exists | Guessing | Missing and forbidden give the same 404. Links have long random tokens |
| Accounts | Stolen browser data | An `HttpOnly`, `Secure`, `__Host-` cookie. Tokens never reach the browser |
| Files | Damage or loss | SHA-256 on every part and file, and a sample read again every day; backups of the **database**. **Files on staging's disk have no backup** |
| Internal services | Addresses that customers type | Webhooks and storage copies go to public HTTPS addresses only, checked again at each connection |
| The service | Too many requests | Limits per person, address and sign-in, held in the database |
| People | Harmful public files | Reports, blocks and suspension ([moderation](../32-moderation.md)) |

## How each part works

| Part | How | Where |
| --- | --- | --- |
| Sign-in | AccessLobby with code flow, PKCE, `state` and `nonce`. Identity is never matched by email | `api/src/oidc.ts`, [runbook](../ops/accesslobby.md) |
| Session | The cookie is stored only as a digest. AccessLobby's receipt and tokens are encrypted (AES-256-GCM) with a key made from the cookie, so the database alone cannot use them | `api/src/receipts.ts` |
| Changes from a browser | `SameSite=Lax` and an `X-CSRF-Token` | `api/src/oidc.ts` |
| Permission | `requireRole` for workspaces; a separate check for each way of sharing | `api/src/auth.ts` |
| Apps | Short-lived tokens from AccessLobby, a closed list of routes, only the app's own storage. An app can keep its shops or customers apart in spaces; its key opens all of them | `api/src/apps.ts`, `api/src/routes/spaces.ts` |
| Identity, money and legal files | Marked by hand. No links or public pages, access for named people that ends within 30 days, and a note of each opening | [Sensitive files](../sensitive-files.md) |
| Departments in a team | A folder that only its members and the managers can open. For others in the team every route answers as if it did not exist | [Departments](../departments.md) |
| Link passwords | Salted scrypt; 10 tries in 10 minutes from one address, 200 an hour for one link | `api/src/linkpass.ts` |
| Answers from clients | Taken only through a live link that asks for one, after its password; tied to the version's SHA-256; 30 an hour from one address, 200 for one link. **A typed name proves nothing about who answered** | `api/src/routes/answers.ts` |
| Several files in one link | Always ends within 30 days, fixes each version, and leaves out sensitive, unchecked and blocked files. One function checks every opening | [Deliveries](../35-deliveries.md) |
| Client pages | Lead only to links that check again, show nothing that ended, and hold nothing from a department. The sender's name and logo are not checked, so a page can be reported and blocked | [Client pages](../client-pages.md) |
| Receipts | How often and when a link was opened, never by whom: no address or browser is stored. Only people who may edit the files see them | [Receipts](../receipts.md) |
| Keys customers lend | Encrypted, kept 7 days at most, deleted when the copy ends | `api/src/sealed.ts`, `api/src/moving-out.ts` |
| Webhooks | Signed; public addresses only | `api/src/webhooks.ts` |
| What pages may load | A content security policy, the same text in both proxies, tested. Inline scripts are allowed, because the static export needs them | `scripts/csp.mjs` |
| Downloads | Sent as attachments with `nosniff` | `api/src/routes/versions.ts` |
| Search engines | API answers carry `noindex`, except public pages whose owner lets search engines in | `api/src/app.ts`, `api/src/routes/pages.ts` |
| Other websites | No page may be framed, except `/embed` pages on the websites the owner allowed | `api/src/pages.ts` |
| Uploaded files | The real type is read from the bytes; disguised programs and archive bombs are refused; a virus scanner can be switched on | [File safety](../33-file-safety.md) |
| Office files | Opened only in a container without a network, keys or rights | [Document previews](../document-previews.md) |
| Search inside files | Only what the person may open, never what is in a marked file | [Text search](../text-search.md) |
| SQL | Parameters only | `api/src` |
| Staff | See states and sizes, not contents or file names. Each action leaves a record | `api/src/routes/moderation.ts` |
| Evidence | Held files cannot be deleted; the database refuses too | [Evidence](../32-evidence.md) |
| Logs | Route patterns, never addresses, tokens, names or emails | [Monitoring](../ops/monitoring.md#what-must-stay-out) |
| Dependencies | Exact versions, lockfiles, audit in CI, monthly updates | `.github/dependabot.yml` |

## Personal data

| Data | Why | Kept |
| --- | --- | --- |
| AccessLobby identity, display name | To know whose files they are | Until the account closes ([how](../closing-an-account.md)) |
| Verified email in a session | To open invitations sent to it | With the session, 8 hours at most by default |
| Files, names, versions | The service | Until deleted for good, or the account closes; Trash 30 days |
| When AccessLobby was last asked about a person, and whether their account there closed | To end their DonLoft account too. Only once DonLoft asks | Until the DonLoft account closes |
| Address of someone who is closing their account | To tell them when it has closed | Until it closes or is kept, and only with email switched on |
| Invitation and notice addresses | To send them | Sent messages 30 days. The address on an invitation goes when its sender, or the person who used it, closes their account |
| Requests for access: verified email, message, answer | So whoever may share knows who asks | Until the asker or the workspace's owner closes their account |
| Answers through a review link: typed name, message, time | So the sender knows what was approved. The name is not checked | Until the file is deleted for good |
| Devices that opened a shared file | To show whether a withdrawal arrived. A random number | Until the owner closes their account |
| Activity | To show what happened | Until the account closes. In a team: no end |
| Audit records, with who opened a file marked as sensitive and when | To explain what was done, and so its owner knows who saw it. IDs, no names | No end |
| Events for apps | To deliver them | 30 days after they are handed out |
| Report details and contact | To decide the report | 180 days after it closes |
| Addresses in rate limits | To limit requests | About a minute, not in backups |
| Database backups | Recovery | 14 nights on the server; up to 90 days in the copy away from it (planned for production) |

AccessLobby holds passwords; DonLoft never sees them. There is no advertising or outside analytics.

## Known gaps

These are open. Their priority is in the [risk register](../knowledge/RISKS.md).

| Gap | State |
| --- | --- |
| DonLoft does not yet ask AccessLobby whose account ended, so their files stay until somebody asks | VERIFIED: built and tested, off until its key is set ([how](../ops/accesslobby.md#ask-who-closed-their-account-or-left)) |
| The draft privacy notice says logs last up to 90 days. The production kit has a weekly job for it, which somebody must switch on in Dokploy ([gate 8](../ops/production.md#gates-before-the-first-deploy)). Staging has no limit in days | VERIFIED in the kit; not yet on a server |
| Files are not scanned for viruses until the scanner is switched on | VERIFIED: built and tested, off on staging ([how](../33-file-safety.md#switching-the-scanner-on)) |
| Encryption of files at rest depends on the disk or bucket | UNKNOWN for staging's disk. The production kit asks for an encrypted bucket |
| No penetration test | RECOMMENDED before opening to the public |
| No named person for security or privacy | UNKNOWN; the owner decides |

## Adding something new

1. Who may use it? Write the test that refuses everyone else.
2. Does it open a file? Add it to every place in [sharing, and taking it back](ARCHITECTURE.md#sharing-and-taking-it-back).
3. Does it connect to an address someone typed? Use the guard in `api/src/webhooks.ts` or `api/src/target.ts`.
4. Does it store something about a person? Say why and for how long: here, and in the privacy notice. Clear it when the [account closes](../closing-an-account.md#for-whoever-changes-the-code).
5. Could it end up in a log?
