# Everything known about DonLoft

**Start here.** This index leads to every document, decision, procedure and lesson. Checked on 24 December 2026. How it is kept true: [maintenance rules](DOCUMENTATION_MAINTENANCE.md).

DonLoft keeps files for people, teams and other apps. It runs on staging; it has no production and no real users yet.

## I want to…

| | Go to |
| --- | --- |
| understand DonLoft in ten minutes | [What it is](docs/guide/OVERVIEW.md), then [how it is built](docs/guide/ARCHITECTURE.md) |
| know how things stand today | [Launch status](docs/handoff/STATUS.md), [what is real, simulated or missing](docs/handoff/IMPLEMENTATION_STATUS.md) |
| run it or change it | [Development guide](docs/guide/DEVELOPMENT.md), [contributing](CONTRIBUTING.md) |
| take it over | [Five days to take over](docs/knowledge/TRANSFER_GUIDE.md#taking-over-donloft-itself) |
| repair it now | [Incidents and recovery](docs/ops/incidents.md) |
| deploy it | [Staging](docs/ops/deploy.md), [production](docs/ops/production.md) |
| connect my app to it | [Apps](docs/31-apps.md), [kit](kit/README.md), [webhooks](docs/30-webhooks.md), [API](docs/06-api.yaml) |
| learn from it for my own project | [What to take from DonLoft](docs/knowledge/TRANSFER_GUIDE.md) |
| work here as an AI agent | [CLAUDE.md](CLAUDE.md), [AGENTS.md](AGENTS.md), [guide](docs/knowledge/AI_AGENT_GUIDE.md) |
| report a security problem | [SECURITY.md](SECURITY.md) |

## What exists

| Document | Holds |
| --- | --- |
| [README](README.md) | First page of the repository |
| [Overview](docs/guide/OVERVIEW.md) | Purpose, people, scope, the two builds |
| [Architecture](docs/guide/ARCHITECTURE.md) | Parts, data flows, timed jobs, integrations |
| [Database](docs/guide/DATABASE.md) | Every table and the rules the database enforces |
| [Configuration](docs/guide/CONFIGURATION.md) | Every setting |
| [Development](docs/guide/DEVELOPMENT.md) | Running, tests, code rules, CI, dependencies, troubleshooting |
| [Security and privacy](docs/guide/SECURITY_AND_PRIVACY.md) | Protections, personal data, gaps |
| [API document](docs/06-api.yaml) | What the server answers. Tested |
| [API folder](api/README.md) | Running the API alone |

### By function

| Function | Guide |
| --- | --- |
| Sign-in, organizations | [AccessLobby](docs/ops/accesslobby.md) |
| How long files are kept, Trash, versions | [Keeping files](docs/32-keeping-files.md) |
| Sharing with people, asking for access, leaving a team | [Sharing](docs/33-sharing.md) |
| Clients approving a file through a link | [Client approval](docs/client-approval.md) |
| One private page for each client | [Client pages](docs/client-pages.md) |
| When something sent was opened, downloaded and answered | [Receipts](docs/receipts.md) |
| Several files or a folder in one link | [Deliveries](docs/35-deliveries.md) |
| Identity, money and legal files | [Sensitive files](docs/sensitive-files.md) |
| Folders that only some members of a team can open | [Departments](docs/departments.md) |
| Virus scanning, file types | [File safety](docs/33-file-safety.md) |
| Pictures of Office files and PDFs | [Document previews](docs/document-previews.md) |
| Search inside files | [Text search](docs/text-search.md) |
| Files that must be kept | [Evidence](docs/32-evidence.md) |
| Copying a workspace out | [Moving out](docs/32-moving-out.md) |
| Closing an account | [Closing an account](docs/closing-an-account.md) |
| Reports, blocks, support | [Moderation](docs/32-moderation.md) |
| Usage, plans, costs | [Usage and plans](docs/31-usage-and-plans.md) |
| Other apps | [Apps](docs/31-apps.md), [kit](kit/README.md), [webhooks](docs/30-webhooks.md) |
| Photo sizes and media | [Media](docs/29-media.md), [media edge](deploy/media-edge/README.md) |
| Pictures, documents and proof for products in the shops | [Product files](docs/34-product-files.md) (proposal, under discussion with the other teams) |

## Running it

| Document | Holds |
| --- | --- |
| [Incidents and recovery](docs/ops/incidents.md) | What to do, what can be recovered |
| [Deploy](docs/ops/deploy.md), [staging stack and backups](deploy/staging/README.md) | Staging |
| [Releases](docs/ops/releases.md) | Images built in GitHub, the backup before each update, going back, the switch |
| [Production](docs/ops/production.md) | Nine gates, deploy, lost server, rollback |
| [Production storage](docs/ops/production-storage.md) | Both buckets and keys in one step, and how to check them |
| [Monitoring](docs/ops/monitoring.md) | Log and metrics |
| [Storage](docs/ops/storage.md) | Disk, buckets, moving files, the storage report |
| [Email](docs/ops/email.md) | Switching it on |
| [Several copies](docs/ops/copies.md), [load](docs/ops/load.md) | Growing |

## Decisions

| Kind | Where |
| --- | --- |
| **All of them on one page, with their state** | [Decision register](docs/knowledge/DECISION_REGISTER.md) |
| What was wanted against what exists | [Requirements against reality](docs/knowledge/REQUIREMENT_TRACEABILITY.md) |
| Product: D01 to D11 | [Product report](docs/01-product.md) |
| Product: later ones | [Decisions log](docs/handoff/DECISIONS_LOG.md) |
| Technical, with reasons and what would change them | [Technical decisions](docs/knowledge/TECHNICAL_DECISIONS.md) |
| What belongs to DonLoft and what to other products | [Boundary](docs/03-ecosystem.md), [AGENTS.md](AGENTS.md) |
| What people are promised, and the words | [Experience standard](docs/quality/EXPERIENCE-STANDARD.md) |

## Knowledge

| Document | Holds |
| --- | --- |
| [Lessons learned](docs/knowledge/LESSONS_LEARNED.md) ([pointer](LESSONS_LEARNED.md)) | What happened, why, and what to do |
| [For another team](docs/knowledge/TRANSFER_GUIDE.md) | Patterns, what to avoid, what fits only us |
| [From other teams](docs/knowledge/FROM_OTHER_TEAMS.md) | Where all teams share, and what DonLoft took over |
| [History](docs/knowledge/PROJECT_HISTORY.md), [versions](VERSIONS.md), [changelog](CHANGELOG.md) | What was done and when |
| [Retrospective](docs/knowledge/PROJECT_RETROSPECTIVE.md), [what we would do differently](docs/knowledge/WHAT_WE_WOULD_DO_DIFFERENTLY.md) | Looking back |
| [Glossary](docs/knowledge/GLOSSARY.md) | Words |
| [Sources](docs/knowledge/SOURCES.md) | What this is based on, what was not reached, references |
| [About this folder](docs/knowledge/README.md) | Review log |

## What is open

| Document | Holds |
| --- | --- |
| [Known issues and technical debt](docs/knowledge/KNOWN_ISSUES_AND_TECHNICAL_DEBT.md) | What is wrong or untested now |
| [Risks](docs/knowledge/RISKS.md) | What may go wrong |
| [Recommendations](docs/knowledge/RECOMMENDATIONS.md) | What to do next. This and the launch status are the public roadmap |
| [Planned API](docs/06-api-planned.yaml) | Designed, not built |

## Quality

| Document | Holds |
| --- | --- |
| [How DonLoft checks its experience](docs/quality/README.md) | The method |
| [Experience audit](docs/quality/EXPERIENCE-AUDIT.md), [completion review](docs/quality/COMPLETION-REVIEW.md) | What went wrong for people; what is proven |
| [Outside standards](docs/quality/STANDARDS.md) | ISO, OWASP, WCAG and others: state and gaps |
| [Page checks](docs/31-page-checks.md) | Round of 23 December |

## Plans and research from before the server

HISTORICAL, 14 to 17 December 2026. Useful for reasons and ideas. **They do not describe what exists**, and prices in them are out of date.

| Subject | Documents |
| --- | --- |
| Product and market | [Product](docs/01-product.md), [competition](docs/02-competition.md), [ecosystem](docs/03-ecosystem.md), [competitors](docs/18-competitors.md) |
| Design of the server | [Architecture](docs/05-architecture.md), [data](docs/07-data.md), [operations](docs/08-operations.md) |
| Design of the screens | [Experience](docs/04-experience.md) |
| Prototype versions | [QA by version](docs/09-review.md), [journeys](docs/10-ecosystem-and-journeys.md), [0.2 review](docs/11-review-guide.md), [0.3 review](docs/12-review.md), [comparison](docs/14-compare.md), [costs review](docs/15-review-and-costs.md), [handoff](docs/handoff/README.md) |
| First integration | [Matlao pilot](docs/13-matlao-pilot.md) |
| Storage prices | [Regional](docs/16-regional-pricing.md), [cloud](docs/17-cloud-pricing.md), [lookup](docs/19-lookup.md), [rates](docs/23-rates.md), [four clouds](docs/24-cloud.md), [five more](docs/25-edge.md), [provider guide](docs/28-provider-guide.md) |
| Profit tools | [Profitability](docs/20-profitability.md), [benchmarks](docs/26-benchmarks.md), [inventory](docs/27-connectors.md) |

## Not here

Private knowledge is kept by the owner outside this public repository: accounts and addresses, keys, prices and business plans, and other products' documents. Ask the owner.
