# PostgreSQL data design and API handoff

> **HISTORICAL: a design from before the server was built.** What exists is in [the database as built](guide/DATABASE.md).

**0.3.0 · 16 December 2026 · Design only.** The browser preview runs without PostgreSQL. These table names and the [planned API](06-api-planned.yaml) are proposals for review. They are independent of fixture IDs, current UI state and actual AccessLobby or peer endpoints.

## 1. Mapping from the preview

| Preview concept | Proposed production representation | Boundary to preserve |
|---|---|---|
| Personal or CETECH | `storage_scope` and verified context | A label cannot authorize access |
| Item and parent | `entry` with a typed parent and stable ID | Moving a folder changes metadata only |
| Versions and local source | `file_version`, `content` and `placement` | A browser URL must never become a cloud identifier |
| Shared address and role | Directory lookup followed by an `access_grant` for a principal | Invitations and accepted grants are separate states |
| Link, expiry and published version | `review_link` or `publication` | Neither changes the original object's privacy |
| Collection | A draft, immutable editions and a revocable public handle | Changes to the draft do not alter a published edition |
| Application name | `integration_client`, a dated grant and a file reference | The external record belongs to the peer |
| Star and recent view | `actor_item_state` | Personal preference has no effect on collaborators |
| Available offline | A device policy and local version pin | Never infer a readable local copy from a server boolean |
| Activity | A user-filtered projection of committed events | Keep operator audit records separately |

## 2. Relationships and invariants

Use opaque UUIDs for stable identities. Mint IDs server-side. Prefer UUIDv7 for internal ordering after the chosen database or library passes interoperability checks. Use independent high-entropy secrets for bearer links. Use UTC timestamps, 64-bit byte counts and monotonic revision counters. Store digests as 32-byte values and expose lowercase SHA-256 hex. Never use an ETag as the canonical digest. Object payloads stay in private object stores.

```mermaid
flowchart TD
  S["Storage scope"] --> E["File or folder"]
  E --> V["File version"]
  E --> G["Grant or review lease"]
  V --> C["Verified content"]
  V --> R["Safe rendition"]
  R --> C
  R --> P["Publication"]
  C --> L["Physical placement"]
  L --> A["Provider account"]
  V --> X["Peer reference"]
```

In the tables below, **scoped** means that every row carries `scope_id`. Define a unique pair `(scope_id, id)` on scoped targets. Use composite foreign keys so a valid ID from a different scope cannot accidentally be linked. External authorities are referenced by opaque identifiers, never by foreign keys to a peer database.

