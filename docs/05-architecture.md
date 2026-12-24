# From the DonLoft preview to a storage service

> **HISTORICAL: a design from before the server was built.** What exists is in [how DonLoft is built](guide/ARCHITECTURE.md). The server uses Fastify, not NestJS.

**Architecture proposal • 14 December 2026 • approval pending**

The review build runs in the browser. It does not authenticate people, move cloud objects, invite recipients, publish files on the internet, contact peers or enforce production permissions. Use disposable examples. Removing browser data can erase this work. No database, production gateway or provider credentials are required to evaluate the interface.

The next milestone requires product approval. Keep the preview on its own origin with its own storage namespace. Do not silently import its example identities, files, invitations, access settings or offline records into a live account. Allow deliberate file-by-file import through the real upload path after sign-in.

## 1. One vertical slice to approve

An operator signs in through AccessLobby and switches to the CETECH workspace. They upload a manual from a phone. Disconnect after two parts, reconnect and finish. A second authorized device opens the same version and verifies the download. The operator grants a colleague a view, replaces the original, explicitly selects the revision the colleague can see, revokes access and exports both revisions. A request made with the earlier grant must then fail. Prove this once with a private document before adding public material.

| Component | Responsibility | First failure to test |
|---|---|---|
| Next.js PWA | Render authorized metadata, stage selected bytes, expose retries and conflicts | A workspace switch interrupts a transfer |
| Same-origin session service | Complete AccessLobby sign-in, retain tokens server-side, bind a session to the chosen actor | A disabled membership still has a browser tab open |
| NestJS modular API | Resolve scope, authorize every operation, reserve quota, manage links, version history, audit and job state | Repeating a completed request |
| DonLoft transfer gateway | Stream bounded parts and ranges to approved private origins, enforce policy, redact upstream details | An upstream timeout follows a successful write |
| PostgreSQL | Own the file catalogue, grants, counters, durable jobs and outbox | A crash after metadata commit |
| Isolated workers | Verify, scan, create safe renditions, move, export, reconcile and purge | A worker disappears with a lease |
| Storage adapters | Implement capabilities for each account and region | A provider lacks a required capability |

Deploy one API codebase, a separate worker entry point and one streaming transfer route. Keep heavy streams away from the application render process. Start with leased PostgreSQL jobs and an outbox. Add Redis for measured queue or rate-limit load only. Broker delivery can follow confirmed consumers. A broker cannot replace committed job state.

## 2. Session and permission boundaries

AccessLobby establishes identity and organization context. Confirm issuer, audience, callback registration, membership freshness, logout, service authentication and claim mapping in its staging contract before implementation. Do not infer organization rights from a display name, email domain or a browser-selected workspace.

Recommended web flow is OpenID Connect authorization code with PKCE S256. Use exact redirects, state and nonce checks. Validate signature, issuer, audience and expiry. Verify the ID token against the registered client. Verify the access token used to call AccessLobby against the AccessLobby API audience and registered client, and bind the subjects. Resolve `GET /v1/me` and map `(issuer, sub, person.id)` to a local principal. Do not conflate the durable person with a token subject. Check `GET /v1/application-entry` for app admission and verify any selected organization membership separately. Store tokens server-side. Issue a secure, HttpOnly, same-site browser session with CSRF protection on writes. The [planned API](06-api-planned.yaml) describes the API **behind** that session service. Its proposed internal credential must target DonLoft. No such credential issuance is assumed to exist today. Do not forward an AccessLobby-only bearer token to a storage endpoint. Never use an ID token as a file credential. Register each workload separately and intersect its scope with the caller’s delegated authority for user-mediated actions.

