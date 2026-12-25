# Decisions log

The [historical decision register](../01-product.md) records inherited requirements.

## Departments in a team · 25 December 2026

- The owner's files ask for folders in a team that only some members can open. The rules below are our defaults, not the owner's.
- Managers open every department, so that nothing is lost when its members leave.
- The role in the department replaces the one in the workspace, in both directions. Taking the higher of the two would make "Can view" there mean nothing for most people.
- Only at the top of the workspace, and not inside each other: anyone can then see from one list who opens what.
- Hidden, not locked: a colleague outside is not told that the folder exists.
- See [the guide](../departments.md).

## Identity, money and legal files · 25 December 2026

- The owner's files ask for private identity documents without public sharing, with shorter access, a record of each opening and no offline copies. The numbers are our defaults, not the owner's: 7 days for a new share, 30 at most, 7 for an invitation or an app.
- People mark files by hand. Guessing from names or contents would be wrong too often, and would mean reading them.
- One set of rules for all three kinds, so that nobody has to learn three.
- Marking ends existing links for good. A restore or an unmarked file never reopens one.
- See [the guide](../sensitive-files.md).

## AI features taken from Matlao · 23 December 2026

- Source: Matlao's ContentDomains repository at `3e0553d`, read only. No Matlao code was copied; its rules were rebuilt for files.
- Taken: the "Made with AI" note and recorded source (M-030), and descriptions and owner transcripts (M-105), as **About this version**. It belongs to one version, so a new upload never inherits a claim about older contents. A copy and a restored version keep it. Everyone who can open the version can read it, and the form says so.
- Unlike Matlao, there is no private prompt field. Text the owner would not want shared has no place in something shown to recipients.
- Not taken: article writing, staff rewrites, keyword research, rankings and AI photo making. They belong to a publishing product.
- No AI provider is called. D06 keeps AI computation in a separate peer. Matlao's switches, budget, cost ledger, sealed keys and pause-and-resume are worth reusing only if the owner decides that DonLoft runs AI tasks itself.

## 0.3.3 · 16 December 2026

- Start with the v0.3.2 tree and a separate project and local storage namespace.
- Use one set of revenue and usage allocations for customers, workspaces, apps and provider accounts. Pool provider costs before filters. Keep internal recoveries outside external revenue and unknown charges outside numeric margins.
- Count Cloudflare once, price its two plans separately. Expose aggregate inventory through an operator-run utility. Keep keys outside the browser.
- Stage public rate proposals with a portfolio impact preview. Keep entered supplier costs fixed. Require separate decisions for migrations, customer pricing and production connection.
- Preserve the frontend review boundary. All usage is synthetic until deliberately replaced locally. See [the walkthrough](../20-profitability.md) for QA and implementation limits.

## 0.3.2 · 16 December 2026

- Preserve every earlier deployment. Keep the new browser state isolated.
- Attach comments and visual regions to an immutable revision. Start a new room per consented fixed link. Never expose owner-only comments to visitors or carry threads over to restored bytes.
- Keep list rates, customer prices and invoices independent. Test operator read access separately from administrator price revisions. Treat local role selection as a demo.
- Retrieve public prices only by operator action. Stage the three supported meters for review. Preserve original estimates and rollback by appending a new revision. Flag policy exceptions.
- Defer connected services, AccessLobby enforcement, contract catalogs, real placements and paid pilots pending approval.

## 0.3.1 · 16 December 2026

- Keep the new comparison on a separate origin with separate local keys. Preserve the 0.3.0 release.
- Compare only owned versions in the current workspace. Side by side is the desktop default. Small portrait screens start stacked. Preserve the selected target across a swap.
- Confirm the selected revision before a change. Share pins one revision. Publish updates the publication. Restore appends a fresh revision. The local preview sends no files or requests to peers.

## 0.3.0 · 16 December 2026

- The owner requested a new frontend version. Preserve the older previews. Connected development remains on hold.
- For this review, new links pin a revision by default. Follow edits and Follow published versions require deliberate selection. A withdrawn publication must never resolve to a draft.
- Keep publication snapshots separate from private collection drafts. A file may have multiple independently removable application uses.
- Count retained content once within each file. Copies have their own quota. Active tokens stay out of migration reports. These are proposed product rules, pending commercial and policy review.
- Use Matlao as the first proposed media integration. Keep approval, ownership and access decisions with the appropriate peer. No provider switch or production migration has been approved.

## 0.2.0 · 14 December 2026

- Preserve 0.1.1 at its own address. Give the new preview a separate project, origin and browser storage keys. No automatic migration or syncing occurs.
- Open the public product for signed-out visitors and Home for returning sample users. Keep **Private** as the owner's file area. Allow recipients to open valid local links without workspace controls.
- Separate people, review links, publications and app uses. Require an explicit task and revision for a simulated peer handoff. Keep detailed billing inside the workspace.
- Offer local export with versions and checksums. Defer paid plans, remote access, data transfers to peers and backend work until review.

## Historical decisions · 0.1 and 0.1.1

- 14 December 2026 · Retain the existing private project and reconstruct its first reviewable version. The repository had no commit to recover.
- 14 December 2026 · Open in Private with a separate introduction. Deliver a static Next.js PWA. Keep all working data local and label simulations. Publication pins one version, a temporary review link follows the latest.
- 14 December 2026 · Leave real identity, physical storage, backend and commercial terms pending frontend review. All backend documents describe proposals.
- 14 December 2026 · The owner explicitly requested frontend and QA first. Hold Phase 7 until further review. Preserve the 0.1 data format, private access and simulated integrations.
- 14 December 2026 · Resolve recipient content through one version selection in lib/access.ts. Exclude private notes, grants, tags and other links. Deliver nothing on a missing publication. Allow a changed charset on a revision of the same media type.