| Entity | Required information | Constraint or index |
|---|---|---|
| `principal` | id, kind, status and immutable AccessLobby person ID for a human | Unique person ID. No passwords. Disable without recycling IDs. |
| `identity_link` | principal ID, pinned issuer, subject, linked time | Unique issuer and subject pair. Unique local principal per issuer. Require verified person match, audit and conflict checks before relinking. |
| `storage_scope` | id, kind, immutable owner reference, state, policy generation | Unique active personal scope per person. No organization password or membership authority. |
| `scope_binding` | scoped principal, local storage role, status | Unique scoped principal. Require current external membership for organization actions. |
| `integration_client` | application ID, workload principal, audience, allowed actions, status | Unique registered identity. No master provider credentials. |
| `entry` | scoped id, kind, parent, normalized and display names, state, revision, current version, modified time | Index parent, state, normalized name and id. Separate root and non-root uniqueness. Parent must be an active folder. |
| `file_version` | scoped id, file ID, sequence, content ID, creator, creation time, restored-from version | Unique scoped file and sequence. Immutable payload identity. Enforce current pointer against the same file. |
| `content` | scoped id, byte length, SHA-256, detected media type, verification and scan evidence | Positive verification required for reads. Never infer ownership from a matching hash. |
| `rendition` | scoped id, source version, output content ID, profile, processor version, eligibility | Unique source, profile and processor version within scope. Rebuild safely. |
| `actor_item_state` | scoped principal, entry, starred flag, last opened time | Unique by principal, scope and entry. Index recent activity by actor. |
| `entry_tag` | scoped entry, normalized tag, display name | Unique normalized tag per entry. Filter after authorization. |
| `provider_account` | internal id, adapter, region, secret reference, health, capability snapshot | Operator-only. No credential values in rows. |
| `placement` | scoped id, content ID, account, opaque locator, remote generation, purpose, status, last verification | Unique physical generation within account. At most one preferred verified placement per scoped content. |
| `upload` | scoped id, actor, target entry, expected revision, name and folder for new files, reserved bytes, placement plan, expiry, state | Index expiry of unresolved sessions. Restrict reads to creator and authorized operators. |
| `upload_part` | scoped upload, index, length, SHA-256 and private receipt | Unique upload and positive part index. Receipt cannot escape through the API. |
| `quota` | scope, effective limit, committed and reserved bytes, entitlement revision | One counter row per scope. Nonnegative counters. Decreases to limits may temporarily leave a scope above quota. |
| `usage_entry` | scoped id, action, operation ID, logical and reserved deltas, app ID and time | Unique operation and accounting leg. Reconcile append-only facts to counters. |
| `access_grant` | scoped id, file, version, grantee, actions, purpose, expiry and revocation | Index active grants by principal and item. A restricted service grant also requires the registered client. |
| `review_link` | scoped id, file, mode, optional pinned version or publication, secret digest, expiry, revoked time | Unique digest. Check that the correct single selector or neither is present for this mode. Never list raw bearer URLs. |
| `publication` | scoped id, version, rendition, opaque public handle, generation, optional originating handoff, state, purge status | Unique public handle. Enforce rendition source matches version. |
| `peer_reference` | scoped id, application, opaque external use reference, file, pinned version, purpose, action, grant, expiry | Unique active use by app, external reference, purpose and version in scope. Keep each grant separately revocable. No business record payload. |
| `collection` | scoped id, owner, revision, draft pointer, live edition pointer, opaque handle | At most one active handle per collection. Reissue a fresh handle after withdrawal. |
| `collection_edition` and `collection_member` | scoped collection, sequence, pinned display labels, position, version, rendition | Unique position and file per edition. Check approved rendition belongs to its file and version. |
| `processing_job` | scoped source version, recipe plus processor version, revision, status, result rendition, policy generation | Unique job per scope, source and recipe generation. Index due retries. |
| `withdrawal` and `withdrawal_target` | scoped access or publication, generation, blocked time, target, last attempt, acknowledgement | Unique per scoped target and generation. Mark complete only after all managed targets acknowledge. |
| `disposition` | scoped entry or version, trash root, retention deadline, hold status, reason | Check before purge or migration retirement. Block unresolved holds. |
| `job` | scoped id, task type, dedupe key, lease expiry, attempt count, status, next attempt | Unique scoped job key. Index due and expired leases. |
| `export_snapshot` and `export_member` | scoped job, requester, selection, snapshot sequence, versions, destination, result and digest | Unique version per export. Recheck permission before packaging and download. |
| `command_receipt` | scope, principal, client, operation, idempotency key, request digest, result reference, expiry | Unique command key within authenticated context. Never persist raw review tokens here. |
| `audit_event` | scoped id, actor, action, target, decision, request ID, event time | Restrict readers. Grant application writers append access only. Archive independently. |
| `outbox` and `inbox` | event ID, scope, resource revision, event type, delivery state, consumer | Unique event ID and unique consumer receipt. Index outstanding deliveries. |

Use row security as defense in depth. Set scoped context transaction-locally with a non-owner application role that lacks bypass privileges. Explicitly test owner and elevated maintenance paths. A separate authorized lookup resolves a recipient’s shared file into its owning scope, with only the granted item and revision visible. Do not load an entire foreign workspace as a shortcut. See [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).

## 3. Transactions that must stay correct

### Names and moves

Normalize consistently, keeping the display name. Reject separators, dot segments, control characters and empty names. Exclude trashed siblings from the active-name check. A restore facing a collision returns a conflict and a proposed new name. Hold a per-scope tree mutation lock for the initial implementation. Validate the destination parent and traverse ancestors within that transaction. Reject self-parenting, cycles and cross-scope moves. A folder’s trashed ancestor immediately suppresses descendant access even while background cleanup is still working.

### Quota and retries