The [AccessLobby peer kit](https://github.com/WB-DevWorld/AccessLobby/blob/bb76ab1061bab474f2bb9f606ae35eccb5579d0d/docs/peers/README.md) and [integration contract v0.1](https://github.com/WB-DevWorld/AccessLobby/blob/bb76ab1061bab474f2bb9f606ae35eccb5579d0d/docs/integration-contract-v0.1.md) establish the above identity flow. The reviewed contract supports optional session receipts. If negotiated, check status on demand when due at 30 seconds. On an inactive or invalid receipt remove that local session. For a transient check failure, fail closed once 90 seconds have elapsed since the last successful validation, or sooner at expiry. Never assume offline grants can satisfy that check. Distinguish local sign-out from ending the connected browser session. Verify the actual deployed registry and discovery responses before connecting any user.

| Caller | Allowed with an explicit policy | Never implicit |
|---|---|---|
| Owner within an active scope | Manage an eligible resource | Bypass a hold or write in another workspace |
| Named recipient | Preview a safe rendition, download if separately granted | List the containing folder, access past revisions or re-share |
| Editor | Replace content when allowed, with the observed revision | Publish, purge or manage memberships |
| Application | Use the approved version for the approved purpose | Browse the user's drive or inherit every future revision |
| Link visitor | Access one unexpired approved review rendition | Read owner metadata, retrieve originals or gain edit rights |
| Public visitor | Read an intentionally published rendition | Read a new replacement automatically |

Evaluate session, acting scope, item, ancestors, version, action, expiry and grant at each request, including each range. A suspension, trash state or relevant block takes precedence. A hold blocks destructive actions. A clean scan and an eligible version are required before any grant can result in delivery. Use the same authorization predicate before counts, search results, thumbnails, events, exports and autocomplete. Conceal inaccessible IDs. Log decision codes and correlation IDs without tokens or confidential paths. Preview access can limit original downloads, but a recipient can still capture displayed content.

## 3. Upload and read sequence

1. Send the name, intended folder, byte count and optional whole-file SHA-256. For replacement supply the file and its observed revision together. Authorize, reserve quota and persist a session ID and chosen placement in a single database transaction.
2. The gateway accepts indexed parts on a DonLoft origin. A short write uses one part. Persist the acknowledged indices and SHA-256 values. Replaying identical bytes is harmless. A different digest for a committed index fails. Bound sizes and concurrency and use backpressure. Do not put a vendor URL in the response or a credential in the query string. Where a DonLoft storage address exists ([storage](ops/storage.md)), a part may skip the gateway: the API signs one write of exactly the claimed bytes, and the provider stays unnamed.
3. On reconnect read the session, check the selected local file against recorded hashes and send missing parts only. If a session expired, release its reservation, schedule cleanup and request a new session. Keep the prior current version readable during a replacement.
4. Completion seals the ordered set and returns a processing state. An isolated worker verifies exact length, contiguous parts, whole-file digest and file type, then scans under time, memory and expansion limits. Reject a mismatch. Leave unscanned content unavailable during scanner downtime. Never run uploaded scripts as page content.
5. Verify the destination copy. Recheck permission, quota and the expected file revision under lock. Commit the immutable version, active placement, current pointer, usage conversion, audit and outbox once. A stale replacement must surface a conflict. Reconcile abandoned objects separately. Only this commit produces a ready file.
6. Reads resolve a specific authorized version to a verified placement. Stream a safe attachment or a sandboxed rendition, supporting a single byte range. Recheck on subsequent requests. Separate private, public and review delivery routes and cache policies. Avoid leaking object names or infrastructure through redirects, errors, headers or logs.

## 4. People, peers and publication

Named shares resolve an immutable principal. A review link is a distinct, opt-in capability. Generate the random secret server-side, deliver it once and store only a digest. Exchange the secret for a short restricted session, suppress referrers, mask it in telemetry and forbid third-party embeds on the review route. Reissue by rotation if lost. Keep anonymous review disabled until abuse controls, expiry and revocation have passed tests.

Publishing pins a specific sanitized rendition. Strip private metadata by default. Gate every new request on current publication state before serving a cached body. Revocation denies new requests, queues cache purges and records confirmations. Track purge lag. Previously downloaded copies cannot be recalled. Restoring a trashed file must not reactivate old links.

A peer handoff shows the application, exact version, purpose, expiry and returned data before consent. Bind the resulting grant to the registered service principal. Send an opaque reference only. The peer owns its record and validates its business action. DonLoft independently validates file rights on use. A reference alone confers no permission. AI processing is a separate opt-in action. Keep outputs private and record their source revision. See [the integration map](03-ecosystem.md).

## 5. Offline policy for a real deployment

The production service worker may cache a versioned shell and public static assets. Never cache authenticated routes, callback pages, signed responses or private downloads in a general URL cache. Keep pins separately keyed by issuer, principal, acting scope, version and policy generation. Restrict pins to explicitly permitted files and devices. Deny offline use for sensitive or immediately revocable content. Any offline lease requires a documented duration and user acknowledgment of the revocation delay.

Switching identity or workspace must cancel pending requests, clear visible metadata, close previews, revoke object URLs and invalidate stale callbacks before rendering the next scope. Keep any retained pins inaccessible to the new scope. On logout, revoke or membership loss, drop local keys, pins, cached metadata and queued mutations for that context. On reconnect, check identity and policy before replay. Prompt on a revision conflict. Show browser eviction or insufficient space as a missing local copy. Never claim offline deletion on an unreachable device.

## 6. Provider choice and customer exit

The 2 December project comparison proposes B2 EU Central for initial private custody, subject to written commercial clearance, a working branded route and a measured restore and transfer pilot. Test OVHcloud Paris 3-AZ as the alternative and evaluate R2 separately for approved public renditions. This is a candidate order, with no purchase, pricing commitment or benchmark result. The owner’s requirement to conceal providers supersedes prior examples returning raw signed URLs.

Expose internal operations for capability discovery, multipart start, part write, completion, abort, stat, ranged read and exact-version deletion. Optional capabilities include retention, server-side copy and native checksums. Pick eligible accounts by region, policy and required capabilities before comparing costs. Record the decision per upload. Keep multiple accounts active, including two accounts on the same provider. An outage must not silently move data across a residency boundary.

Migration creates another placement, verifies byte length and digest, then swaps the read preference under a revision check. Keep the old copy through a defined rollback window and honor holds. Test reversal before retirement. File IDs, grants and publication IDs stay stable. Replication, migration, version history and independent backup each need their own controls.

For customer exit, offer a scoped archive first. Support compatible target stores through a verified connection later. Verify owner authority and destination ownership. Use a restricted outbound worker and short-lived write-only destination credentials held in a secret store. Verify destination bytes through a separate restricted read capability. A migration must report incompatible retention guarantees before transfer. Do not translate rights automatically into destination ACLs. Include files, versions, paths, tags, authorized grants, publication snapshots, references, timestamps, checksums and an exception report. Keep originals until separate authorized deletion. See [data design](07-data.md) and [release gates](08-operations.md).

## Evidence and standards

- Project sources 05, 06, 08 and 09 establish the white-label requirement, parallel provider support, qualification sequence and identity boundary. Proposed API paths, expiry rules and data structures below remain subject to review.
- [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html) and [OAuth security best current practice](https://www.rfc-editor.org/rfc/rfc9700.html) guide the session boundary.
- [OWASP file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) guides quarantine, type validation and isolation. [HTTP semantics](https://www.rfc-editor.org/rfc/rfc9110.html) defines ranges and conditional requests.
- Check [Backblaze acceptable use](https://www.backblaze.com/company/policy/acceptable-use-policy) and [branded S3 endpoint terms](https://www.backblaze.com/docs/cloud-storage-present-a-branded-s3-endpoint) with the specific SaaS offering before choosing a route.
