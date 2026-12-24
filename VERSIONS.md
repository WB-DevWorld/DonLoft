# DonLoft versions

Every reviewed release has a tag name below. The tags still need to be created on GitHub, at the listed commits. Each one is a static Next.js PWA that keeps its data in the browser. None of them includes a running backend.

| Tag | Commit here | Original commit | What it added |
| --- | --- | --- | --- |
| `v0.1.0` | `1876688` | same | Reconstructed baseline that opens in Private |
| `v0.1.1` | `31d3e10` | same | Version selection and recipient fixes |
| `v0.2.0` | `3acdfca` | same (separate root, joined by a merge) | Signed-out entry, Home, app handoff, export |
| `v0.3.0` | `bc0602f` (snapshot) | `f8df7b3` | Media, Collections, Requests, consoles, pinned review links |
| `v0.3.1` | `52d615e` (snapshot) | `af833fc` | Side-by-side version comparison |
| `v0.3.2` | `1c991eb` (snapshot) | `f38a2ef` | Annotations, version comments, price list, cost calculator |
| `v0.3.3` | `fea6ba8` (snapshot) | never committed | Profitability dashboard, 20 providers, inventory utility |

## Where the history comes from

- `v0.1.0`, `v0.1.1` and `v0.2.0` keep their original commits. They were restored from the git bundles in the owner's `DonLoft-Git-Recovery` archive.
- `v0.3.0` to `v0.3.3` are snapshot commits of the saved source folders. Their files match those folders byte for byte. The original ChatGPT Sites commit history for 0.3.x was not exported. The original IDs are listed above.

## Run any version

```sh
git checkout v0.2.0   # or any tag
npm ci
npm run verify        # where the version defines it; older tags use check, test and build
```

Use Node 24. Each preview was hosted on its own origin. Serve every version on a separate local port so their service workers and browser data stay apart.

The backend was built after these versions, from 17 December 2026, in `api/` with Fastify and PostgreSQL (not NestJS, as first designed). The original design is in `docs/05-architecture.md`, `docs/07-data.md` and `docs/08-operations.md`; what the server does today is in `docs/06-api.yaml`. How it came about is in the [project history](docs/knowledge/PROJECT_HISTORY.md).