Use the following parameterized reservation inside a transaction after authenticating the caller and claiming the command key.

```sql
UPDATE quota
SET reserved_bytes = reserved_bytes + $2
WHERE scope_id = $1
  AND $2 >= 0
  AND $2 <= limit_bytes - committed_bytes - reserved_bytes
RETURNING reserved_bytes;
```

Validate numeric bounds before executing. Zero affected rows mean no reservation. Commit the session and ledger leg in the same transaction. Completion converts the reservation exactly once after verified length equals the declared length. Abort, expiry and rejection release it once. A stale replacement fails without changing the current pointer. Scope downgrades stop new reservations while permitting reads and safe cleanup.

Proposed quota counts stored logical versions, including recoverable trash, until purge. Disclose history and trash occupancy separately. A fresh copy consumes its own allowance. Restoring an earlier version creates a new revision pointing to already retained content in the same file. Charge that version’s bytes once per distinct retained content record within that file, releasing only when its last revision goes away. Internal replicas, previews and backup copies belong to the operator cost ledger. Sharing or publishing the same version does not multiply stored bytes. Prices and free allowances remain open decisions.

**Proposed accounting examples.** Store a retained reference count by scope, file and verified content ID. Serialize updates to this count with the quota row. Only a transition from zero to one adds storage. Only a transition from one to zero releases it. Treat equal content in a copied file independently. Release unused reservations in the same transaction. A restore of already retained content needs no new reservation even at full quota.

| Action in order | Chargeable storage in this example |
| --- | ---: |
| Upload file A, 100 MB | 100 MB |
| Upload a different revision to A, 120 MB | 220 MB |
| Restore the first revision, giving A three revisions | 220 MB |
| Publish and share the restored revision | 220 MB |
| Copy the restored revision into a separate file B | 320 MB |
| Trash B, then purge B after retention permits it | 320 MB until purge, then 220 MB |

The local preview identifies retained content by its existing source reference within a file. Two independent uploads with identical bytes may have different local references. Connected verification must compare digest, length and ownership scope. Never infer authorization from a digest. Archives can repeat bytes for each exported revision, so archive size need not equal quota usage.

### Resolve reviews, collections and handoffs

| Review choice | Request selector in addition to expiry | Behavior on a new private edit |
| --- | --- | --- |
| Only this version | `versionId` and optional `mode=pinned` | The original pin stays fixed |
| Follow edits | `mode=latest`, no ID | Resolve the current eligible revision each time |
| Follow published versions | `mode=approved` and `publicationId` | Use only the current published revision under that handle |

Recheck the file, ancestry, grant and selected version before returning a filename, thumbnail, preview or download. If a pin, current version or publication is missing, prohibited or unready, send no content. Never substitute a draft, stale preview or previous version. Unpublishing atomically ends dependent approved reviews. Republish under a new identity. A review record can report unavailable without disclosing a replacement ID.

Keep private collection edits separate from the public snapshot. Publish only a complete validated set and atomically replace the active pointer. Resolve each member through its pinned title, file, version and approved rendition. Trash or Make private invalidates affected members immediately. Produce a reduced snapshot or withdraw the empty collection. Retain the suppression record so restore cannot revive those members. Withdraw a collection without deleting its source files. Publishing a collection grants no workspace access.

An application grant covers one use of one revision. The registered client resolves a readable target label only if the viewer may inspect that record. The proposed `externalRef` is a stable opaque use ID supplied by the app, separate from that label. A second post or product needs a separate use. For a peer publication pass the active handoff access ID as `handoffId` and require independent publication approval. Reusing that publication for an updated file requires a fresh grant for the revised use. Reject stale updates by revision. Revoke delivery through the old grant before removing it from the publication. Record revocation and its withdrawal receipt together. A cache purge or peer notification can fail independently after future authorization is denied. Never interpret a local preview action as evidence of remote cleanup.

### Durable state transitions

