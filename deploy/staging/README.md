# Staging deployment

One Linux server with Docker runs the whole staging stack: PostgreSQL 16, the API and the static
frontend behind Caddy, which gets HTTPS certificates by itself.

## Steps

1. Point the staging host name (for example `staging.example.com`) at the server's IP address.
2. On the server: `git clone https://github.com/WB-DevWorld/DonLoft && cd DonLoft/deploy/staging`
3. `cp .env.example .env` and fill in `SITE_HOST`, `POSTGRES_PASSWORD` and the basic-auth hash.
4. `docker compose up -d --build`
5. Open `https://<SITE_HOST>/server/`, enter the staging password, then any test name.

To update: `git pull && docker compose up -d --build`. Data lives in the `db` and `objects`
volumes and survives updates. Back them up with `docker compose exec db pg_dump -U donloft donloft`.

## Why it is shaped this way

- The site and the API share one host (`/v1` is proxied), so the browser needs no CORS and one
  password closes everything.
- The API uses **test sign-in** until AccessLobby is connected, so the staging site must stay
  behind the password. It is marked `noindex`.
- Files stay on the server's disk unless `DONLOFT_S3_BUCKET` is set.

## Behind Dokploy (Traefik already on 80 and 443)

Add the Dokploy override so Caddy publishes no ports and Traefik routes `SITE_HOST` to it:

```sh
docker compose -f docker-compose.yml -f docker-compose.dokploy.yml up -d --build
```

The override expects Dokploy's defaults: network `dokploy-network`, entry points `web` and
`websecure`, resolver `letsencrypt`, middleware `redirect-to-https@file`. Check them in
`/etc/dokploy/traefik/traefik.yml` and adjust the labels if they differ.

## Managed by Dokploy (current staging)

Staging at `staging.donloft.com` is a Dokploy Compose service built from `main`, using
`deploy/dokploy/docker-compose.yml`. See the header of that file for the Dokploy settings.
