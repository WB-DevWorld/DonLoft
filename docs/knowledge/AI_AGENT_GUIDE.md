# Guide for AI agents

How to work here without repeating our mistakes. The binding rules are in [AGENTS.md](../../AGENTS.md); this guide explains the practice. 24 December 2026.

## Read first, in this order

1. [AGENTS.md](../../AGENTS.md), then the [knowledge index](../../PROJECT_KNOWLEDGE_INDEX.md) for anything else
2. [Launch status](../handoff/STATUS.md): what runs, what is open. One maintainer owns that file; do not edit it in other work
3. [Implementation status](../handoff/IMPLEMENTATION_STATUS.md): real, simulated, not built
4. [Known issues](KNOWN_ISSUES_AND_TECHNICAL_DEBT.md)
5. The open pull requests. Documents can be behind them

Documents 01 to 28 are mostly designs, research and reviews of the prototype. Read their dates. When a document and the code disagree, the code is right about what **is**: correct the document. When the code and a decision of the owner disagree, the decision is right about what **should be**: write the difference in [requirements against reality](REQUIREMENT_TRACEABILITY.md) and tell the owner.

## Where things are

| You want to change | Look at |
| --- | --- |
| A server route | `api/src/routes/`, and its description in `docs/06-api.yaml` in the same change |
| The database | A new file in `api/migrations/`. Only add. Never edit a merged one |
| Timed work | The list in [`api/src/main.ts`](../../api/src/main.ts); never a plain timer |
| An event for other apps | `emit()` in [`api/src/events.ts`](../../api/src/events.ts), inside the same transaction |
| A new kind of sharing | It must end in Trash, on withdrawal and on expiry: [`api/src/ended.ts`](../../api/src/ended.ts). It also belongs in clean-up, takedown and the backup's closing list ([all places](../guide/ARCHITECTURE.md#sharing-and-taking-it-back)) |
| A new way to send file contents | Count it: [`api/src/meter.ts`](../../api/src/meter.ts) |
| What an action sends | [`lib/intents.ts`](../../lib/intents.ts), then [`lib/remote.ts`](../../lib/remote.ts) |
| The open workspace: loading, saving, uploads | [`lib/useWorkspace.ts`](../../lib/useWorkspace.ts). Change files only through `save` or `patch`, with a named command |
| Links visitors open, search and saved views | [`lib/useLinks.ts`](../../lib/useLinks.ts), [`lib/useFilters.ts`](../../lib/useFilters.ts) |
| Menus and the file list | [`components/PageMenu.tsx`](../../components/PageMenu.tsx), [`components/FileList.tsx`](../../components/FileList.tsx) |
| A new page or dialog | [`components/App.tsx`](../../components/App.tsx), loaded with `late()`, or the size check fails |
| What the browser keeps | [`lib/store.ts`](../../lib/store.ts). Never a real file list in local storage |
| Text on pages | Both builds, demo and connected ([`lib/help.ts`](../../lib/help.ts), [`lib/guides.ts`](../../lib/guides.ts)) |

## Checks

```sh
npm ci && npm run lint && npm run verify          # web: format, types, tests, build
cd api && npm ci && npm run verify                # server, with an embedded database
```

- Use Node 24. Formatting is checked for the web code only. Do not run the formatter over `api/`.
- The storage tests need an S3 server and are skipped without one. Say "skipped", not "passed".
- Browser journeys are in `tests/e2e/`. They need a build with `NEXT_PUBLIC_API_URL=http://127.0.0.1:8797` and share one port, so run them one after another, with proxy variables unset.
- A journey that makes up server answers needs `ownAnswers` from [`tests/e2e/browser.mjs`](../../tests/e2e/browser.mjs) when it opens its page. Without it the service worker answers first in WebKit, and the made-up answer is never seen.
- When a check fails, find out why before you run it again ([lesson 67](LESSONS_LEARNED.md#67-failed-by-chance-had-five-causes-and-two-were-real-faults)).
- Add the label `full-ci` to a pull request that touches sign-in, sharing, storage, offline copies or deployment.

## Working beside others

- Every merge to `main` rebuilds staging on a shared server. Merge finished pieces, and look for a hold in the other teams' status first.
- Reserve migration numbers before you start. Gaps are fine, and so is a lower number that arrives later: files run by name, each once.
- Conflicts in `api/src/app.ts`, `docs/06-api.yaml` and `tests/e2e/accessibility.mjs` usually mean both sides added lines. Keep both, then run the tests.
- A new way to share, publish or refer to one version of a file must be added to `inUse` in `api/src/cleanup.ts`, or clean-up can delete a version somebody still uses.
- Anything that deletes for good without a person must respect the holds in `api/src/holds.ts`.
- If a shared check breaks, find out who is fixing it before you do.
- Other teams' repositories are theirs. Read them; do not write to them unless the owner asks for exactly that.

## Honesty rules that came from real mistakes

| Do not write | Unless |
| --- | --- |
| "Deployed" | The staging check has compared the version |
| "Works with AccessLobby" | A real signed-in person or app did it. A stand-in is "tested against a stand-in" |
| "Backed up" | It was restored |
| "Withdrawn", "saved" or "sent", on a screen | The server has answered ([standard](../quality/EXPERIENCE-STANDARD.md)) |
| "Accessible" | A person used it with a screen reader. A passing scan is "no known failures" |
| "All" | You read past the first page of the list |
| "Nobody needs anything from us" | You searched the other teams' status files |
| "The owner must do X" | You checked that X is not already done, and copied the exact value from the code |

## Stop and ask the owner

Production, money, sign-in rules, deleting people's data, making something public, accounts and keys. Otherwise choose a sensible default that can be changed, and say which one you chose.

## Before you finish

1. Update the documents that your change made untrue, in the same pull request.
2. If you learned something another team could use, add it to [lessons learned](LESSONS_LEARNED.md) with its task, its evidence and what to do.
3. Say what you did not check.
