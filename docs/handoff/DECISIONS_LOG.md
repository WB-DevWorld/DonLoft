# Decisions log

The [historical decision register](../01-product.md) records inherited requirements.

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
