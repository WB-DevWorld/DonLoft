# Working on DonLoft

For developers and AI agents. Commands marked ✔ were run on 24 December 2026 on a clean install (Node 22.24, Linux) and passed. The rules for contributing are in [CONTRIBUTING](../../CONTRIBUTING.md).

## What you need

| Tool | Why |
| --- | --- |
| Node 24 (`.nvmrc`) and npm | Both packages. CI and the images use 24 |
| Docker | Only for the storage tests, the backup tests and the whole stack |
| Playwright 1.63.0 | Only for browser journeys. It is not in `package.json`; CI installs it |

There are two packages with their own lockfiles: the web app in the root, and the API in `api/`. The app kit in `kit/` is built by the root.

## Run it

```sh
# The API with an embedded database and test sign-in, on port 8787
cd api && npm ci && DONLOFT_AUTH_MODE=dev npm run dev

# The demo web app, in another terminal
npm ci && npm run local

# The connected web app: same command, told where the API is.
# The API must allow the page's address: DONLOFT_CORS_ORIGINS=http://localhost:3000
NEXT_PUBLIC_API_URL=http://127.0.0.1:8787 npm run local
```

The offline part (service worker) exists only in the built site: `npm run build`, then serve `out/`. The whole stack with Caddy and PostgreSQL is in the [staging README](../../deploy/staging/README.md). All settings are in [configuration](CONFIGURATION.md).

## Checks before a pull request

```sh
npm ci && npm run lint && npm run verify     # ✔ web: format, types, tests, build, offline check
cd api && npm ci && npm run verify           # ✔ API: types, tests, build
```

Result on 24 December at `9a04db0`: web 245 passed, 0 failed, 39 lint warnings and no errors. API 251 passed, 0 failed, 4 skipped because no S3 server was running. `npm audit --omit=dev` found nothing in either.

### Tests

| Kind | Where | Runs | Needs |
| --- | --- | --- | --- |
| Web unit tests | `tests/*.test.ts` | `npm test` | Nothing |
| Built site | `tests/export.mjs` | `npm run verify` | A build |
| API tests | `api/tests` | `npm test` in `api/` | Nothing; `TEST_DATABASE_URL` for a real PostgreSQL |
| Storage tests | `api/tests/s3.test.ts` and others | The same, with `TEST_S3_ENDPOINT` | `scripts/test-s3.sh` (Docker) |
| Backups | `deploy/backup/test.sh`, `test-lost.sh`, `test-offsite.sh` | In the backup image | Docker |
| Browser journeys | `tests/e2e/*.mjs` | One after another; they share a port | An API build, `npm run kit`, and a web build with `NEXT_PUBLIC_API_URL=http://127.0.0.1:8797` |
| Accessibility | `tests/e2e/accessibility.mjs` | Same | Same |
| Production rehearsal | `deploy/production/rehearse.sh` | By hand or CI | Docker |
| Release rehearsal | `deploy/release/rehearse.sh` | By hand or CI | Docker |
| Load | `scripts/load-test.mjs` | By hand | A local database. Never a shared server |

