# DonLoft API

The server side of DonLoft: a Node.js (Fastify) service over PostgreSQL. It follows the design in
`../docs/05-architecture.md`, the data design in `../docs/07-data.md` and the contract in
`../docs/06-api.yaml`, served under `/v1`.

## Run it

```sh
cd api
npm ci
DONLOFT_AUTH_MODE=dev npm run dev     # embedded PostgreSQL under .data/, port 8787
curl -H 'X-Dev-Person: jane' localhost:8787/v1/scopes
```

With `DATABASE_URL` set, it uses that PostgreSQL server and applies migrations on start
(`DONLOFT_MIGRATE_ON_START=0` turns that off; then run `npm run migrate`). See `.env.example`.

## Checks

```sh
npm run verify                           # type check, tests on embedded PostgreSQL, build
TEST_DATABASE_URL=postgres://... npm test  # the same tests on a real server (CI does this)
```

## What is in place

| Area | State |
| --- | --- |
| Schema | `migrations/0001_core.sql`: people, sign-in links, scopes, roles, quota, files and folders, versions, content, placements, uploads and parts, usage ledger, idempotency receipts, audit, outbox |
| Sign-in | `dev` mode only (an `X-Dev-Person` header), refused in production unless `DONLOFT_ALLOW_DEV_AUTH=1`. AccessLobby OIDC comes next; `oidc` mode rejects everything until then. |
| Routes | `GET /health`, `GET /v1/scopes`, `GET /v1/scopes/{id}/usage`, `GET /v1/scopes/{id}/items` (browse, search, trash, cursor pages), `POST /v1/scopes/{id}/folders`, `GET /v1/scopes/{id}/items/{itemId}` |
| Rules | Composite scope keys, case-insensitive sibling names, trashed ancestors hide their subtree, 404 for anything not yours, `Idempotency-Key` replay, `Request-ID` on every answer |

## Rules kept from the design

- Every scoped row carries `scope_id`, and references between scoped rows use composite keys.
- Storage locations, provider names and part receipts never appear in API answers.
- A missing item and an item you may not see give the same 404.
- Commands that change data need an `Idempotency-Key`; a retry with the same key and body gets the first answer.
