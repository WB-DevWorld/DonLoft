# DonLoft · Frontend review 0.1.1

14 December 2026 | Next.js, React, TypeScript and a static PWA export

Open the root address to enter **Private**. Use `/#welcome` for the introduction. Use disposable examples. Data lives in the current browser profile and can be lost if that data is cleared. AccessLobby, invitations, sharing, publication, peer handoffs and cloud storage are simulated.

## What changed in 0.1.1

Published previews, downloads and thumbnails use the same pinned revision. Expired links stop counting toward Shared. Phone menus stay open on resize and return keyboard focus when dismissed. ZIP export checks paths and workspaces. Offline media handles suffix requests. The [QA report](docs/09-review.md) includes file comparisons, browser checks and outstanding device coverage.

## Five-minute review

1. Open **Brand Guidelines.pdf**, open Versions and select the earlier revision. Restoring it creates a third version. Try zoom and page selection.
2. Make a folder, add a test file and reload. Use the file menu for tags, download, move or copy. Compare the original and downloaded files.
3. Create a review link. Use Open preview in the same browser, then revoke it from the owner tab. Compare this with publishing a fixed version. No link sends content to another user.
4. Use the workspace selector to switch between Personal and CETECH. Back in Personal, choose Use in app and inspect the consent step.
5. On a phone use the top menu, search and file actions. In Settings check dark mode, help and local storage. The preview limits are 200 MiB per upload and 1 GiB per workspace, subject to browser limits. They are sample settings.

## Run from source

Use Node 24 and npm. Run `npm ci`, `npm run check`, `npm test`, `npm run build` and `node tests/export.mjs`. Serve the generated output with `python3 -m http.server 4173 --bind 127.0.0.1 --directory out`. Open http://127.0.0.1:4173/. For interactive development run `npm run local`. The static export is intended for the origin root. No credentials or database are required.

## Project map

| Document | Contents |
| --- | --- |
| [Product](docs/01-product.md) | Intelligence report, evidence limits, decisions, vision, requirements, roadmap |
| [Competition](docs/02-competition.md) | Research on six products and opportunities for DonLoft |
| [Ecosystem](docs/03-ecosystem.md) | Ownership and evidence for possible integrations |
| [Experience](docs/04-experience.md) | Navigation, journeys, responsive design and design tokens |
| [Technical architecture](docs/05-architecture.md) | Proposed backend boundaries and connected workflows |
| [OpenAPI](docs/06-api.yaml) | Proposed contract for evaluation |
| [Database](docs/07-data.md) | Planned PostgreSQL schema, operations and invariants |
| [Operations](docs/08-operations.md) | Deployment, rollback, testing and production gates |
| [QA and limitations](docs/09-review.md) | Results, remaining checks and open decisions |
| [Handoff](docs/handoff/README.md) | Current status and how to continue |

No production release is authorized by this review. Decide on the frontend experience before building the connected service.