**What we test for.** Any change to who can open something needs a test that the wrong person is refused. An action people rely on needs three failures: refused, no answer, and an answer lost on its way back ([lesson 25](../knowledge/LESSONS_LEARNED.md#25-make-each-action-fail-before-you-believe-its-message)). Write the failing test first. A test that sometimes fails is a fault until shown otherwise.

**What no test covers:** a signed-in person on staging with the real AccessLobby, a real storage or email provider, real phones, Safari itself, screen readers. Say so instead of "tested".

## How the code is written

There is no separate style book. These rules are what the tools check and what the code does:

| Rule | Checked by |
| --- | --- |
| Strict TypeScript in both packages; the API also treats list items as possibly missing | `tsc` |
| Web code is formatted by Prettier: no semicolons, single quotes, 100 columns. **Do not run it over `api/`** | `npm run lint` |
| React hook rules | ESLint |
| One file per subject in `api/src/routes`; shared rules one level up | Review |
| A comment says why, not what. The top of a file says what it is for | Review |
| SQL is written by hand with parameters, never by joining text from a person | Review |
| Errors a person sees come from `api/src/errors.ts`, in plain words, with a code | Review |
| Words on pages follow the [experience standard](../quality/EXPERIENCE-STANDARD.md#words) | Partly `tests/words.test.ts` |

Where to put things is in the [guide for AI agents](../knowledge/AI_AGENT_GUIDE.md#where-things-are). It suits people too.

## What CI does

[`ci.yml`](../../.github/workflows/ci.yml) runs on pull requests, on `main` and each Monday.

| Job | When | Proves |
| --- | --- | --- |
| `verify` | Always | Web checks, the app kit installs, media edge tests, audit |
| `api` | Always | API checks on PostgreSQL 16 and an S3 server that checks signatures |
| `backups` | Always | A backup restores, damaged ones are refused |
| `scanner` | `main`, weekly, or label `full-ci` | The real virus scanner finds the harmless test virus |
| `documents` | `main`, weekly, or label `full-ci` | The real document service, closed in as deployed, draws and reads a few files |
| `e2e` | `main`, weekly, or label `full-ci` | Journeys and accessibility in Chromium |
| `webkit` | Same | Journeys in Safari's engine |
| `release-rehearsal` | Same | Staging's releases with real images: update, failed backup, failed start, going back |
| `staging-kit` | Same | The whole stack starts, opens no host port; the production rehearsal |
| `report` | After a failure outside a pull request | Opens an issue |

**Only `verify` is required by the branch rule** (VERIFIED on 24 December). GitHub would let a pull request with a failing `api` or `backups` job be merged, so look at all of them. **Open the pull request with the label `full-ci`, or add the label later, not a second after opening:** CI then starts twice, and the cancelled first `verify` can block the merge until that one job is run again (reported on 27 December). RECOMMENDED: make those two required as well; the owner can change that.

| Other workflow | Does |
| --- | --- |
| [`release.yml`](../../.github/workflows/release.yml) | After CI passes on `main`: builds the images and moves the branch `deploy-staging` ([releases](../ops/releases.md)) |
| [`staging-smoke.yml`](../../.github/workflows/staging-smoke.yml) | After each merge and about three times a day: is staging up, does it run this code, are backups fresh |
| [`production-smoke.yml`](../../.github/workflows/production-smoke.yml) | Planned hourly, in fact about four times a day. Off until production exists |
| [`kit-release.yml`](../../.github/workflows/kit-release.yml) | By hand: attaches the app kit to a release |

## Releasing

A merge to `main` deploys to staging within minutes. The web app and the API carry version numbers in their `package.json`, but they are not raised for each merge, and there are no release tags for them (VERIFIED). What runs is identified by a fingerprint of the source in `/health`. Production is deployed by hand ([kit](../ops/production.md)). Changes are listed in the [changelog](../../CHANGELOG.md).

## Dependencies

- Versions are exact in both packages, with a few exceptions among test tools. Lockfiles are committed.
- Dependabot opens grouped updates each month. Nothing merges them by itself: they go with the next release, because each merge builds on the shared staging server ([why](../knowledge/LESSONS_LEARNED.md#73-an-automation-does-not-know-a-rule-made-after-it)). Major versions of TypeScript and `@types/node` are held back on purpose.
- Add one only when it saves more than it costs. The browser app has seven.
- `npm audit --omit=dev` runs in CI. It does not look at build tools.

## When something does not work

| What you see | Usual cause | Do |
| --- | --- | --- |
| `DONLOFT_OIDC_CLIENT_ID is required…` at start | `DONLOFT_OIDC_ISSUER` is set alone | Set the others, or use `dev` mode locally |
| "Dev sign-in is off in production" | `NODE_ENV=production` with `dev` | Unset `NODE_ENV` locally. On a server, use `oidc` |
| Every request answers 401 locally | No `X-Dev-Person` header | Sign in with a test name on `/server/`, or send the header |
| The page shows sample files instead of yours | The build has no `NEXT_PUBLIC_API_URL` | Build again with it |
| The page cannot reach the API | The API does not allow the page's address | `DONLOFT_CORS_ORIGINS` |
| `contract.test.ts` fails after a new route | The route is not in `docs/06-api.yaml` | Describe it in the same change |
| `docs.test.ts` fails | A broken link in a document | The message names the file and the link |
| Storage tests are skipped | No S3 server | `scripts/test-s3.sh`, then `TEST_S3_ENDPOINT=http://localhost:7070` |
| Browser journeys fail at once | Two run together, or proxy variables are set | One at a time, with proxy variables unset |
| `AGENTS.md` has changed and you did not touch it | `npm run local`: Next.js adds a block of its own | Do not commit it: `git checkout AGENTS.md` |
| An old version of the page after a build | The service worker | Accept "New version, reload", or use a private window |
| Staging has not changed after a merge | Deploy still building, or failed | The staging check waits six minutes and compares versions. Then see [deploy](../ops/deploy.md) |
| 503 `sign_in_unconfirmed` | AccessLobby did not answer for 90 seconds | [Incidents](../ops/incidents.md#accesslobby-does-not-answer) |

More traps: [known issues](../knowledge/KNOWN_ISSUES_AND_TECHNICAL_DEBT.md#traps).
