# Media edge (switched off)

The Cloudflare Worker for DonLoft's media address (`media-staging.donloft.com`, later
`media.donloft.com`). It serves the sizes DonLoft makes (photo sizes, clips, voice), never
originals, and never from DonLoft's own server.

| Address | What | Kept |
| --- | --- | --- |
| `/s/{scope}/{name}.{ext}?e=&k=&s=` | A private size, through a signed address | Never on devices (`private, no-store`); up to a day in one data centre, rechecked on every request |
| `/p/{name}.{ext}` | A published size | A day on devices (`public, max-age=86400`) |

`ext` is `webp`, `jpg`, `mp4` or `m4a`. Signed addresses last at most an hour; DonLoft mints five
minutes. Every refusal is a bare 404.

## Signature (contract v1)

- `key(kid) = HMAC-SHA256(MEDIA_SIGNING_SECRET, "donloft-media-key\n" + kid)` (32 raw bytes).
  `donloft.N` is DonLoft's own key ID. An app gets `app.{scope}.{N}`, where `{scope}` is its own
  workspace ID, and its derived key, so it can mint addresses without calling DonLoft. That key
  signs only addresses inside that workspace; the Worker refuses it anywhere else.
- `s = base64url(HMAC-SHA256(key(kid), path + "\n" + e))` without padding, where `path` is
  `/s/{scope}/{name}.{ext}` and `e` the end time in unix seconds.
- Reference code: [sign.mjs](sign.mjs). The API mints with the same steps.

## Withdrawal

KV namespace `WITHDRAWN`. A key's presence refuses the size, even if this data centre holds it:

- `w:{scope}/{name}`: one private size
- `w:{scope}`: a whole workspace
- `kr:{kid}`: a revoked key ID
- `w:p/{name}`: one published size

KV takes up to about a minute to reach every data centre. Signed addresses last five minutes, so
withdrawal is complete within about six minutes at most.

## Switching it on

It stays off until the Cloudflare token for donloft.com exists (R2 edit, Workers edit, KV edit,
Cache Purge, DNS edit). Then:

1. Create the R2 bucket (`donloft-media-staging`) and a KV namespace (`donloft-media-withdrawn-staging`).
2. Uncomment `r2_buckets`, `kv_namespaces` (with the namespace ID) and the staging `routes` line in
   `wrangler.jsonc`.
3. `npx wrangler secret put MEDIA_SIGNING_SECRET` with the same value the API uses: `DONLOFT_MEDIA_SIGNING_SECRET` if it is set, otherwise the one the API made for itself (`SELECT convert_from(secret, 'UTF8') FROM media_secret` on the API's database). Never paste it anywhere else.
4. `npx wrangler deploy` from this folder.
5. Point the API at it (its media base setting) and check a signed address and a published size.

For production, repeat with production names and `media.donloft.com`. Published sizes may later
move to an R2 custom domain with a cache rule, which serves them without running this Worker.

## Tests

`node --test deploy/media-edge/*.test.mjs` runs the Worker against in-memory stand-ins for R2, KV
and the data centre's cache. They run in CI (job `verify`).
