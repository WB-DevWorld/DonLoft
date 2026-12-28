# DonLoft and outside standards

**24 December 2026 · our own comparison, from code and documents.** DonLoft holds **no certificate** and claims **no compliance** with any standard below. No outside person has assessed it. Titles and editions are from general knowledge and the publishers' pages; the paid ISO texts were not read, so those rows compare with their published subjects only.

| Word | Meaning |
| --- | --- |
| In place | Evidence exists and is named |
| Partly | Some evidence, and a gap that matters |
| Not started | Nothing to show |

## Summary

| Standard | Why it matters here | State | Biggest gap | Priority |
| --- | --- | --- | --- | --- |
| [OWASP Top 10:2025](#owasp-top-102025) | A web service that keeps private files | Partly | No outside test; alerts | High |
| [OWASP ASVS 5.0](https://owasp.org/www-project-application-security-verification-standard/) | A checklist deeper than the Top 10 | Not started | No walk through level 2 | High, before the public |
| [Data protection law](#data-protection) (Ghana Act 843, GDPR where it applies) | People's files and identities | Partly | Accounts can be closed since 24 December, not yet tried by a real person; some records have no end date; the legal texts are drafts | High |
| [ISO/IEC 27001](#isoiec-27001) | Customers may ask for it | Not started | No management system, owners or risk process | Later; the owner decides |
| [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) | Everyone must be able to use it | Partly | No person has used it with a screen reader | High |
| [ISO/IEC 25010:2023](#isoiec-250102023) | A shared list of quality areas | Partly | Reliability: files without a backup | As a checklist |
| [ISO/IEC/IEEE 12207](https://www.iso.org/standard/63712.html) | Names the processes around software | Partly | Operation and retirement are thin | Low |
| [Secure development](#secure-development-and-devsecops) (SSDLC, DevSecOps) | Safety built in, not added | Partly | No code or secret scanning in CI | Medium |
| [Tests and CI](#tests-and-delivery) | Every merge reaches staging | In place | Two important checks are not required | Medium |
| [Twelve-Factor App](#twelve-factor-app) | Runs the same anywhere | Mostly in place | Timed work shares the web process, on purpose | Low |
| [Semantic Versioning](https://semver.org/) | Others will depend on the API and kit | Partly | API version is not raised when it changes; no tags | Medium, before the first app |
| [Conventional Commits](https://www.conventionalcommits.org/) | Readable history | Not used, on purpose | None: titles are plain sentences about people | None |
| GitHub practices | Others must find their way | Partly | No licence, description or private reporting | Medium; the owner decides |
| Infrastructure as code | A server can be rebuilt | Partly | DNS, buckets and hosting settings are made by hand | Medium |
| SOLID, DRY, KISS | Cheap change | Partly | One 1,800-line page | Low |

## OWASP Top 10:2025

Names from the [2025 edition](https://owasp.org/Top10/2025/).

| Risk | Evidence | Gap |
| --- | --- | --- |
| A01 Broken access control | Every read is checked; 404 for forbidden; tests with the wrong person in `api/tests/sharing.test.ts`, `api/tests/teams.test.ts`, `api/tests/apps.test.ts`; address guards for webhooks and copies | No outside test |
| A02 Misconfiguration | Wrong settings stop the start; the stack and its headers are tested in CI; test sign-in refused in production | Inline scripts are allowed in the policy |
| A03 Supply chain | Lockfiles, exact versions, `npm audit` in CI, Dependabot | No list of parts (SBOM); actions are pinned to tags, not to commits; build tools are not audited |
| A04 Cryptography | HTTPS, AES-256-GCM for sealed values, salted scrypt, SHA-256 of files | Encryption at rest depends on the disk or bucket |
| A05 Injection | SQL parameters; input checked with schemas; downloads as attachments; a content policy | |
| A06 Insecure design | Rules and misuse tests for each kind of sharing | No written threat model beyond [this table](../guide/SECURITY_AND_PRIVACY.md#what-we-protect-and-from-what) |
| A07 Authentication | Left to AccessLobby; server-side sessions; limits on sign-ins | Depends on AccessLobby |
| A08 Integrity | Digest for each part and file; signed webhooks; restored backups are compared | Images are not signed |
| A09 Logging and alerting | Logs without private data; audit records; checks that open issues | Alerts can be late; nobody is on call |
| A10 Exceptional conditions | Failures are tested: refused, no answer, lost answer (`tests/e2e/withdrawal.mjs`) | Not every action yet |

## Data protection

INFERRED: Ghana's Data Protection Act, 2012 (Act 843) is likely to matter, because the draft notice names it, and the GDPR may, because the servers are in the EU. **A lawyer decides, not this page.**

| Subject | Evidence | Gap |
| --- | --- | --- |
| Tell people what is collected | [Draft notice](../../app/legal/privacy/page.tsx) | A draft with open placeholders; production refuses to build with it |
| Collect little | No analytics; personal fields are [listed](../guide/SECURITY_AND_PRIVACY.md#personal-data) | |
| Get a copy, move away | Export and [moving out](../32-moving-out.md) | Not tried with a real provider |
| Be deleted | [Closing an account](../closing-an-account.md), with 30 days to change one's mind | No real person has done it. DonLoft is not told when an AccessLobby account ends |
| Keep no longer than needed | [Rules for files](../32-keeping-files.md) | The draft's time for security logs is not set anywhere |
| Tell people about a breach | [First steps](../ops/incidents.md#if-peoples-data-was-exposed) | No named person |
| Registration as a controller | | UNKNOWN. For the owner |

## ISO/IEC 27001

It certifies how an organization manages security, not a piece of software. What DonLoft could show today: access control, backups that are restored, change control by pull request, logs, and this knowledge base. What is missing: a defined scope, named owners, a risk process with decisions, supplier reviews, training and internal audits. RECOMMENDED: start only when a customer asks, and use its subjects as a checklist until then.

## ISO/IEC 25010:2023

| Quality | Evidence | State |
| --- | --- | --- |
| Functional suitability | Journeys, contract test | In place in tests; no real user |
| Performance efficiency | [Load report](../ops/load.md), size limits in `tests/export.mjs` | Partly: no real phones |
| Compatibility | OpenAPI, S3, standard webhooks | Partly: no real app |
| Interaction capability | [Experience standard](EXPERIENCE-STANDARD.md) and [audit](EXPERIENCE-AUDIT.md) | Partly: no people observed |
| Reliability | Retries, leases, restore checks | Partly: **files have no backup** |
| Security | [Security and privacy](../guide/SECURITY_AND_PRIVACY.md) | Partly |
| Maintainability | Types, tests, this knowledge base | Partly: `components/App.tsx` |
| Flexibility | Storage can be exchanged; one Compose file | In place in tests |
| Safety | Little physical risk; harmful content is handled by [moderation](../32-moderation.md) | Partly |

## Secure development and DevSecOps

| Step | State |
| --- | --- |
| Requirements | Rules in [AGENTS.md](../../AGENTS.md) and the pull request form (Q05) |
| Design | Decisions recorded; no threat model for each feature |
| Code | Strict types and lint. No security scanner such as CodeQL |
| Dependencies | Audit and updates in CI |
| Secrets | Kept in the hosting platform. A document check looks for obvious ones (`tests/docs.test.ts`); no full scan |
| Release | Tested images, smoke test with version comparison |
| Operation | Metrics, checks, [incident page](../ops/incidents.md) |

RECOMMENDED, cheap and useful: GitHub's secret scanning with push protection, Dependabot security updates, private vulnerability reporting and CodeQL. They are switches in the repository's settings, which only its administrators can change.

## Tests and delivery

In place: unit, database, contract, browser (two engines), accessibility, backup, load and deployment tests, described in the [development guide](../guide/DEVELOPMENT.md#tests). Gaps: `api` and `backups` are not required by the branch rule; the slow journeys run after merging unless labelled; no test coverage is measured (UNKNOWN).

## Twelve-Factor App

| Factor | State |
| --- | --- |
| Codebase, dependencies, build and run apart, port, logs as a stream | In place |
| Configuration in the environment | In place for the API. The web app's API address is fixed when it is built |
| Backing services, same in development and production | Tests use an embedded database and CI a real one |
| Stateless processes, more copies, quick stop | In place once files are in a bucket; on disk the copies must share it |
| Admin tasks | In place: command-line tools in the image |
| Processes by type | Requests and timed work share one process. A decision for simplicity ([decisions](../knowledge/TECHNICAL_DECISIONS.md)) |

## What to do, in order

1. Give files a backup, and close the gap between the legal drafts and the code.
2. Switch on the free repository protections; require the `api` and `backups` checks.
3. A person uses DonLoft with a screen reader and on a real phone.
4. Walk through ASVS level 2 and write down each answer. Then an outside security test, before the public.
5. Raise the API's version when it changes, before the first real app depends on it.

Look at this page again before the first real users, and when a customer asks for a standard.
