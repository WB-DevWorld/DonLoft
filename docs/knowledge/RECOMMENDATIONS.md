# Recommendations

24 December 2026. Advice from the [lessons](LESSONS_LEARNED.md), not decisions. **The owner decides** marks what only the owner can settle.

## For DonLoft, in this order

1. **Stop adding features until the list below is done.** All planned pages now run on the real server, except payments.
2. **Do one signed-in walk on staging:** sign in, choose an organization, open a team workspace, share with a second person, withdraw, move to Trash, restore, sign out. No automatic check covers this with the real AccessLobby.
3. **Get storage real.** A bucket for files and a second one for backups, the storage check, then the copy command. *The owner decides and creates the accounts.*
4. **Give the owner one short list** with exact values: address, server, storage keys, company details, legal texts.
5. **Rehearse losing the server** once with the real buckets.
6. **Connect one app on staging** before inviting more.
7. **Open to a small invited group first.** Before that, add production's `/health` and `/health/backups/ok` to the teams' monitoring, outside GitHub, whose planned checks run only a few times a day ([lesson 63](LESSONS_LEARNED.md#63-a-check-planned-for-every-hour-runs-four-times-a-day)).
8. **Then pay back the debt:** the rest of `components/App.tsx`, one list in code of every way to share ([lesson 34](LESSONS_LEARNED.md#34-a-warning-in-a-document-does-not-stop-anyone)), and a decision about leftover objects.

## For any new project

| Recommendation | Lesson |
| --- | --- |
| Make one journey real, end to end, before the second feature | [1](LESSONS_LEARNED.md#1-build-one-real-journey-before-more-screens) |
| Write down who owns each kind of data and what happens when they leave | [2](LESSONS_LEARNED.md#2-decide-who-the-customers-are-and-who-owns-the-data-before-the-interface) |
| Register with AccessLobby as soon as the web address is known, and ask what its production supports | [19](LESSONS_LEARNED.md#19-check-the-version-your-dependency-runs-not-only-its-code) |
| Look at the shared server before writing the deployment. Use names nobody else will choose | [15](LESSONS_LEARNED.md#15-look-at-the-server-before-planning-the-deploy) |
| Keep "read", "empty" and "could not read" apart everywhere | [6](LESSONS_LEARNED.md#6-an-error-is-not-an-empty-list) |
| Give every change a repeat key, and test the lost answer | [10](LESSONS_LEARNED.md#10-prove-a-suspected-fault-before-fixing-it) |
| Restore backups on a schedule | [9](LESSONS_LEARNED.md#9-a-backup-exists-once-it-has-been-restored) |
| Let the health answer say which version runs | [11](LESSONS_LEARNED.md#11-a-green-check-must-prove-that-the-new-version-is-running) |
| Test the API document against the server | [12](LESSONS_LEARNED.md#12-make-the-document-and-the-server-check-each-other) |
| Put the time limits of one journey side by side, across all systems it passes | [50](LESSONS_LEARNED.md#50-walk-the-whole-journey-with-a-clock) |
| Decide what each answer of another system does, silence included, before it may delete anything | [53](LESSONS_LEARNED.md#53-silence-must-never-delete) |
| Stop the database for a few seconds in a test, and see whether the program is still there | [57](LESSONS_LEARNED.md#57-an-unused-database-connection-can-end-the-whole-program) |
| Find out why a check failed before you start it again | [67](LESSONS_LEARNED.md#67-failed-by-chance-had-five-causes-and-two-were-real-faults) |
| Let many build and one join | [69](LESSONS_LEARNED.md#69-many-can-build-at-once-when-one-joins) |
| Decide public or private first, and what may never be written down | [24](LESSONS_LEARNED.md#24-a-public-repository-is-a-publication) |

## Parts others can reuse

Read them here and adapt them; they were written for DonLoft.

| Part | Where |
| --- | --- |
| Sign-in with AccessLobby, with sessions kept on the server | [`api/src/oidc.ts`](../../api/src/oidc.ts), [`api/src/receipts.ts`](../../api/src/receipts.ts), [runbook](../ops/accesslobby.md) |
| Signed webhooks with retries and an address guard | [`api/src/webhooks.ts`](../../api/src/webhooks.ts), [contract](../30-webhooks.md) |
| Repeat keys for changes | [`api/src/idempotency.ts`](../../api/src/idempotency.ts) |
| Timed jobs with several servers | [`api/src/jobs.ts`](../../api/src/jobs.ts), [guide](../ops/copies.md) |
| Test that keeps the API document true | [`api/tests/contract.test.ts`](../../api/tests/contract.test.ts) |
| Backup with a weekly restore, and copies elsewhere | [`deploy/backup`](../../deploy/backup) |
| Rehearsal of production | [`deploy/production/rehearse.sh`](../../deploy/production/rehearse.sh) |
| Check that staging runs the newest version | [`scripts/staging-smoke.sh`](../../scripts/staging-smoke.sh), [`api/build-id.sh`](../../api/build-id.sh) |
| Accessibility checks that allow no new problem | [`tests/e2e/accessibility.mjs`](../../tests/e2e/accessibility.mjs) |
| Storing an app's files in DonLoft | [guide](../31-apps.md), [the kit](../../kit/README.md) |

## For teams that depend on DonLoft

- DonLoft has no production service yet. Do not plan a launch on it.
- App access is on `main` and has been tested only against a stand-in for AccessLobby. Start on staging, and write what you need in your own status file with the word "DonLoft"; each status round searches for it.
- Keep working when DonLoft does not answer. Store its file number, not a copy of its rules.
