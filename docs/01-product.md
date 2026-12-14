# DonLoft product intelligence and release priorities

**14 December 2026 · Frontend review · Product owner decision pending**

A designer sends a client a photograph, includes it in a product catalogue and later corrects the source. The designer needs to know which copy the client can see, whether the catalogue will change and what happens if they remove the link. This is the problem DonLoft should solve better than a folder full of copies.

**Product promise** — Keep the original, choose who can use it and recover earlier work. Give every file a stable identity so changing its name, folder or storage provider leaves authorized references intact.

## 1. Audiences and evidence

| Audience | Job to be done | Friction to remove | First observable success |
| --- | --- | --- | --- |
| Individual with phone and laptop | Find a file, inspect it and keep it handy on a weak connection | Cryptic filenames, uncertain availability, hard-to-find downloads | Can tell what was saved on this device and retrieve the intended bytes |
| Small business in Ghana or Nigeria | Separate personal and company work, share a supplier document, distribute a product image | Wrong account, duplicate files, accidental disclosure | Can identify the active workspace and withdraw a review link without deleting the original |
| Creator, researcher or editor | Hand off one revision, reuse it, correct a mistake | Unclear version, consent or AI processing scope | Can name the exact input, destination, intended use and previous revision |
| Peer application developer | Store a file without building another storage service | Raw vendor credentials, fragile URLs, conflicting permissions | An app can request a permitted version and survive a change of provider |
| Future external organization | Understand custody, cost and exit | Variable bills, uncertain recovery, lock-in | Export verified files, metadata and a readable manifest to a compatible destination |

The first three audiences guide the interface. The last two need technical and commercial validation. These are product hypotheses derived from the project, not user interviews or current customer counts.

## 2. Historical requirements and decision register

“Directed” means an explicit owner instruction. “Proposed” marks a design choice open to review. “Observed” records a source finding with limited scope. Newer explicit decisions override older examples.

| ID | Status | Decision and consequence | Evidence |
| --- | --- | --- | --- |
| D01 | Directed | Use **Private** for the personal file area. The earlier “My Files” label is retired. | UI Design Request, final user message |
| D02 | Directed | DonLoft and AccessLobby are peers. AccessLobby handles identity and admission. DonLoft owns file decisions. Each business app owns the purpose of its records. | DonLoft Deep Understanding, peer correction · Development Roadmap, B and AccessLobby extraction |
| D03 | Directed | Keep provider identities, credentials and object keys out of customer-facing storage references. Preserve a migration path to S3-compatible stores. | DonLoft 1.0 Production Release, final user message |
| D04 | Directed | Support replaceable providers and concurrent placements. Model this from the start. Qualification of a second live destination can follow initial custody. | DonLoft vs Cloud Storage, final user message · Development Roadmap, F |
| D05 | Directed | Keep detailed prices behind sign-in in billing. Lead with free access and useful outcomes publicly. Keep USD visible when local currency is shown. Separate top-up FX from stable subscription terms. | Backblaze for DonLoft, pricing corrections |
| D06 | Directed | AI computation and credits belong to a separate peer. Ask for a bounded task and disclose its destination. No default indexing of all private files by an AI provider. | Backblaze for DonLoft, AI correction · August architecture brief, §15 |
| D07 | Proposed | Let Private show items the workspace controls. Use Shared and Public as views of access relationships. Show active sharing or publication on the underlying item. Removal of a grant and deletion of a file require different actions. | Backblaze for DonLoft, Shared/Public and CRUD discussions · August brief, §11 |
| D08 | Proposed | Begin provider qualification with Backblaze B2 for originals and OVHcloud as the first fallback. Test R2 separately for delivery-heavy outputs. Require permission for the actual branded service and measure traffic before commitment. | Compare Storage Providers · DonLoft Storage Provider Decision, 2 December |
| D09 | Observed | The registry records DonLoft as designed. It names potential file consumers without establishing actual consumers. A separate Matlao implementation exists. | EEMR 1.2, EEMR-000117, CAP-0006, REL-00209/210 · Matlao handoff, 11 December |
| D10 | Directed | Build a connected Next.js, React and TypeScript frontend for evaluation, then wait for product review before NestJS and PostgreSQL implementation. | Duplicate master briefs, 13 December, §§8–11 |
| D11 | Proposed | Charge stored logical versions once per owning scope. Track replicas, transformations, retrieval and outbound delivery separately. Confirm a free plan only after modeling abuse and real costs. | August brief, §§19, 43–44 · December cost comparison |

