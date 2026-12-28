#!/usr/bin/env bash
# Keeps the promise that logs last up to 90 days (app/legal/privacy/page.tsx). Docker limits a log by size
# only, so a quiet container would keep its lines for years. A log ends when its container is made again:
# this does that for each container older than MAX_DAYS, from the same image and settings. Data is in
# volumes and stays. Run it every week, from Dokploy (docs/ops/production.md, gate 8).
#
#   renew-logs.sh PROJECT [MAX_DAYS]   PROJECT is the Compose project, Dokploy's "App Name".
#                                      60 days by default: three missed weeks still keep the promise.
#
# It also notes the age of the oldest log, which /health/backups shows as logsSince, so the hourly
# production check notices when this stops running. Only containers of this one project are touched.
set -euo pipefail
project=${1:?usage: renew-logs.sh PROJECT [MAX_DAYS]}
days=${2:-60}
[[ $days =~ ^[0-9]+$ ]] || { echo "MAX_DAYS must be a number of days" >&2; exit 2; }

ids() { docker ps -aq --filter "label=com.docker.compose.project=$project" --filter label=com.docker.compose.oneoff=False "$@"; }
label() { docker inspect -f "{{index .Config.Labels \"com.docker.compose.$2\"}}" "$1"; }
made() { date -u -d "$(docker inspect -f '{{.Created}}' "$1" | cut -c1-19 | tr T ' ')" +%s; }

all=$(ids)
[ -n "$all" ] || { echo "No containers of project $project here." >&2; exit 1; }

services=()
for id in $all; do
  # It ran once, for a release, and ended (deploy/release/release.mjs). The next update makes it again.
  if [ "$(label "$id" service) $(docker inspect -f '{{.State.Status}}' "$id")" = "before-update exited" ]; then
    [ $(($(date +%s) - $(made "$id"))) -lt $((days * 86400)) ] || docker rm "$id" >/dev/null
    continue
  fi
  if [ $(($(date +%s) - $(made "$id"))) -ge $((days * 86400)) ]; then services+=("$(label "$id" service)"); fi
done

if [ ${#services[@]} -gt 0 ]; then
  # Compose wrote on each container which files, folder and settings it was made from.
  first=$(echo "$all" | head -n 1)
  args=(-p "$project" --project-directory "$(label "$first" project.working_dir)")
  IFS=, read -ra files <<<"$(label "$first" project.config_files)"
  for f in "${files[@]}"; do args+=(-f "$f"); done
  env=$(label "$first" project.environment_file)
  [ -z "$env" ] || args+=(--env-file "$env")
  echo "Making again: ${services[*]}"
  docker compose "${args[@]}" up -d --force-recreate --no-build --no-deps --wait "${services[@]}"
fi

oldest=$(date +%s)
for id in $(ids); do
  at=$(made "$id")
  [ "$at" -ge "$oldest" ] || oldest=$at
done
[ $(($(date +%s) - oldest)) -lt $((days * 86400)) ] || [ "$days" = 0 ] || { echo "FAIL a container is still older than $days days" >&2; exit 1; }
since=$(date -u -d "@$oldest" +%Y-%m-%dT%H:%M:%SZ)
backup=$(ids --filter label=com.docker.compose.service=backup)
docker exec "$backup" sh -c 'echo "$1" >/backups/LOGS_SINCE && backup.sh publish' sh "$since"
echo "The oldest log begins at $since"
