# What DonLoft is

**As of 24 December 2026.** One page for someone who has never seen DonLoft. Claims carry the [labels](../../DOCUMENTATION_MAINTENANCE.md#labels) used across the knowledge base.

## In one paragraph

DonLoft keeps people's files. A person can store a file, let the right people see the right version, get it back unchanged and take everything away again. The same service stores files for other apps, and makes sizes of pictures for them. It is one product with three uses: a drive for people and teams, storage for other apps, and media for publishers. **It has never served a real user, and production has never been deployed** (VERIFIED: no gate in the [production kit](../ops/production.md) is closed).

## Why it exists

A folder full of copies cannot answer three questions: who can open this file, which version do they see, and what happens when I take it back? DonLoft gives a file one lasting identity. Its name, folder and storage provider can change, and the permissions still hold. The full reasoning, the audiences and the first decisions (D01 to D11) are in the [product report](../01-product.md).

The audiences there are hypotheses. No user interviews were done (VERIFIED, the report says so).

## Who uses it, and what they can do

| Who | What they do | Role in the code |
| --- | --- | --- |
| A person with files | Everything in their personal workspace | `owner` of a `personal` scope |
| A member of a team | Works in files the organization owns | `viewer`, `editor` or `owner` of an `organization` scope |
| A recipient | Opens a file shared with them, or a link without an account | An access grant, or the token in the link |
| Another app | Stores its own files; opens versions people gave it | A `workload` principal with an `application` scope |
| DonLoft's operators | Usage, costs, reports, support, where files are kept | Listed in `DONLOFT_OPERATORS` |

## What is in scope

| DonLoft does | DonLoft does not |
| --- | --- |
| Files, folders, versions, Trash, sharing, links, public pages, collections, file requests, comments | Sign-in and organizations: [AccessLobby](../ops/accesslobby.md) |
| Storage limits, usage and the bills its operators type in | Prices and payments: Shop and MoneyMove |
| Storage for other apps, webhooks | What a file means in another app: that app |
| Sizes of photos | AI work: a separate product (decision D06) |

The boundary is explained in [what crosses the DonLoft boundary](../03-ecosystem.md). What works, what is simulated and what is not built is in the [implementation status](../handoff/IMPLEMENTATION_STATUS.md), and is not repeated here.

## Two builds of the same web app

| Build | Made with | What it is |
| --- | --- | --- |
| Demo | No `NEXT_PUBLIC_API_URL` | Sample data in the browser. Sharing, teams, billing and consoles are simulated. Nothing leaves the browser |
| Connected | `NEXT_PUBLIC_API_URL` set | The same screens on the real server. This is what staging runs |

Mixing the two caused real mistakes ([lesson 3](../knowledge/LESSONS_LEARNED.md#3-a-simulation-needs-a-label-and-an-end-date)). Before you believe a screen, check which build it is.

## How it got here

Planning conversations from June 2026, a browser prototype from 14 to 16 December, a real server from 17 December, and preparation for launch since then. See the [history](../knowledge/PROJECT_HISTORY.md).

## Next

- How it is built: [architecture](ARCHITECTURE.md)
- To run or change it: [development guide](DEVELOPMENT.md)
- Words you do not know: [glossary](../knowledge/GLOSSARY.md)
