# DonLoft 0.3.2 · Private frontend review

**16 December 2026 · Next.js, React, TypeScript and static PWA**

Start with [v0.3.2 decisions and walkthrough](docs/15-review-and-costs.md). To review a file, open [Compare](https://donloft-v032.elated-stone-6921.chatgpt.site/#compare), choose Personal, select v2 and click Annotate. For price tools, open [Operations → Storage costs](https://donloft-v032.elated-stone-6921.chatgpt.site/#costs). Choose Administrator to try price revisions. The demo role picker is local. Use only public rates. The optional live lookup sends an anonymous request for the AWS catalog. No files or workload details accompany it.

[0.3.1](https://donloft-v031.elated-stone-6921.chatgpt.site) remains available. Open the [version comparison guide](docs/14-compare.md). Start with **Private → Coastal campaign.pdf → Compare versions**. Select two revisions and choose which to restore, share or publish. The [v0.3 preview](https://donloft-v03.elated-stone-6921.chatgpt.site) remains independent. Compare the preserved [0.1.1 file manager](https://donloft-review.elated-stone-6921.chatgpt.site) and [0.2 workspace](https://donloft-v02.elated-stone-6921.chatgpt.site). Each preview uses its own origin. Changes stay within that browser profile and origin.

## Try the main decisions

1. Browse as a visitor and save a sample to Personal. Return to Home and find the original in Private. Compare the media views and a saved search with the file list.
2. Share a fixed revision of Brand Guidelines.pdf and restore an earlier one. The link should stay pinned. Try following edits or published versions deliberately. Check which version a visitor can see.
3. Publish a local collection. Edit the draft and inspect the previous visitor view. Withdraw the collection and confirm that Private still contains the originals.
4. Simulate using the same image in two Matlao posts. Withdraw just one use. Explore the developer, team and operations simulations separately.
5. Export a workspace and inspect its manifest. Consent to including access details only for a migration test. Such an archive can contain personal information and must be protected.

Use disposable samples. Local uploads can survive sign-out and disappear on clearing site data. Review links and galleries resolve within this browser profile. Image resizing, file downloads and ZIP creation run in your browser. Identity, application calls, permissions, remote processing, delivery and billing are simulations. No remote backup or cross-device access is provided. The NestJS and PostgreSQL backend remains on hold for owner review.

## Run from source

Use Node 24 and npm. Run `npm ci` and `npm run verify` for type checks, tests, the production build and static export verification. Serve the generated output with `python3 -m http.server 4178 --bind 127.0.0.1 --directory out`. Open http://127.0.0.1:4178/. For interactive development run `npm run local`. The static export runs at the origin root. Use separate origins for side-by-side testing to keep the workers independent. No credentials or database are required.

## Project map

| Document | Contents |
| --- | --- |
| [Product](docs/01-product.md) | Intelligence report, evidence limits, decisions, vision, requirements, roadmap |
| [Competition](docs/02-competition.md) | Research on six products and opportunities for DonLoft |
| [Ecosystem](docs/03-ecosystem.md) | Ownership and evidence for possible integrations |
| [Experience](docs/04-experience.md) | 0.2 navigation and design baseline |
| [Technical architecture](docs/05-architecture.md) | Proposed backend boundaries and connected workflows |
| [OpenAPI](docs/06-api.yaml) | Proposed contract for evaluation |
| [Database](docs/07-data.md) | Planned PostgreSQL schema, operations and invariants |
| [Operations](docs/08-operations.md) | Deployment, rollback, testing and production gates |
| [QA history](docs/09-review.md) | Automated checks by version and archived 0.1.1 results |
| [Registry and journeys](docs/10-ecosystem-and-journeys.md) | Ecosystem evidence and preview boundaries |
| [0.2.0 review guide](docs/11-review-guide.md) | Historical comparison steps |
| [0.3.0 review](docs/12-review.md) | Earlier journeys and browser evidence |
| [Matlao pilot](docs/13-matlao-pilot.md) | Proposed acceptance and rollback checks |
| [0.3.2 walkthrough](docs/15-review-and-costs.md) | Review permissions, cost scenarios, forecasts, verification and limitations |
| [Regional providers](docs/16-regional-pricing.md) | Six regional storage price lists and usage policies |
| [European cloud regions](docs/17-cloud-pricing.md) | AWS, Azure and Google Cloud rates and metering |
| [Competitor study](docs/18-competitors.md) | Review tools, pricing and operator practices |
| [Public lookup](docs/19-lookup.md) | AWS and Azure scripts, examples and review process |
| [0.3.1 comparison](docs/14-compare.md) | New controls, walkthrough, QA evidence and limits |
| [Handoff](docs/handoff/README.md) | Current status and how to continue |
