# File storage

Files live on the server's disk until `DONLOFT_S3_BUCKET` is set, then in that S3-compatible bucket
(Backblaze B2 is the planned provider). Files saved on disk before the switch stay readable from
disk, so keep the `objects` volume. New files go to the bucket.

## Two routes for the bytes

| | Through the API | Straight to storage |
| --- | --- | --- |
| On when | Always available | `DONLOFT_S3_PUBLIC_ENDPOINT` is set |
| Upload | `PUT …/parts/{n}` | `POST …/parts/{n}/address`, then `PUT` to the address |
| Download | `GET …/content` | `GET …/content?address=1` answers with an address valid for 2 minutes |
| Who checks each part's SHA-256 | The API | The storage: the signature covers the length and SHA-256 |

The web app uses the direct route when it is offered. If a network blocks the storage address, it
carries on through the API by itself. Served photo sizes and file-request drops always go through
the API.

With a bucket, both routes write parts into the final object and the provider joins them, so
nothing is read back at the end. The API hashed every byte of a one-part file or a file on disk
(`content.digest_basis = 'whole'`). For a larger file in a bucket, every part was checked on
arrival and the whole file's SHA-256 comes from the uploader (`'parts'`). An uploader that sends no
whole-file SHA-256 makes the API read the object once to compute it.

**Withdrawal.** Permission is checked when an address is handed out. Someone who already holds a
download address can use it until it lapses, at most 2 minutes later.

## The storage address

The provider stays hidden from users (docs/05), so browsers use a DonLoft address such as
`files.donloft.com`. It is a small Cloudflare Worker, `deploy/storage-edge`, that passes signed
requests on and removes the provider's name from answers. It holds no keys. Without it, leave
`DONLOFT_S3_PUBLIC_ENDPOINT` empty.

## Turning it on

1. Create a private bucket and a key limited to it. Set `DONLOFT_S3_BUCKET`, `DONLOFT_S3_ENDPOINT`,
   `DONLOFT_S3_REGION`, `DONLOFT_S3_ACCESS_KEY_ID` and `DONLOFT_S3_SECRET_ACCESS_KEY` in Dokploy and
   deploy. In the `api` container run `node dist/storage-cli.js check https://staging.donloft.com`.
   Files now go to the bucket, through the API.
2. Let the site's pages reach the bucket: `node dist/storage-cli.js cors https://staging.donloft.com`.
   The key needs permission to change bucket settings; otherwise add the same rule in the provider's
   console (methods GET and PUT, all request headers).
3. Fill `STORAGE_ENDPOINT`, `BUCKET` and `routes` in `deploy/storage-edge/wrangler.jsonc` and run
   `npx wrangler deploy` there with a Cloudflare token for donloft.com.
4. Set `DONLOFT_S3_PUBLIC_ENDPOINT` to that address in Dokploy, deploy, and run `check` again. It
   also adds the address to the site's security policy.

To go back to the API route, empty `DONLOFT_S3_PUBLIC_ENDPOINT` and deploy.
