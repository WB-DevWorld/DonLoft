# For another team: what to take from DonLoft

24 December 2026. This page leads you to what is useful outside DonLoft. Reasons and evidence are in the [lessons](LESSONS_LEARNED.md). It has two parts, because not everything that worked here fits elsewhere.

## How much is proven

| Claim | Ground |
| --- | --- |
| The faults described happened | VERIFIED: each has a pull request |
| The fixes hold | VERIFIED in tests; on staging where the text says so |
| The advice works for other teams | **INFERRED.** One project, ten days, no real users yet |

## Part 1. Works in any project

### Learn first

1. [Build one real journey before more screens](LESSONS_LEARNED.md#1-build-one-real-journey-before-more-screens).
2. [An error is not an empty list](LESSONS_LEARNED.md#6-an-error-is-not-an-empty-list).
3. [A backup exists once it has been restored](LESSONS_LEARNED.md#9-a-backup-exists-once-it-has-been-restored).
4. [A green check must prove that the new version is running](LESSONS_LEARNED.md#11-a-green-check-must-prove-that-the-new-version-is-running).
5. [Make each action fail before you believe its message](LESSONS_LEARNED.md#25-make-each-action-fail-before-you-believe-its-message).

### Patterns to use

| Pattern | The problem it solves | Use it when | Not when |
| --- | --- | --- | --- |
| **Repeat key** on every change | A lost answer leads to a second order, file or payment | Anything can be retried | Reading only |
| **Reserve, then commit** | Two uploads pass a limit together | A limited thing is used slowly | It is used at once |
| **Outbox** written with the change | A message without a change, or a change without a message | Others must hear about changes | One program, one database |
| **Lease** for timed work | Two copies do it twice; a crash leaves it stuck | There may ever be two copies | |
| **Named commands** instead of comparing states | Guessing wrongly what a person did | A screen changes several things at once | Simple forms |
| **404 for forbidden** | Learning that something exists | Private things with an address | Public catalogues |
| **Rule in the database too** | A new piece of code forgets the rule | It must never happen, such as deleting evidence | Rules that change often |
| **Show the effect, then refuse if it grew** | A person agrees to delete 3 things and 300 go | Deleting in bulk | Anything that can be undone |
| **Contract test in both directions** | Documents and server drift apart | Someone else will call it | |
| **Fingerprint of the source in `/health`** | "Deployed" said too early | Always | |
| **A ratchet** (no new problems than now) | Old problems hide new ones | You start with a list of faults | You start at zero: forbid them |
| **Move first, change later** | A refactor that changes behaviour | Splitting a large file | |

### Avoid

- A demo and a product in one app without a clear border.
- Friendly test servers that accept everything.
- "Complete" on the screen before the server has answered.
- Personal rights to files that belong to the company.
- Several people editing one large file on the same day.
- Documents without a date, and plans that read like facts.

### Standards worth taking

The labels for claims and the [maintenance rules](../../DOCUMENTATION_MAINTENANCE.md); the [ten questions](../../.github/pull_request_template.md) on each pull request; one [continuing list](../quality/EXPERIENCE-AUDIT.md) of what went wrong for people; the [comparison with outside standards](../quality/STANDARDS.md) with "not started" as an honest answer.

### Tools that earned their place

An embedded PostgreSQL for quick tests, a real one in CI. Playwright with two engines. axe-core for accessibility. An S3 server that checks signatures. An OpenAPI file as a test. Worth adding from the start: secret scanning and required checks.

## Part 2. Only if you are like us

| Choice | Fits you if | Why it may not |
| --- | --- | --- |
| Static web app without a web server | Most use is after sign-in | Pages must be found by search engines |
| Everything in PostgreSQL: queues, limits, locks | Moderate load, small team | Very high rates |
| Sign-in through AccessLobby | You are one of its products | Everyone else: any OpenID Connect provider works in the same way |
| Dokploy on a shared server | That is what your company runs | You have your own platform |
| Space per workspace, versions kept | You store files | You do not |
| No ORM | Someone enjoys SQL | Nobody does |

**Code you can read and adapt** is listed in [parts others can reuse](RECOMMENDATIONS.md#parts-others-can-reuse). There is no licence yet, so another company needs the owner's permission first.

## Taking over DonLoft itself

| Day | Do | You know it worked when |
| --- | --- | --- |
| 1 | Read [what it is](../guide/OVERVIEW.md), [how it is built](../guide/ARCHITECTURE.md) and the [status](../handoff/STATUS.md). Run it on your computer | You uploaded and downloaded a file |
| 2 | Run all checks. Read the [known issues](KNOWN_ISSUES_AND_TECHNICAL_DEBT.md) and [risks](RISKS.md) | Your results match the [guide](../guide/DEVELOPMENT.md#checks-before-a-pull-request) |
| 3 | Make a small change with a test and merge it | Staging runs it |
| 4 | Rehearse: restore a backup in a throwaway copy, read the [incident page](../ops/incidents.md) | You could do it at night |
| 5 | Tell us what was missing here | A pull request to this knowledge base |

**Before you start you need** TypeScript, SQL, Docker and the basics of OpenID Connect. **You must be given**, because it is not in a public repository: access to the repository, the hosting platform, Cloudflare, AccessLobby and the providers. The owner gives these.
