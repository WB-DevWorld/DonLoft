# Media: sizes, addresses and delivery

**17 December 2026 · Design summary.** The full reasoning, provider costs and the options compared are in the design document [DonLoft media delivery for every app](https://claude.ai/artifact/BfSS9MqpQrFHQZKLuHSbK3). This page records what the code does and the rules it follows.

## Rules

- **Files and facts travel separately.** Metadata answers are never cached; served sizes are files with their own addresses. A changed file is a new version with new addresses.
- **Sizes are made once, at upload**, by the media worker, never on the fly. Each size records its recipe (`profile`) and the tool and settings that made it (`processor`), so a change can be rebuilt (docs/07 `rendition`, `processing_job`).
- **Duplicates are merged only inside one scope.** Sizes are stored under random names, never the content fingerprint, so nobody can test whether a known file exists in DonLoft.
- **Untrusted input.** Images over 100 megapixels or 64 MB are not decoded; decoding stops at the first error; work is capped at 30 seconds an image and runs one image at a time. SVG and HEIC get no sizes.
- **Privacy.** Served sizes carry no EXIF, GPS or camera data and are turned upright. Originals are unchanged.
- **Private sizes never stay on the device**: `Cache-Control: private, no-store`, never in the service worker, every read rechecked. Public sizes (publications, a later step) get long edge caching instead.
- **One request per page, not per photo.** List and item answers carry a `media` block with every size, its dimensions and a ready `srcset`.

## What is built (step 1)

| Piece | Where |
| --- | --- |
| Tables `rendition`, `processing_job` | api/migrations/0008_renditions.sql |
| Photo ladder: WebP at 360, 720, 1080, 1600 px, never enlarged | api/src/renditions.ts `makePhotoRenditions` |
| Job queue at commit, leased with SKIP LOCKED, 3 attempts | `queueMedia`, `processMediaJobs` |
| `media` block on items | `mediaFor`, api/src/routes/items.ts |
| `GET /v1/scopes/{scope}/items/{item}/versions/{version}/renditions/{variant}` | api/src/routes/versions.ts |
| Sizes removed when their file is purged | `removeOrphanRenditions`, run by the sweep |
| Server page: thumbnails in the list, photo preview from the 1600 px size | app/server/Thumb.tsx, app/server/page.tsx |

`media.state` is `ready`, `pending` (being made), `none` (this kind has no sizes, or the file could not be read) or `failed`.

## Next steps

Signed edge links and publications, the edge on `media.donloft.com` with R2, clips and audio, apps as clients (registration, app keys, app-registered sizes, webhooks), usage and budgets, then device caching by app policy. The ownership choice for peer apps is open with Jane; see the design document.
