#!/usr/bin/env bash
# Builds DonLoft's four images from this checkout and pushes them, unless the same source was
# already built this week. Prints one line for each: api=NAME@sha256:..., web=..., backup=..., documents=...
#
#   IMAGE      where they go, for example ghcr.io/wb-devworld/donloft
#   SITE_URL   the address the site is built for
#   TARGET     production: only the site, as production serves it. Its other images are the
#              ones staging runs (.github/workflows/release-production.yml)
#   CACHE=1    also keep the build steps there, so packages that did not change stay the same layer
#              and the server does not download or store them again
#
# An image is named after its source, so a change to the site alone leaves the API running as it is.
# The week is part of the name: it brings in the fixes of the base images.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${IMAGE:?set IMAGE}" "${SITE_URL:?set SITE_URL}"
[ -z "$(git status --porcelain)" ] || { echo "Commit first: an image is named after its commit's files." >&2; exit 1; }

week=$(date -u +%G-%V)
name_of() { (echo "$week $SITE_URL"; cat) | sha256sum | cut -c1-20; }
# What the site is built from: the same as .dockerignore lets through.
site_files() {
  git ls-tree -r HEAD | awk -F '\t' '
    $2 ~ /^(\.dockerignore|api\/build-id\.sh|deploy\/staging\/(web\.Dockerfile|Caddyfile))$/ { print; next }
    $2 ~ /^(\.github|\.openai|docs|tests|kit|deploy|api)\// || $2 ~ /^[^\/]*\.md$/ || $2 ~ /^(eslint\.config\.mjs|wrangler\.jsonc)$/ { next }
    { print }'
}

build() { # NAME KEY ARGUMENTS...
  local tag="$IMAGE:$1-$2" part=$1 cache=()
  shift 2
  if ! docker buildx imagetools inspect "$tag" >/dev/null 2>&1; then
    [ -z "${CACHE:-}" ] || cache=(--cache-from "type=registry,ref=$IMAGE:cache-$part" --cache-to "type=registry,ref=$IMAGE:cache-$part,mode=max")
    docker buildx build --push --provenance=false -t "$tag" "${cache[@]}" \
      --label "org.opencontainers.image.source=https://github.com/WB-DevWorld/DonLoft" "$@" >&2
  fi
  echo "$part=$IMAGE@$(docker buildx imagetools inspect "$tag" --format '{{.Manifest.Digest}}')"
}

if [ "${TARGET:-staging}" = production ]; then
  build web "$( (site_files; git ls-tree HEAD deploy/production/Caddyfile) | name_of)" -f deploy/staging/web.Dockerfile \
    --build-arg "SITE_URL=$SITE_URL" --build-arg CADDYFILE=deploy/production/Caddyfile --build-arg REFUSE_DRAFT_LEGAL=1 .
  exit 0
fi
build api "$(git ls-tree HEAD api | name_of)" api
build web "$(site_files | name_of)" -f deploy/staging/web.Dockerfile --build-arg "SITE_URL=$SITE_URL" .
build backup "$(git ls-tree HEAD deploy/backup | name_of)" deploy/backup
build documents "$(git ls-tree HEAD deploy/documents | name_of)" deploy/documents
