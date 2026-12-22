# What crosses the DonLoft boundary

**14 December 2026 · Integration map and proposed acceptance tests**

DonLoft answers “which bytes, which revision, whose storage and who may retrieve them?” The app using those bytes answers “what are they for and may this person perform that business action?” Both decisions must succeed. An app admitting a user to a workspace cannot by itself authorize a file read.

The review build uses local examples. A destination shown in the interface demonstrates a choice. It does not create a production grant, contact another app, spend credits or establish a working connection.

## 1. Evidence and confidence

| Source | What it establishes | Evidence still needed |
| --- | --- | --- |
| EEMR edition 1.2, 2 December 2026, EEMR-000117 and CAP-0006 | File custody is designed. Records, Tools, Tracking App and ResearchFlow are prospective consumers. Object access and revocation are open dependencies. | A qualified client, a functioning storage contract and verified delivery |
| EEMR REL-00209 and REL-00210 | Identity and admission to DonLoft are proposed. A reverse business-data flow to AccessLobby is unresolved. | Environment-specific registration, logout, scope changes and denial tests |
| [AccessLobby consumer contract](https://github.com/WB-DevWorld/AccessLobby/blob/bb76ab1061bab474f2bb9f606ae35eccb5579d0d/docs/integration-contract-v0.1.md) and [peer guide](https://github.com/WB-DevWorld/AccessLobby/blob/bb76ab1061bab474f2bb9f606ae35eccb5579d0d/docs/peers/README.md) | Provisional identity, admission, session and membership interfaces are documented in the peer source. | DonLoft's own first-party registration, verified callback, admission policy and conformance |
| [POII ownership ADR](https://github.com/WB-DevWorld/POII/blob/main/docs/adr/0001-ownership.md) and POII Refined Four Peer Specification, 6 December | Each record has one writable authority. ResearchFlow, POII, WorkflowMesh and MindMesh have distinct roles. | A versioned file handoff, disclosure and deletion agreement with each participating app |
| [Matlao media source](https://github.com/WB-DevWorld/ContentDomains/blob/525e3f7cfa2a910bd8606bba94771fb67e21dd47/apps/api/src/media.ts), media decision of 8 December and handoff of 11 December | Matlao already models account-owned media and approved usage. This gives DonLoft a realistic adoption case. | A real DonLoft adapter, reconciled asset mapping and withdrawal test |
| Development Roadmap, production-release discussion and storage research prompt | Workloads to design for include product media, private business files, media masters and portable exports. | Exact commercial terms, measured loads, regional requirements and app readiness |

## 2. Identity and workspace selection

**Documented AccessLobby capability.** [First-party onboarding](https://github.com/WB-DevWorld/AccessLobby/blob/bb76ab1061bab474f2bb9f606ae35eccb5579d0d/docs/consumer-onboarding.md) calls for a reviewed registration and exact return URLs. Use OIDC authorization code with PKCE. Keep the browser session local to DonLoft and validate the identity response in a trusted backend. The server can then use the documented provisional interfaces below.

| AccessLobby API | Meaning for DonLoft | Boundary |
| --- | --- | --- |
| `GET /v1/me` | Obtain the durable opaque `person.id`. Uniquely bind the issuer, subject, person and local principal. | Email and display name cannot establish an identity link |
| `GET /v1/application-entry` | Verify whether the person can enter DonLoft under the registered policy | Entry gives no permission to list a folder |
| `GET /v1/my-organizations` | Where the client is permitted, obtain candidate organization memberships for the signed-in person | Only present eligible contexts. Resolve the local storage scope and recheck permissions on every operation |

For the first integration, test an actual admission denial and a membership removal while a file is open. Distinguish ending this app's session from ecosystem logout. Use the approved receipt and logout mechanisms for the environment. Confirm identity and revocation behavior before enabling unattended downloads. Keep signing keys, recovery secrets, passwords and authentication evidence out of general file storage. A workspace selector in a demo cannot prove tenant isolation.

## 3. Proposed file exchanges

All rows below describe intended integration boundaries. They are not an inventory of active connections or guaranteed API methods.

| Peer | What could move through DonLoft | What stays with the peer | First useful test |
| --- | --- | --- | --- |
| **POII** | Reference to a selected revision, permitted metadata, checksum and an optional authorized evidence snapshot | Source register, chronology, context assembly, rationale, decisions, supersession and records of disclosure | Reopen a source on the right revision after a rename. Revoke access and prevent further retrieval |
| **ResearchFlow** | Study materials, exact source versions, supporting datasets and exported reports | Study ownership, corpus selection, inclusion criteria, methods, findings, citations and limitations | Open an authorized source in the correct study. A new revision must not silently change the cited evidence |
| **MindMesh** | Short-lived access to a chosen input, returned artifact and provenance reference | Model choice, provider credentials, execution, credits, usage and its own memories | Show task, recipient, estimate and permitted input. Cancellation must spend nothing. Verify a retry cannot duplicate a charge |
| **WorkflowMesh** | Job-scoped file references, completion evidence and bounded outputs | Long-running multi-app orchestration, retries and compensation | Replay completion safely and confirm one output reference |
| **SearchMesh** | Permission-filtered metadata and version identifiers if a federated search connection is approved | Cross-app discovery and its replaceable search index | Revocation hides stale names, counts and previews as well as bytes |
| **MeshCore** | Declared storage capabilities and compatibility requirements | Capability registry and governance | A client discovers a supported operation without obtaining file access |
| **AIM PIM** | Product originals, approved image sizes, certificates and manuals | Product, variant, asset role, catalog approval and product relationships | Keep an approved listing image unchanged when a new draft is uploaded |
| **CETECH, Ecosystem Shop, Marketplace, MakerMall** | Authorized media, seller assets, manufacturing attachments and paid-download versions | Listings, vendor access, purchase rights, storefront decisions and order status | A shopper can access a paid edition only while the seller or store authorizes it |
| **Suproma** | Private supplier submissions and procurement documents | Supplier identity, sourcing process and approvals | A supplier cannot browse competing submissions |
| **HubLoft and Alcide** | Receiving evidence, damaged-goods images and proof of delivery | Warehouse event, transport job, proof status and access rules | Interrupted phone upload retries once without duplicating evidence |
| **Matlao** | Source media, narration, private masters and approved renditions | Social posts, creator control, permitted uses, visibility, audience and moderation | Two posts reuse one asset. Removing one post must leave the other authorized use intact |
| **Main Text, Image, Audio, Video and Adohi** | Master files, output versions, previews, captions or rendition manifests | Editing, editorial decisions, transcode recipes, channels and distribution rights | Seek within an authorized video and deny subsequent requests after revocation |
| **Records, Tools, Tracking App** | Version-specific attachments and generated exports | Record access, lifecycle, workflow and evidence requirements | A link to an attachment cannot bypass the parent record's access policy |
| **MoneyMove and GrowthSync** | Approved statements, authorized reporting exports or aggregated usage | Ledger and settlement, organizational oversight and interpretation | No disclosure of financial or personal evidence through general search. Start with synthetic data |
| **ZeroTrust Verify** | Bounded access to approved evidence if a policy permits it | Investigation, verdict and assurance rules | A reviewer sees only the assigned case material. A file scan does not create a trust verdict |

### A continuity workflow across four peers

A procurement officer wants to compare supplier quotes, preserve their basis and ask for a summary. A proposed flow is as follows.

1. **DonLoft** resolves the selected quote revisions in the active business workspace. It explains whether the user is sharing a revocable reference or authorizing a separate copy.
2. **ResearchFlow** admits the person to the correct study and records each accepted source, its role in the investigation and any missing coverage. A file outside the grant cannot be inferred from its title or thumbnail.
3. **MindMesh**, only when requested, receives the permitted material for a named task. The user sees the estimated cost and output destination before paid execution. A timeout requires checking execution status before retrying.
4. **POII** can preserve an attributed decision, its evidence references, conditions for reconsideration and a record of what was disclosed. It can link back to the study, retain a rejected route as history or assemble a later context package within current permissions.
5. **DonLoft** serves the resulting document as a new authorized file or revision. Removing source access blocks later access through the reference. Previously downloaded copies and explicitly retained evidence need their own retention rules.

The user can begin inside POII instead. The four-peer specification calls for continuation in the same ResearchFlow account and workspace. Preserve the study identifier across retries. Do not start a second investigation simply because the user entered from a different screen.

## 4. Minimum exchange and failure handling

This is a design proposal. The [planned DonLoft contract](06-api-planned.yaml) and [architecture](05-architecture.md) define the intended service direction. No new peer endpoint is asserted here.

- **Request.** Identify the calling app, authenticated actor or service, acting scope, explicit operation, file, revision, intended use, requested duration and idempotency key. Verify the caller and destination. A supplied workspace ID is a request, never proof of entitlement.
- **Decision.** Intersect current app permissions, owner grant, permitted action, scope, revision eligibility, security state and relevant policy. Do not disclose metadata for excluded files. Confirm the handoff in the destination context before transmitting bytes.
- **Result.** Return a scoped reference and a receipt with correlation ID, decision time, revision, expiry and outcome. Deliver bytes through the approved DonLoft route. No storage-provider credentials or permanent vendor links cross the boundary.
- **Recovery.** Persist the operation ID. If the peer times out after accepting, query status or resume safely. A missing acknowledgement is an unknown outcome. Make retransmission idempotent and expose pending or failed state.
- **Withdrawal.** Block new reads immediately when policy requires it. Notify participating consumers, invalidate derived access, reconcile missed notifications and record the outcome. Retain only the permitted audit evidence. Explain the limits of recalling separately saved copies.
- **Portability.** Export authorized bytes, revision history, structured metadata, checksums and access descriptions. Keep app business semantics in the app. A destination that cannot reproduce a restriction must report the gap before cutover.

## 5. Recommended pilot order

1. Qualify AccessLobby and DonLoft's own private upload, recovery and denial path before moving peer data.
2. Pilot one approved public derivative from AIM PIM or Matlao. Prefer whichever team can supply an actual owner, a test asset and a removal test. Avoid migrating either application's entire store at once.
3. Prove restricted business documents with Suproma and a separate large-media test with the Main Video App. These test different failure modes.
4. Add one revision-bound ResearchFlow and POII continuity flow before offering broad capture or paid AI automation. Introduce wider developer access only after registration, disclosure, revocation and support terms are approved.
