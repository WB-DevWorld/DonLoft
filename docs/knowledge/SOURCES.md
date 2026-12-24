# What this knowledge is based on

24 December 2026. What was looked at, how, and what was not reachable. It complements the [table for the lessons](README.md#what-this-is-based-on).

| Source | What was done | Result |
| --- | --- | --- |
| This repository on `main`, up to [`2b56bd5`](https://github.com/WB-DevWorld/DonLoft/commit/2b56bd5) | All documents opened, most read whole. Server code: settings, start, sign-in, jobs, database, errors and all migrations read; the other modules through their headers and tests | VERIFIED facts in the [guide](../guide/ARCHITECTURE.md) |
| Its checks | Run on a clean install at `9a04db0`, Node 22.24 | Web 245 passed. API 251 passed, 4 skipped (no S3 server) |
| Pull requests 88 to 110 | Descriptions read. Only the merged ones are described as done | Their authors' reports |
| Repository settings | Read through GitHub | Only `verify` is required on `main` |
| The owner's local project folder | Listed whole. Key documents read, archives compared by fingerprint | All seven source copies, 0.1.0 to 0.3.3, are the same as the commits in [VERSIONS.md](../../VERSIONS.md), byte for byte |
| The recovery bundles in that folder | Their three commits looked up here | All are in the history of `main`. GitHub now also holds the oldest history |
| Planning notes from before 14 December 2026 | Handover documents and exported chats read in part | HISTORICAL. Used for the first section of the [history](PROJECT_HISTORY.md) |

**Not reached:** staging's database, logs and signed-in pages; the hosting platform; the production server; AccessLobby's own records; the 0.3.x commit history, which was never exported; the full text of paid ISO standards.

**Kept out of this repository on purpose:** addresses of servers, account details, names, prices and plans that were not published, and other products' private documents. The owner has a private note saying what they are and where they are kept.

## References

| Subject | Source |
| --- | --- |
| Security risks | [OWASP Top 10:2025](https://owasp.org/Top10/2025/), [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) |
| Accessibility | [WCAG 2.2](https://www.w3.org/TR/WCAG22/) |
| Quality and processes | [ISO/IEC 25010](https://www.iso.org/standard/78176.html), [ISO/IEC/IEEE 12207](https://www.iso.org/standard/63712.html), [ISO/IEC 27001](https://www.iso.org/standard/27001) |
| Webhooks | [Standard Webhooks](https://www.standardwebhooks.com/) |
| Versions and history | [Semantic Versioning](https://semver.org/), [Keep a Changelog](https://keepachangelog.com/) |
| Running services | [The Twelve-Factor App](https://12factor.net/) |
| Identity | [AccessLobby](https://github.com/WB-DevWorld/AccessLobby), [our runbook](../ops/accesslobby.md) |
| Data protection in Ghana | [Data Protection Commission](https://dataprotection.org.gh/) |
