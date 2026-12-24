# Builds the static frontend for one address and serves it with Caddy.
FROM node:24-slim AS build
WORKDIR /app
ARG SITE_URL
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_SITE_URL=${SITE_URL} NEXT_PUBLIC_API_URL=${SITE_URL}
COPY package.json package-lock.json ./
# The build cache of the shared server keeps what each step leaves behind, so nothing extra stays.
RUN npm ci --no-audit --no-fund && npm cache clean --force
COPY . .
# Before the build, which writes into public/. The smoke test names the same paths.
RUN sh api/build-id.sh app components lib public scripts package-lock.json next.config.mjs deploy/staging/Caddyfile > /build-id
ARG REFUSE_DRAFT_LEGAL=
RUN if [ "$REFUSE_DRAFT_LEGAL" = 1 ] && grep -Eq "^export const DRAFT = true|'\[" app/legal/details.ts; then \
    echo "app/legal/details.ts is still a draft: fill it in and set DRAFT to false" >&2; exit 1; fi
RUN npm run build && rm -rf .next

FROM caddy:2
# Staging (password gate) by default; production passes deploy/production/Caddyfile.
ARG CADDYFILE=deploy/staging/Caddyfile
COPY ${CADDYFILE} /etc/caddy/Caddyfile
COPY --from=build /app/out /srv
COPY --from=build /build-id /build-id/site