| Operation | Atomic state change | Background work |
|---|---|---|
| Finish upload | Freeze part set, enter verification, persist job | Scan and verify destination, then commit ready version and usage |
| Trash | Mark root, increment access generation, invalidate delivery | Purge caches and enumerate descendants |
| Restore | Validate target and name, clear trash state, keep previous exposure revoked | Refresh authorized search projection |
| Purge | Require trash, retention eligibility, current revision and reauthorization | Check active references and holds again, remove obsolete physical generations, then release charges and keep a tombstone |
| Export | Freeze authorized item and version set, record snapshot | Verify bytes and manifest, recheck authority, remove expired package |
| Revoke | Set revoked time, bump policy generation, append audit and outbox | Record target acknowledgements, retry failures, report partial completion |
| Publish collection | Check scope, revision and all pinned members. Swap the active edition. | Distribute approved renditions and retire obsolete paths |
| Process media | Claim one authorized source and recipe generation | Verify output and recheck current grant generation before promotion. Discard stale results. |

Do not keep a database transaction open across object transfers. An unconfirmed object write enters reconciliation. Retry only after checking the intended locator and digest. A crashed worker can reclaim an expired lease. Repeated outcomes must leave one logical change.

## 4. Contract and SDK notes

[06-api.yaml](06-api.yaml) lists what the server has today and [06-api-planned.yaml](06-api-planned.yaml) what is designed but not built. The notes below are the original design; `createHandoff`, `createReview`, `createPublication`, `startExport` and `readExport` are among the planned operations. Authentication redirects, anonymous publication delivery, secret exchange, administration, target credential registration and actual peer APIs require separate verification.

1. Get `listScopes`, select a verified scope, then call `listItems`. Binding a cursor to scope, filters, actor and policy generation prevents reuse across workspaces.
2. For a new upload call `startUpload` with, for example, `{"name":"manual.pdf","parentId":null,"bytes":84091}`. A replacement uses `fileId` and `expectedRevision` instead of name and parent. Record the returned upload ID, part size and expiry.
3. Call `putPart` for each missing index with `X-Part-SHA256` and exact bytes. Use `readUpload` to reconcile interruptions. Call `sealUpload` with ascending receipts. Poll with bounded backoff until ready or a terminal failure.
4. Fetch `readItem`, capture its quoted revision and use it for `If-Match` writes. Use `readBytes` for a pinned original or `readRendition` for approved output. A viewer should receive only permitted actions.
5. Use `createGrant`, `createHandoff`, `createReview` or `createPublication` deliberately. On lost review-secret delivery, revoke the original and issue a new link. An idempotent replay never mints a second secret. Return a safe conflict referring to the first record if the once-only response cannot be repeated.
6. Use `startExport` with `{"selection":"entireScope","versions":"allRetained","includePermissions":true}` only after owner verification. Poll `readExport`. A partial result must name omissions and cannot certify completion.

Keep a new `Request-ID` per attempt and a stable `Idempotency-Key` per mutation, including parts. Return the previous outcome for identical retries after authorization, conflict on changed payloads and surface stale edits before overwriting. Preserve retryable state on throttling and temporary failures. Treat bulk actions as a collection of individually checked mutations with per-item failures. Additive response changes require tolerant readers. Breaking changes need a new major route, SDK compatibility tests and a migration period.

Use facts such as `donloft.file.ready`, `donloft.file.trashed`, `donloft.access.revoked` and `donloft.publication.withdrawn`. Dispatch after commit, allow duplicate delivery and de-duplicate by event ID. Inspect the latest authorized record when revisions skip. Rebuild via a complete authorized listing after a cursor expires. Feed events must not expose link secrets, cloud locators or unrestricted metadata.

### Changes from the earlier draft

- `createReview` still accepts a pinned version with an expiry. Only explicit opt-in can select a moving review.
- `createHandoff` requires an opaque external reference. `revokeAccess` now returns HTTP 202 with a receipt. Poll `readWithdrawal` for outstanding managed removals.
- `listCollections`, `createCollection`, `readCollection`, `replaceCollectionDraft`, `publishCollection` and `withdrawCollection` are owner operations. A public recipient must never receive this full response.
- `readProcessing` distinguishes accepted uploads, pending jobs and ready outputs. An output is usable only after separate delivery authorization.
- Treat this as a revised pre-release proposal under the reserved example origin. No deployed caller is being migrated. See the [Matlao pilot](13-matlao-pilot.md) for the first proposed integration.
