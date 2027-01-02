# Decision register

What was decided about DonLoft, when, on what evidence, and whether it still holds. **As of 31 December 2026, `main` at [`67a380d`](https://github.com/WB-DevWorld/DonLoft/commit/67a380d).** This register is the overview: reasons stand where the last column leads. Commercial and company decisions are private and are not listed.

**How to read it.** *Owner*: the owner said it. *Read as yes*: we understood it from the owner's words and told the owner; it was not contradicted, which is less than an approval. *Team*: our choice within the owner's mandate. *Proposed*: nobody decided it. Numbers are never used again; a replaced decision stays, with its successor.

## Product

| ID | Decision | Date | By | Status | In the code? | More |
| --- | --- | --- | --- | --- | --- | --- |
| DD-01 | The personal file area is called **Private** | Before 14 December | Owner | Active | Yes | [D01](../01-product.md) |
| DD-02 | DonLoft and AccessLobby are equals; DonLoft owns file decisions, each app owns what its files are for | Before 14 December | Owner | Active | Yes | [D02](../01-product.md), [boundary](../03-ecosystem.md) |
| DD-03 | No provider names, keys or object addresses in what customers see | Before 14 December | Owner | Active | Yes | [D03](../01-product.md) |
| DD-04 | Storage providers can be replaced and used side by side | Before 14 December | Owner | Active | Yes, tried with a stand-in only | [D04](../01-product.md), [storage](../ops/storage.md) |
| DD-05 | Detailed prices stand behind sign-in | December | Owner | Active | Yes. No price is set | [D05](../01-product.md) |
| DD-06 | AI work belongs to another product; no indexing of all private files by an AI provider | December | Owner | Active | Yes: the server calls none | [D06](../01-product.md), [log](../handoff/DECISIONS_LOG.md) |
| DD-07 | Sharing and publishing are different acts, both visible on the file | December | Proposed, built since | Active | Yes | [D07](../01-product.md) |
| DD-09 | Front end first, server only after review | 13 December | Owner | **Replaced by DD-12** | | [D10](../01-product.md) |
| DD-10 | People, organizations, apps and staff come from AccessLobby; DonLoft has no logins of its own | 23 December | Owner | Active | Yes | [AccessLobby](../ops/accesslobby.md) |
| DD-11 | Count each kept version once for its owner; count copies and delivery separately | December | Proposed | Open | Counted; not charged | [D11](../01-product.md), [usage](../31-usage-and-plans.md) |
| DD-12 | Build the server and database on front end 0.3.3 | 16 December | Owner | Active | Yes | [history](PROJECT_HISTORY.md) |
| DD-13 | DonLoft is three equal things: a drive, storage for apps, and media delivery | 17 December | Owner | Active | Drive furthest. Storage for apps built, no app connected. Media in part | [overview](../guide/OVERVIEW.md) |
| DD-14 | Whoever uploads is not automatically the owner; a team keeps its files when a person leaves | 17 December | Owner; details open | Active | Teams and handing over | [sharing](../33-sharing.md) |
| DD-15 | Trash empties after 30 days | 17 December | Owner | Active | Yes | [keeping files](../32-keeping-files.md) |
| DD-16 | Nothing that was built is switched off or hidden | 22 December | Owner | Active | Every page can be reached; the menu became shorter on 29 December | |
| DD-17 | Staff set the daily limit of links and public pages in Operations | 24 December | Owner | Active | Yes | [traffic](../../api/src/traffic.ts) |
| DD-19 | Moving to Trash or withdrawing ends sharing for good; a restore never reopens it | 23 December | Read as yes | Active | Yes | [sharing](../guide/ARCHITECTURE.md#sharing-and-taking-it-back) |
| DD-21 | Offline copies only of a person's own files, chosen by them | 23 December | Read as yes | Active | Yes | [implementation status](../handoff/IMPLEMENTATION_STATUS.md) |
| DD-22 | An experience standard of our own | 24 December | Read as yes | Active | Yes | [quality](../quality/README.md) |
| DD-23 | Strict rules for identity, money and legal files; departments; 30 days to change one's mind about closing an account | 24 and 25 December | Owner asked for them; the numbers are the team's | Active | Yes | [log](../handoff/DECISIONS_LOG.md) |
| DD-25 | Files for product pages: public ones stay with the product system, masters and suppliers' files come to DonLoft | 24 December | Teams agreed; the owner has not approved | Open | No | [product files](../34-product-files.md) |
| DD-26 | DonLoft opens on its own, without waiting for other products. No date is set | 28 December | Owner | Active | | [status](../handoff/STATUS.md) |
| DD-27 | Opening on 26 December, then 28 December, then together with the shops | 23 to 26 December | Owner | **Replaced by DD-26** | | [status](../handoff/STATUS.md) |

## Ways of working

| ID | Decision | Date | By | Status |
| --- | --- | --- | --- | --- |
| DD-30 | Finished, tested work is merged without asking. The owner is asked about money, keys, outside permission, access, and what cannot be undone | 24 December | Owner | Active, limited by DD-36 |
| DD-31 | Staging first. Dokploy runs staging; other products there are never disturbed | 17 December | Owner | Active |
| DD-32 | One knowledge base, entered through the index; documents change with the code | 24 December | Owner | Active |
| DD-33 | Lessons every three days, shared with other teams | 23 December | Owner | Active |
| DD-35 | Staging runs images built in GitHub | 28 December | Owner | Active, not done yet |
| DD-36 | Larger building work pauses for a full review. Business, technical and decision truth are kept apart and compared regularly | 31 December | Owner | Active |
| DD-37 | Finding and applying software updates becomes one shared, scheduled way for all projects. Each project keeps its own policy and its own control of releases. DonLoft builds none of its own and has not joined yet ([the rules](https://github.com/WB-DevWorld/Monitoring-Stack/blob/main/updates/README.md), [lesson 73](LESSONS_LEARNED.md)) | 1 January 2027 | Owner | Active, not joined yet |
| DD-38 | The opening release holds everything that is completed on staging by then; only what is not completed there may stay out ([what this means](../ops/production.md#what-the-opening-release-holds)). It sets no date and replaces no gate | 2 January 2027 | Owner | Active |

Technical choices with their reasons are in [technical decisions](TECHNICAL_DECISIONS.md).

## Waiting for the owner

Prices and payment; the company and legal texts; the production address, server, storage and email; the licence of this repository; the licence question for iPhone photos ([PR 132](https://github.com/WB-DevWorld/DonLoft/pull/132)); product files (DD-25). Details that can be public are in the [launch status](../handoff/STATUS.md).

## Adding a row

In the same pull request as the change, or the same day if there is none: next free number, the decision in one sentence, the date, who decided, where the evidence is. Quote the owner only from the owner's own words. Never write that something was approved because it was built.
