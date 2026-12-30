# Deploying the DonLoft frontend

The frontend is a static export: `npm ci && npm run build` writes the whole site to `out/`.
Any static host can serve that folder.

## Settings for any host

| Setting | Value |
| --- | --- |
| Node version | 24 (see `.nvmrc`) |
| Build command | `npm ci && npm run build` |
| Output folder | `out` |
| Environment | `NEXT_PUBLIC_SITE_URL` = the public address, for example `https://staging.example.com` |
| Environment | `NEXT_PUBLIC_API_URL` = the DonLoft API address, for example `https://api.staging.example.com`. Enables the **Server files** page at `/server/`. |

`NEXT_PUBLIC_SITE_URL` is read at build time. Without it the build still works, and page
metadata uses relative links.

## Cloudflare Pages previews

In the Cloudflare dashboard: Workers & Pages → Create → Pages → Connect to Git → pick
`WB-DevWorld/DonLoft`, production branch `main`, and the settings above. Every pull request
then gets its own preview address.

## Older versions

Each version keeps its own commit (see `VERSIONS.md`). To publish an older version, build
that commit with the same settings on a separate site, so versions never overwrite each other.

## The API

The API in `api/` runs anywhere Node 24 or Docker runs (`api/Dockerfile`). It needs PostgreSQL 16
(`DATABASE_URL`), object storage (local disk or any S3-compatible bucket) and
`DONLOFT_CORS_ORIGINS` set to the frontend address so browsers may call it. All settings are in
`api/.env.example`. Migrations run on start.

## Staging in one step

`deploy/staging/` runs PostgreSQL, the API and the frontend behind Caddy (automatic HTTPS and one
shared staging password) on any Linux server with Docker. See `deploy/staging/README.md`. CI builds
this stack on every pull request and uploads and downloads a file through it.

## What a build leaves on the server

Staging builds its images on a server that other teams share, and Docker keeps the result of every
build step. So a step removes what later steps do not need (the npm cache, `.next`), and
`.dockerignore` lets in only the files the site is built from. A merge that changes only documents,
tests or the API then reuses the last site build. A new folder the site needs is let in by itself; a
new one it does not need should be added to `.dockerignore`.

## A merge that must build

GitHub runs no checks, and Dokploy starts no build, when the text of a commit holds `[skip ci]`. A
squash merge copies the text of every commit in the pull request, so one such commit can stop the
build of the whole merge. It happened with pull request 120 on 24 December 2026. Give a merge its own
title and text, and look afterwards that the checks of `main` started.

## Releases built in GitHub

Prepared, not switched on: [releases](releases.md) describes how staging gets finished images, a backup
before each update and a way back.

## Smoke test

`.github/workflows/staging-smoke.yml` checks staging from outside after every merge to `main` (it
waits six minutes for Dokploy) and, by plan, every three hours (GitHub starts about three a day): `/health` answers, the API and the site run
the code of `main` (a fingerprint of the source, made by `api/build-id.sh` when the images are built),
the site is behind the password gate, the security policy is sent and AccessLobby sign-in is on. A failure opens a GitHub
issue labelled `staging-down` (or comments on the open one); the next pass closes it. Run it by hand
with `scripts/staging-smoke.sh https://staging.donloft.com`.