**Conflicts resolved for this review**

- The July provider direction establishes a preference and portability requirement. The December comparison adds commercial and performance gates. A modeled tariff or a peer's working bucket cannot satisfy those gates on DonLoft's behalf.
- The older production release description is a target. The December brief requires an explorable frontend before connected implementation. Workspace changes, invitations, links, publication and app handoffs in the review must be described as local demonstrations wherever they lack a connected service.
- A user can remove an item from their device, withdraw a review link, unpublish a rendition or delete the source. These actions have different effects. Do not use one ambiguous removal command for all four.
- A 15 GB private allowance plus a 15 GB public allowance was suggested historically. No quota, price, retention period or service guarantee shown in the review represents an approved plan.

## 3. Product requirements and acceptance criteria

These are testable requirements for the product. Use the release test record for what was actually verified. A working browser interaction establishes only the local behavior.

| ID | Priority | Requirement | Acceptance test |
| --- | --- | --- | --- |
| R01 | Review | Give newcomers a clear entry point and explain where data lives | A first-time visitor can reach sample files without providing real credentials or assuming a cloud account exists |
| R02 | Review | Make the acting workspace obvious | Switch Personal to CETECH during a search. Results, selection, location and actions cannot leak from the previous workspace |
| R03 | Review | Make the file list useful on a phone | Distinguish long, similar names and extensions. Open sort without covering another action. Inspect the complete name without a mouse |
| R04 | Review | Store actual local files and organize them | Add a harmless file, reload, locate it, rename and move it. Download it and compare a SHA-256 digest with the input |
| R05 | Review | Support precise retrieval | Search within the active audience, narrow results and clear filters. Explain empty results and preserve a clear route back |
| R06 | Review | Make batch actions predictable | Select two items, see the count and intended destination, cancel without change, then complete the operation. Reject moving a folder into its descendant |
| R07 | Review | Preview useful formats safely | Open a supported image, text or media file. For an unsupported file show metadata and a download option. Do not run uploaded scripts |
| R08 | Review | Separate controlled sharing from publication | Grant access or create a local review link. Inspect its recipient experience. Revoke it and reopen. The former link must stop resolving and the original must remain |
| R09 | Review | Preserve recoverability | Restore a trashed item. Replace a test file, inspect prior versions and verify which bytes a restore returns. Explain any permanent action before committing |
| R10 | Review | Communicate offline limits | Pin a file. Confirm its availability independently from a star. Reopen offline after preparing the installation, then remove the pin without deleting the working file |
| R11 | Review | Show an intentional peer handoff | Choose a file and a destination, see the scope, cancel without side effects and confirm that the demo made no external call |
| R12 | Review | Explain storage, activity and failures | A user can see the effect of an action and recover after a storage or transfer failure without an unexplained duplicate |
| R13 | Connected pilot | Prove scoped access and durability | Two distinct admitted accounts exercise permitted and denied access, including revocation. Restore a backup into an isolated environment and verify file hashes and permissions |
| R14 | Connected pilot | Withstand real network interruptions | Pause a large multipart upload under a poor connection, reconnect, resume outstanding parts and finalize once. Reconcile byte count, quota, checksum and audit event |
| R15 | Connected pilot | Give customers a verifiable exit | Export authorized folders, versions, checksums, timestamps and permission descriptions. Reconstruct independently and report any unsupported policy before handoff |

