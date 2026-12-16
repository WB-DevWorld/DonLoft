# DonLoft 0.2.0 · Frontend review

**14 December 2026 · Private preview · Next.js, React, TypeScript and static PWA**

Start with the [0.2.0 review guide and browser results](docs/11-review-guide.md). Compare the [preserved 0.1.1 preview](https://donloft-review.elated-stone-6921.chatgpt.site) in another tab. Each version has its own browser data. Changes in one do not appear in the other.

## Try the new experience

1. Open `/` signed out. Take the tour, visit the Coast Studio collection and save a sample to Personal or CETECH. Signed-in visitors return to **Home**. **Private** holds the originals.
2. Open **Brand Guidelines.pdf** in Personal. Publish a version, create a temporary review link and restore an earlier revision. Compare the two local previews. The review follows edits while the publication stays pinned.
3. From **Apps**, choose a destination, file and purpose. Review the requested version, simulate the handoff and revoke it under **Shared → With apps → Manage access**.
4. In **Storage**, inspect used space and export a ZIP of owned files and versions with a checksum manifest. **Plan & billing** shows the current free preview terms. Use the account menu to sign out.

Use disposable files. This frontend stores uploads in the browser profile. Sign-out retains local data and clearing site data can erase it. The sample limit is 1 GiB per workspace and 200 MiB per file, subject to device capacity. Identity, invitations, publication and peer handoffs are simulations. No cloud backup, payments or live integrations are enabled. The backend awaits owner review.

## Verification

The 0.2.0 suite passed 41 automated tests. Static checks verified 54 offline assets. See [QA scope and historical evidence](docs/09-review.md) for the distinction between versions.

## Run from source

Use Node 24 and npm. Run `npm ci`, `npm run check`, `npm test`, `npm run build` and `node tests/export.mjs`. Serve the generated output with `python3 -m http.server 4174 --bind 127.0.0.1 --directory out`. Open http://127.0.0.1:4174/. For interactive development run `npm run local`. The static export runs at the origin root. Use separate origins for side-by-side testing to keep the workers independent. No credentials or database are required.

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
| [QA history](docs/09-review.md) | Automated checks by version and archived 0.1.1 results |
| [Registry and journeys](docs/10-ecosystem-and-journeys.md) | Ecosystem evidence and preview boundaries |
| [0.2.0 review guide](docs/11-review-guide.md) | Current browser results and comparison steps |
| [Handoff](docs/handoff/README.md) | Current status and how to continue |
