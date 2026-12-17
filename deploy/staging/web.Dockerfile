# Builds the static frontend for one address and serves it with Caddy.
FROM node:24-slim AS build
WORKDIR /app
ARG SITE_URL
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_SITE_URL=${SITE_URL} NEXT_PUBLIC_API_URL=${SITE_URL}
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM caddy:2
# Staging (password gate) by default; production passes deploy/production/Caddyfile.
ARG CADDYFILE=deploy/staging/Caddyfile
COPY ${CADDYFILE} /etc/caddy/Caddyfile
COPY --from=build /app/out /srv
