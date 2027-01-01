# Releases

Staging first; [production](#production) gets only what staging runs.

**Status, 24 December 2026: built and rehearsed, not switched on.** Until the switch below, Dokploy builds staging on the server from every merge to `main`, as before.

## Why

Staging shares one disk with other products, and building there is what fills it. Built in GitHub, the server only fetches finished images, and only the parts that changed. Every image also exists outside the server, so going back does not depend on what a clean-up left there. The teams agreed this in [AccessLobby issue 367](https://github.com/WB-DevWorld/AccessLobby/issues/367) (A5, A6, A8 and A14).

## What happens after a merge

1. CI runs on `main`. Only a green commit goes on.
2. [`release.yml`](../../.github/workflows/release.yml) builds the images with [`images.sh`](../../deploy/release/images.sh) and publishes them as `ghcr.io/wb-devworld/donloft`. An image is named after its source and the week. A change to the site alone therefore leaves the API as it is, and base images are renewed at least when something is released in a new week.
3. [`release.mjs`](../../deploy/release/release.mjs) writes the branch `deploy-staging`: the compose file of that commit with exact images (`@sha256:…`) instead of builds. Never edit that branch. Its history is the list of releases.
4. Dokploy follows that branch and starts the release. Compose takes the old containers away, the service `before-update` saves the database while nobody writes to it, and then the new API and site start. Only what changed is replaced. **If the backup fails, the new version does not start and the database stays untouched**, but staging is down until step 5 puts the release before back. That needs no backup, because nothing changed.
5. The workflow reads staging from outside for up to ten minutes. If it does not pass, and staging was healthy before, the release before is put back. Either way an issue is opened.

A merge that changes only documents, tests, the kit or workflows makes no release.

To hold releases, set the repository variable `STAGING_RELEASES` to `off`. Afterwards start "Release to staging" by hand: it releases the newest green `main`. A commit counts as green when its full CI passed on `main`, whether the merge, a person or the weekly run started it. If an automation merged it, no checks start by themselves: start CI on `main` by hand first.

## Going back

**The app.** GitHub, Actions, "Release to staging", Run workflow, action `back`. Without a commit it takes the release before; with one, that earlier release. By hand: `node deploy/release/release.mjs back [commit]`, by someone who may push. Everything people did since stays: an older version runs on the newer database, because migrations only add ([what a migration may do](production.md#rollback)).

**The data too**, only if the newer version damaged it. What people did after the update is then lost, so the owner decides. Go back with the app first, then in Dokploy:

1. Stop `api`.
2. In the terminal of `backup`: `ls /backups/before-update-*`. The name ends with the commit of the release that came **after** the copy.
3. `backup.sh restore /backups/<that file>` and read what it says about [access](../../deploy/staging/README.md#database-backups). It first saves the database as it is.
4. Start `api`.

The newest five of these copies stay, apart from the nightly ones. They leave the server together with the nightly ones once a bucket is set.

## Switching staging to it

Needs somebody who may change the Dokploy service, and a time agreed with the other teams.

1. Merge, and wait until "Release to staging" is green once. It creates `deploy-staging` and proves that the images can be fetched without signing in.
2. Dokploy, project DonLoft, `donloft-staging`, General: change **Branch** from `main` to `deploy-staging`. Compose Path stays `./deploy/dokploy/docker-compose.yml`, Autodeploy stays on, and **Watch Paths must be empty**. Save, then Deploy.
3. Nothing else changes: same service, same settings, same volumes. The first deploy saves the database like every later one.
4. Check: the site and `/health` answer, and the smoke test passes.

**To undo the switch:** put Branch back to `main` and deploy. The server then builds again.

## Production

**Status, 28 December 2026: built, never used.** Its compose file is rehearsed with finished images in CI (`deploy/production/rehearse.sh`).

[`release-production.yml`](../../.github/workflows/release-production.yml) is started by hand only, in GitHub under Actions, "Release to production", from `main`:

1. It reads which release staging was given last, and checks staging from outside. If that fails, it stops.
2. Production gets **the same API, backup and document images**. Only the site is built again from the same commit, because its address and settings are built in.
   That stops while Terms or Privacy are drafts.
3. It writes the branch `deploy-production`, in the same way as `deploy-staging`. Nothing changes for people yet.
4. The owner, or somebody the owner asked, presses **Deploy** in Dokploy. Autodeploy stays off for production.
   The database is saved first; if that fails, the new version does not start. DonLoft does not answer for the seconds this takes, so choose a quiet hour.
5. Start "Production smoke test" and read it.

For the first release fill in production's address. Later ones take it from the variable `PRODUCTION_URL`.
**Going back** is the same workflow with the action `back`, then Deploy. The data stays, as [above](#going-back).

## What is proven, and what is not

**VERIFIED** by [`rehearse.sh`](../../deploy/release/rehearse.sh) in CI (job `release-rehearsal`), with real images and the command Dokploy runs: the change from a stack built in place keeps its data; the same release again changes nothing; an update replaces only what changed and runs its migration after the backup; an update whose backup fails never touches the database, and going back then works; a version that does not start can be put back; going back one and two releases keeps the data; the data can be put back too.

**UNKNOWN** until the switch: Dokploy itself, the shared server, how much disk a real release adds there, and how long it takes. The API is away for the seconds the backup takes. Production would be away as long.
