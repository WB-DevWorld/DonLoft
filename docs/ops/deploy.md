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

`NEXT_PUBLIC_SITE_URL` is read at build time. Without it the build still works, and page
metadata uses relative links.

## Cloudflare Pages previews

In the Cloudflare dashboard: Workers & Pages → Create → Pages → Connect to Git → pick
`WB-DevWorld/DonLoft`, production branch `main`, and the settings above. Every pull request
then gets its own preview address.

## Older versions

Each version keeps its own commit (see `VERSIONS.md`). To publish an older version, build
that commit with the same settings on a separate site, so versions never overwrite each other.
