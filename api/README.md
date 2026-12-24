# DonLoft API

The server side of DonLoft: a Node.js (Fastify) service over PostgreSQL. How it is built is in
[the architecture](../docs/guide/ARCHITECTURE.md), the tables are in [the database](../docs/guide/DATABASE.md), the settings in
[configuration](../docs/guide/CONFIGURATION.md) and the contract in `../docs/06-api.yaml`. Operations that are designed but not built are in `../docs/06-api-planned.yaml`.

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

A new or changed route goes in `../docs/06-api.yaml` in the same pull request. `tests/contract.test.ts` fails
when the routes differ, and every other API test compares its requests and answers with the document. An
optional route is switched on in that test, so it is listed too.

## What is in place

| Area | State |
| --- | --- |
| Schema | `migrations/0001_core.sql`: people, sign-in links, scopes, roles, quota, files and folders, versions, content, placements, uploads and parts, usage ledger, idempotency receipts, audit, outbox |
| Sign-in | `oidc` (default): AccessLobby or any OpenID Connect provider, code flow with PKCE, state and nonce; `/auth/login`, `/auth/callback`, `/auth/session`, `/auth/logout`. Tokens stay on the server; the browser gets an HttpOnly `__Host-` cookie, and every change needs `X-CSRF-Token`. `(issuer, subject)` maps to one durable person. `dev`: an `X-Dev-Person` header, refused in production unless `DONLOFT_ALLOW_DEV_AUTH=1`. |
| Routes | `GET /health`, `GET /v1/scopes`, `GET /v1/scopes/{id}/usage`, `GET /v1/scopes/{id}/items` (browse, search, trash, cursor pages), `POST /v1/scopes/{id}/folders`, `GET /v1/scopes/{id}/items/{itemId}` |
| Files | Start an upload (reserves quota), `PUT` numbered parts with `X-Part-SHA256`, seal, verify the whole SHA-256, commit the version; abort; expiry sweep every minute. List versions; download whole or by `Range`. |
| Changes | Rename and move with `If-Match` (no cycles, no name clashes), trash (hides the whole subtree at once), restore (optionally under a new name; a clash suggests one), restore an old version as a new current version at no extra charge, and purge from trash (frees the space and deletes the bytes; owner only). |
| Sharing | Share one pinned version with one person for download (`POST …/items/{id}/grants`), list and remove access, `GET /v1/shared` and `GET /v1/shared/{accessId}/content` for the recipient. Removing access blocks the next read at once. Preview-only sharing, review links and publications wait for safe previews and abuse controls (docs/05). |
| Webhooks | `src/webhooks.ts`: every committed change is sent, signed and with retries over three days, to the HTTPS addresses a scope owner sets under `/v1/scopes/{id}/webhooks`. Contract: `../docs/30-webhooks.md`. |
| Several copies | Migrations, timed jobs, photo sizes, webhooks and request limits are coordinated in PostgreSQL, so more than one copy can run on one database (`../docs/ops/copies.md`). |
| Storage | `src/storage.ts`: local disk (atomic writes) and in-memory for tests. Keys are opaque and never leave the API. S3-compatible providers plug into the same interface, assemble parts themselves and can serve signed addresses for direct uploads and downloads (`../docs/ops/storage.md`). |
| Watching | `src/observe.ts`: one JSON log line per request (route pattern, status, time, error code, `Request-ID`) without names, addresses or tokens, and `GET /metrics` when `DONLOFT_METRICS=1`. See `../docs/ops/monitoring.md`. |
| Rules | Composite scope keys, case-insensitive sibling names, trashed ancestors hide their subtree, 404 for anything not yours, `Idempotency-Key` replay, `Request-ID` on every answer |

## Upload a file with curl

```sh
S=$(curl -s -H 'X-Dev-Person: jane' localhost:8787/v1/scopes | node -pe 'JSON.parse(require("fs").readFileSync(0))[0].id')
U=$(curl -s -H 'X-Dev-Person: jane' -H 'Idempotency-Key: 1' -H 'Content-Type: application/json' \
  -d '{"name":"hello.txt","parentId":null,"bytes":6}' localhost:8787/v1/scopes/$S/uploads)
ID=$(echo "$U" | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
SHA=$(printf 'hello\n' | sha256sum | cut -d' ' -f1)
printf 'hello\n' | curl -s -X PUT -H 'X-Dev-Person: jane' -H "X-Part-SHA256: $SHA" \
  -H 'Content-Type: application/octet-stream' --data-binary @- localhost:8787/v1/scopes/$S/uploads/$ID/parts/1
curl -s -H 'X-Dev-Person: jane' -H 'Idempotency-Key: 2' -H 'Content-Type: application/json' \
  -d "{\"parts\":[{\"index\":1,\"bytes\":6,\"sha256\":\"$SHA\"}]}" localhost:8787/v1/scopes/$S/uploads/$ID/complete
```

## Rules kept from the design

- Every scoped row carries `scope_id`, and references between scoped rows use composite keys.
- Provider names and part receipts never appear in API answers. Signed addresses are on DonLoft's own storage address.
- A missing item and an item you may not see give the same 404.
- Commands that change data need an `Idempotency-Key`; a retry with the same key and body gets the first answer.
