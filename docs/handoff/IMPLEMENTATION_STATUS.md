# Implementation status

**16 December 2026 · 0.3.3 · Frontend review**

| Experience | Where to continue | Boundary |
| --- | --- | --- |
| Profitability | `components/Profit.tsx`, `lib/profit.ts`, `tests/profit.test.ts` | One browser model for 30 days, filtered after allocation. Manual cost reconciliation. No financial ledger or cross-device access. |
| Inventory | `lib/providers.ts`, `scripts/measure-storage.mjs`, [operator guide](../27-connectors.md) | 20 provider profiles, 21 plans. Operator runs the listing separately. No connected production accounts. |
| Annotation review | `components/Annotations.tsx`, `components/ReviewArt.tsx`, `lib/annotations.ts` | One browser profile, normalized image and PDF regions. Fixed-link discussions require owner consent. |
| Storage costs | `components/Costs.tsx`, `lib/costs.ts`, `lib/prices.ts`, `lib/publicLookup.mjs` | Local demo roles, optional public AWS and Akamai lookups and AWS or Azure JSON import. No authenticated rate service or billing changes. |
| Comparison | `components/Compare.tsx`, `components/PdfPage.tsx`, `lib/compare.ts`, `lib/lineDiff.ts` | Local previews with fixed review links and explicit version selection |
| Entry and workspace | `app/page.tsx`, `components/FrontDoor.tsx`, `components/Workspace.tsx`, `lib/journeys.ts` | Demo profile, separate Personal and CETECH data, no identity verification |
| Files and media | `lib/model.ts`, `lib/media.ts`, `lib/blobs.ts`, `components/Transfers.tsx` | Browser catalogue and IndexedDB, local transfers only |
| Sharing and usage | `components/Actions.tsx`, `lib/access.ts`, `lib/usage.ts` | Per-use consent and expiry are simulated. No third party receives a file. |
| Collections | `components/Collections.tsx`, `lib/collections.ts` | Editable drafts and pinned local editions. Check reconciliation after revocation. |
| Export and quota | `lib/download.ts`, `lib/export.ts`, `components/StoragePlan.tsx` | Portable archive, optional inert access report and local quota estimates. No automatic migration. |
| Consoles | `components/Console.tsx`, `lib/console.ts` | Policy, event and availability simulations. No credentials, team changes or authenticated provider traffic. |

See the [current checks](../20-profitability.md) for actual test scope. Keep temporary QA pages out of the final build. Test physical phones, keyboard, screen readers, offline expiry, shared devices, concurrent writes and interrupted cleanup before claiming broad support.

[Architecture](../05-architecture.md), [OpenAPI](../06-api.yaml), [PostgreSQL design](../07-data.md) and [operations](../08-operations.md) describe future work. No live service, schema, migrations, cloud data, SSO, remote deletion receipts or real payment processing are supplied. Before connection, settle guest rights, organization succession, retention, device cleanup, quota pricing and withdrawal targets.
