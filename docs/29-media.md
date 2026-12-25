# Media: sizes, addresses and delivery

**17 December 2026, updated 25 December 2026 · Design summary.** The owner chose media as a capability (option C): DonLoft owns sizes, addresses, access and usage; other apps make sizes of their own and register them here. The full reasoning, provider costs and the options compared are in the design document [DonLoft media delivery for every app](https://claude.ai/artifact/BfSS9MqpQrFHQZKLuHSbK3). This page records what the code does and the rules it follows.

## Rules

- **Files and facts travel separately.** Metadata answers are never cached; served sizes are files with their own addresses. A changed file is a new version with new addresses.
- **Sizes are made once, at upload**, by the media worker, never on the fly. Each size records its recipe (`profile`) and the tool and settings that made it (`processor`), so a change can be rebuilt (docs/07 `rendition`, `processing_job`).
- **Duplicates are merged only inside one scope.** Sizes are stored under random names, never the content fingerprint, so nobody can test whether a known file exists in DonLoft.
- **Untrusted input.** Images over 100 megapixels or 64 MB are not decoded; decoding stops at the first error; work is capped at 30 seconds an image and runs one image at a time. SVG gets no sizes. HEIC gets them only [once it is switched on](#iphone-photos-and-videos-hevc).
- **Privacy.** Served sizes carry no EXIF, GPS or camera data and are turned upright. The one thing kept is the IPTC digital source type from the original's XMP (for example "made with AI"), which search engines require. Originals are unchanged.
- **Private sizes never stay on the device**: `Cache-Control: private, no-store`, never in the service worker, every read rechecked. Public sizes may stay on a device for one day (Matlao M-059); longer needs an owner decision.
- **No address before scanning.** `mediaAllowed` in api/src/media-addresses.ts refuses signed and public addresses while a file is being checked or is blocked.
- **One request per page, not per photo.** List and item answers carry a `media` block with every size, its dimensions and a ready `srcset`.

## What is built (step 1)

| Piece | Where |
| --- | --- |
| Tables `rendition`, `processing_job` | api/migrations/0008_renditions.sql |
| Profiles, keys, public copies, withdrawals | api/migrations/0044_media_addresses.sql |
| Photo ladder: WebP at 360, 720, 1080, 1600 px, never enlarged | api/src/renditions.ts `makePhotoRenditions` |
| Job queue at commit, leased with SKIP LOCKED, 3 attempts | `queueMedia`, `processMediaJobs` |
| `media` block on items | `mediaFor`, api/src/routes/items.ts |
| `GET /v1/scopes/{scope}/items/{item}/versions/{version}/renditions/{variant}` | api/src/routes/versions.ts |
| Sizes removed when their file is purged | `removeOrphanRenditions`, run by the sweep |
| Small pictures in every list of the app, chosen by the width of their place | lib/pictures.ts, `readPicture` in lib/remote.ts, `Photo` in components/Visual.tsx |
| `?width=` on shared files, links and collections: a size instead of the file | `smallPicture`, api/src/routes/versions.ts |
| Server page: thumbnails in the list, photo preview from the 1600 px size | app/server/Thumb.tsx, app/server/page.tsx |

`media.state` is `ready`, `pending` (being made), `none` (this kind has no sizes, or the file could not be read) or `failed`.

### Small pictures in lists

- The page asks for 360, 720 or 1080 px, whichever fits the place on that screen. "Use less data" always takes 360. Files up to 32 KB are read whole, because a size would not be smaller.
- `?width=` runs the same check as the file on that address (grant, password, published, taken down, virus check) and never falls back to the original: `404 no_size` when there is none, `503 preview_pending` while it is being made. The page then looks again for about a minute and a half.
- A photo without sizes (SVG, unreadable, HEIC while it is off) is drawn from its original up to 8 MB, or 256 KB with "Use less data". One the browser cannot draw shows an icon.
- A small picture does not count as a download of a review link. A link with a download limit therefore gives none.
- They stay in the page's memory only, under the file's own name, so a withdrawal and a sign-out remove them with the file.
- Opening a file still reads the original, except a HEIC photo: few browsers can draw one, so its 1600 px size is shown. A download is always the file itself.

## Addresses (step 2, contract v1)

| Kind | Address | Kept on a device | Served by |
| --- | --- | --- | --- |
| Signed | `{base}/s/{scope}/{name}.{ext}?e={unix}&k={kid}&s={sig}` | never | API `/v1/media/s/...` until the edge is on, then deploy/media-edge |
| Public | `{base}/p/{name}.{ext}` | one day | API `/v1/media/p/...`, later the edge or an R2 custom domain |

- `key(kid) = HMAC-SHA256(master, "donloft-media-key\n" + kid)`, `sig = base64url(HMAC-SHA256(key, path + "\n" + e))`. Reference code: deploy/media-edge/sign.mjs; the API's copy is api/src/media-addresses.ts and a test checks they agree.
- `master` is `DONLOFT_MEDIA_SIGNING_SECRET`, or one the API makes and keeps in `media_secret` (never in production: the kit requires the setting). `{base}` is `DONLOFT_MEDIA_BASE` (for example https://media.donloft.com) or the API's own `/v1/media`.
- DonLoft signs with `donloft.1` for 5 minutes (`GET .../versions/{v}/media-links`). A connected app asks once for its own key (`POST /v1/scopes/{own}/media-key`), signs addresses itself for up to an hour, and that key works only in its own workspace. Ending the key (`DELETE`) stops every address it signed. Sizes come with `path`, the part to sign; the app kit's `donloft-app-kit/media` signs it (`mediaSigner`).
- Publishing a photo copies its sizes to `public/{name}.webp` with fresh names; the publication and public page answers carry them as `sizes`. Unpublishing, republishing and Trash withdraw them; a sweep deletes the copies.
- Withdrawals go to `media_withdrawal` (`w:{scope}/{name}`, `w:{scope}`, `w:p/{name}`, `kr:{kid}`), which the API checks and the edge's KV list will mirror. Purged sizes are added there, because the edge may still hold them in its cache.

## Profiles and sizes apps make (step 5, first part)

- `media_profile` names each recipe. DonLoft owns `photo`. A connected app declares its own (`PUT /v1/media-profiles/{name}`, kind photo, clip, audio, document or poster) and registers sizes it made elsewhere for files in its own workspace (`PUT .../versions/{v}/renditions/{profile}/{variant}?width=&height=`). Images are read to check type and size; clips and audio must be MP4/M4A.
- Every size of another profile appears in the media block's `others`, with its own private address (`.../renditions/{profile}/{variant}`).
- No Image, Video or Audio Engine exists on GitHub yet (checked 24 December 2026). When one does, it registers its sizes the same way as any app, and DonLoft's own makers can be switched off profile by profile.

## Clips, audio and page previews (step 4)

No Image, Video or Audio Engine exists yet, so DonLoft has small makers of its own in api/src/makers.ts. Each records its tool and settings, and can be replaced profile by profile once an Engine registers sizes the way apps do.

| Original | Profile and sizes | Limits |
| --- | --- | --- |
| Video (MP4, MOV, WebM) | `poster/w720` (WebP); for videos up to 2 minutes also `clip/v480` and `clip/v720` (H.264 + AAC, MP4, fast start) | 512 MB, 15 minutes of work |
| Audio (MP3, WAV, M4A, AAC, Ogg, WebM) | `voice/a48`: AAC 48 kbit/s mono in M4A, which every current browser plays | 256 MB, 3 hours long |
| PDF | `page/w720`, `page/w1080`: the first page as WebP | 100 MB, 60 seconds |

- Location, device and other tags are removed from every size. Originals are unchanged.
- ffmpeg is always told the file's format and may open only that file, so a file that pretends to be a video cannot make it read a playlist of other files or addresses.
- One job at a time per API copy, on one thread, at lower priority, with time limits; a long job keeps its lease.
- The API image installs ffmpeg and poppler-utils; build with `--build-arg MEDIA_TOOLS=0` to leave them out, or set `DONLOFT_MEDIA_MAKERS=off`. Without them, those files keep only their original.
- Longer videos (streaming, several qualities) are left to a video service or the Video Engine; see the design document.

## iPhone photos and videos (HEVC)

iPhone photos (HEIC) and most iPhone videos hold their picture in HEVC. **DonLoft does not read HEVC unless `DONLOFT_HEVC=on`.** The setting is off everywhere, production included, until the owner has decided on the patent licence below.

| | Off (default) | On |
| --- | --- | --- |
| HEIC photo | Original only; an icon in lists and "Preview unavailable" when opened | The same sizes as any photo |
| HEVC video | Original only: no poster, no clips | Poster and clips as above |
| Video that also holds another format | Made from that one | Made from the first |
| Sound in an HEVC file | Listening copy as above | The same |

- Files skipped while it is off carry that reason in `processing_job`. When the API starts with the setting on, it queues them again, and HEIC photos from before this was built, once each (`queueHevc`).
- **Licence question, open.** HEVC is covered by patents, and pools such as [Access Advance](https://accessadvance.com/) and [Via LA](https://www.via-la.com/) license them. Access Advance's overview of July 2026 counts cloud services that process a user's content with HEVC. We found nothing that says how still pictures count. This is a summary of what was read, not legal advice.
- **Decoder.** [libheif](https://github.com/strukturag/libheif) as WebAssembly, from the npm package `libheif-js` (LGPL-3.0, used unchanged), 9 MB. The build of sharp that DonLoft uses has no HEIC.
- **Safety** (`decodeHeic`, api/src/hevc.ts). libheif had serious memory faults in 2026, so a photo is never read inside the API. Each one gets a process of its own that is given no settings or keys, may read only the decoder, may write no file and start no program, and is stopped after a minute. At most 50 megapixels and 512 MB. Node's permissions do not close the network to it. What it returns is checked like any uploaded picture. Keep `libheif-js` up to date.
- **Cost, measured 25 December 2026 on a development machine:** about 1 second for an iPhone photo of 12 megapixels; 2.6 seconds and 400 MB of memory for 48 megapixels. One at a time in each API copy.
- ffmpeg gets a second lock while it is off: the list of decoders it may use leaves out HEVC (and VVC, its successor).

## Next steps

Budgets per app; the edge's withdrawal list kept in step once Cloudflare access exists.

## Restoring a backup

deploy/backup/backup.sh treats an app's media key and a public size like any other access: one ended or withdrawn since the backup is ended again after a restore, and its withdrawal goes back into media_withdrawal so the edge refuses it too. Other withdrawals (files in Trash, blocked files) follow the restored records, which the API checks on every request; when the edge's withdrawal list is built, it must send the whole list again after a restore rather than only what is new.
