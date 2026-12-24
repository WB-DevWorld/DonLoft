# DonLoft

**New here? Start with the [knowledge index](PROJECT_KNOWLEDGE_INDEX.md): it leads to everything known about DonLoft.** To change something, read [contributing](CONTRIBUTING.md). To report a security problem, read [SECURITY](SECURITY.md).

**Launch status for all teams: [docs/handoff/STATUS.md](docs/handoff/STATUS.md)** ([live copy](https://github.com/WB-DevWorld/DonLoft/blob/claude/project-thread-95hy5z/docs/handoff/STATUS.md), updated through the day)

**Updated 24 December 2026 · web app 0.3.3 · API 0.4.0**

DonLoft is a file workspace (drive), storage service for other apps and media service, built as one product. This repository holds:

- **The web app** (`app/`, `components/`, `lib/`): Next.js 16 static PWA. Without `NEXT_PUBLIC_API_URL` it is the demo: sample data kept in the browser and simulated consoles. With it, the workspace runs against the API ("connected mode", `lib/remote.ts`).
- **The API** (`api/`): Fastify 5 and PostgreSQL. It covers files, folders, resumable uploads, versions, trash (emptied after 30 days), quota, download sharing, invitation links, review links and public pages, collections, file requests, review comments, activity, photo sizes, and AccessLobby sign-in. It stores objects on local disk or in S3-compatible storage. See [api/README.md](api/README.md).
- **Deployment** (`deploy/`): staging runs as a Dokploy Compose service ([docs/ops/deploy.md](docs/ops/deploy.md)). The production kit is prepared but not deployed ([docs/ops/production.md](docs/ops/production.md)).

**What is real and what is simulated.** On the real server, team workspaces, connected apps, Operations, Costs and Profit work with real data. Files can be given to connected apps, though no real app is connected yet. DonLoft takes no payments. The demo build simulates everything in the browser. Current status is in [docs/handoff/IMPLEMENTATION_STATUS.md](docs/handoff/IMPLEMENTATION_STATUS.md).

## Demo and cost tools (0.3.3)

The demo build includes the cost and profitability tools. Begin with the [decision and walkthrough](docs/20-profitability.md). The 30-day example is synthetic. The [examples folder](docs/examples) holds model inputs and expected exports. The optional AWS and Akamai lookups read public catalogs. The [local inventory utility](docs/27-connectors.md) uses a separately configured rclone profile and outputs only aggregate JSON. Do not give the app credentials.

## Earlier releases

The [independent v0.3.2 build](https://donloft-v032.elated-stone-6921.chatgpt.site) is preserved. See [v0.3.2 decisions and walkthrough](docs/15-review-and-costs.md). To review a file, open [Compare](https://donloft-v032.elated-stone-6921.chatgpt.site/#compare), choose Personal, select v2 and click Annotate. For price tools, open [Operations → Storage costs](https://donloft-v032.elated-stone-6921.chatgpt.site/#costs). Choose Administrator to try price revisions. The demo role picker is local. Use only public rates. The optional live lookup sends an anonymous request for the AWS catalog. No files or workload details accompany it.

[0.3.1](https://donloft-v031.elated-stone-6921.chatgpt.site) remains available. Open the [version comparison guide](docs/14-compare.md). Start with **Private → Coastal campaign.pdf → Compare versions**. Select two revisions and choose which to restore, share or publish. The [v0.3 preview](https://donloft-v03.elated-stone-6921.chatgpt.site) remains independent. Compare the preserved [0.1.1 file manager](https://donloft-review.elated-stone-6921.chatgpt.site) and [0.2 workspace](https://donloft-v02.elated-stone-6921.chatgpt.site). Each preview uses its own origin. Changes stay within that browser profile and origin.

## Try the main decisions

1. Browse as a visitor and save a sample to Personal. Return to Home and find the original in Private. Compare the media views and a saved search with the file list.
2. Share a fixed revision of Brand Guidelines.pdf and restore an earlier one. The link should stay pinned. Try following edits or published versions deliberately. Check which version a visitor can see.
3. Publish a local collection. Edit the draft and inspect the previous visitor view. Withdraw the collection and confirm that Private still contains the originals.
4. Simulate using the same image in two Matlao posts. Withdraw just one use. Explore the developer, team and operations simulations separately.
5. Export a workspace and inspect its manifest. Consent to including access details only for a migration test. Such an archive can contain personal information and must be protected.

Use disposable samples. Local uploads can survive sign-out and disappear on clearing site data. Review links and galleries resolve within this browser profile. Image resizing, file downloads and ZIP creation run in your browser. Identity, application calls, permissions, remote processing, delivery and billing are simulations. In the demo build nothing leaves the browser; the connected build stores files on the DonLoft API.

## Run from source

Use Node 24 and npm. Run `npm ci` and `npm run verify` for type checks, tests, the production build and static export verification. For the API, run `npm ci` and `npm run verify` in `api/` (tests use an embedded PostgreSQL; set `TEST_DATABASE_URL` for a real one). The browser journeys in `tests/e2e/` need a build with `NEXT_PUBLIC_API_URL=http://127.0.0.1:8797` and Playwright. Serve the generated output with `python3 -m http.server 4179 --bind 127.0.0.1 --directory out`. Open http://127.0.0.1:4179/. For interactive development run `npm run local`. The static export runs at the origin root. Use separate origins for side-by-side testing to keep the workers independent. No credentials or database are required.

## Project map

The [knowledge index](PROJECT_KNOWLEDGE_INDEX.md) is the complete list. These come first:

| Document | Contents |
| --- | --- |
| [Overview](docs/guide/OVERVIEW.md) | What DonLoft is, for whom, and what it is not |
| [Architecture](docs/guide/ARCHITECTURE.md), [database](docs/guide/DATABASE.md) | How it is built today |
| [Development](docs/guide/DEVELOPMENT.md), [configuration](docs/guide/CONFIGURATION.md) | Running, testing, changing it; every setting |
| [Security and privacy](docs/guide/SECURITY_AND_PRIVACY.md) | Protections, personal data, gaps |
| [Incidents and recovery](docs/ops/incidents.md) | When something goes wrong |
| [Product](docs/01-product.md) | Intelligence report, evidence limits, decisions, vision, requirements, roadmap |
| [Ecosystem](docs/03-ecosystem.md) | Ownership and evidence for possible integrations |
| [Experience quality](docs/quality/README.md) | What DonLoft promises people, one list of what went wrong for them, and what is proven |
| [OpenAPI](docs/06-api.yaml) | What the server answers today; tests keep it in step |
| [Planned API](docs/06-api-planned.yaml) | Designed operations that are not built |
| [Media](docs/29-media.md) | Photo sizes and media delivery |
| [Operations runbooks](docs/ops/deploy.md) | Staging deploy, [AccessLobby](docs/ops/accesslobby.md), [production kit](docs/ops/production.md) |
| [Handoff](docs/handoff/README.md) | Current status and how to continue |
| [What DonLoft learned](docs/knowledge/README.md) | History, retrospective, lessons, decisions, known issues and advice for other teams and AI agents |

Designs, research and reviews from before the server was built are listed [in the index](PROJECT_KNOWLEDGE_INDEX.md#plans-and-research-from-before-the-server).