## 4. Prioritization and release sequence

| Stage | Ship or evaluate | Decision gate |
| --- | --- | --- |
| Frontend review | Public introduction, workspace context, file organization and retrieval, controlled sharing, publication, version recovery, offline intent, activity and peer previews | Owner can complete representative tasks and explain which actions are local. Resolve confusion over audience, versions and device state before implementation |
| First connected slice after approval | AccessLobby sign-in, one storage scope, permission checks, stable file and revision IDs, checksum-verified upload, authorized download, quota reservation, deletion and recovery | Cross-account negative tests, reproducible backup restore, support runbook and agreed data residency |
| Production pilot | First real peer, expiring grants, malware quarantine, validated logout and revocation, interrupted upload recovery, export, operational monitoring and billing reconciliation | Successful trial on both fixed and mobile networks in Accra and Lagos. Record data volumes, ranges, latency and transfer costs. Approve commercial terms |
| Expansion | Additional provider and migration drill, business role management, external collaboration, offline transfers with conflict handling, app-specific rendition delivery | Measured demand and tested policy justify each expansion |
| Deferred | Full desktop synchronization, real-time editing, customer-owned stores, advanced retention, automated placement, broad external developer access, continuous AI indexing | Each needs separate evidence on user need, operating cost, owner consent and recovery |

### Owner review exercise

Use a sample brochure with two similarly named revisions. Ask someone to locate the right file, show it to a reviewer, publish the approved output, withdraw the review link, restore an earlier draft and explain who can still see what. Repeat on a narrow phone. Observe wrong-workspace mistakes, assistance needed, time to recover, uncertainty around public access and whether the reviewer knows the demo is local. Record actual findings before setting conversion or retention targets.

### Unresolved questions

1. **Review links and publication.** Prefer fixing external releases to a revision. Test whether reviewers also need an explicitly labeled link that follows the current version.
2. **Retention and quota.** Decide how long to keep replaced and trashed bytes, which count toward ordinary allowances, and whether paid plans protect extra revisions. Avoid commitments until the cost model has measured inputs.
3. **First integration.** Choose a willing product team, one file class and one revocation test. Matlao and AIM PIM are candidates. One verified integration should precede expansion to several peers.
4. **Operational approvals.** Confirm allowed regions for originals, derivatives, logs and backups, vendor terms, recovery objectives, incident ownership and support coverage. Regulated financial or identity material stays outside a general pilot.
5. **Shared devices.** Define cache expiry, sign-out cleanup and downloads that persist outside the app. Review whether organization policy may forbid local retention.

## 5. Source coverage and limits

- Reviewed the nine project sources covering the storage research brief, Backblaze discussion, Deep Understanding, UI naming, production release, provider abstraction, alternative rankings, December comparison and development roadmap. The historical UI transcript records the owner's naming correction. Its old image URLs do not establish a current visual specification.
- Reconciled the 13 December master brief with EEMR Current, edition 1.2 Start Here and selected registry entries, the 6 December POII four-peer specification, the ResearchFlow discussion, the MindMesh roadmap, the 2 December storage decision, the 8 December Matlao media decision and the 11 December Matlao handoff. See [integration evidence](03-ecosystem.md) and [product comparisons](02-competition.md).
- The account export investigation and EEMR describe a 29 November archive. Searches by recorded name and date, the available ZIP inventory and a targeted Drive search did not locate the raw account ZIP. The historical conversations above and the export investigation are partial evidence. Coverage of every conversation, deletion or branch cannot be asserted.
- The accessible GitHub search returned no dedicated DonLoft repository. AccessLobby, POII and ContentDomains provided peer evidence. A repository contract establishes a possible integration path. No DonLoft account registration, production storage bill, end-to-end peer receipt or live provider benchmark was established in this review.
