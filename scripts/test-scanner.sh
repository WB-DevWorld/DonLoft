#!/usr/bin/env bash
# Checks DonLoft against the real ClamAV, set up as the deploys set it up (deploy/scanner.yml).
# It needs Docker, a network that reaches database.clamav.net, and `npm ci` in api/.
set -euo pipefail
cd "$(dirname "$0")/.."
compose() { docker compose -p donloft-scanner-test -f deploy/scanner.yml "$@"; }
trap 'compose logs --no-log-prefix | grep -v retrying | grep -iE "fresh|database|daily|error|warn|died" | tail -60; compose down -v >/dev/null 2>&1' EXIT
compose up -d --wait --wait-timeout 600
id=$(compose ps -q scanner)
# What the settings became inside the container, for whoever reads this log.
docker exec "$id" grep -hE "^(TestDatabases|ConcurrentDatabaseReload)" /etc/clamav/clamd.conf /etc/clamav/freshclam.conf
address() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$id"; }
echo "Memory at rest: $(docker stats --no-stream --format '{{.MemUsage}}' "$id")"
(cd api && TEST_SCANNER="$(address):3310" node --import tsx --test tests/scanner-live.ts)
echo "Memory after: $(docker stats --no-stream --format '{{.MemUsage}}' "$id")"

# A scanner that died comes back by itself.
docker exec "$id" pkill -9 clamd
for _ in $(seq 60); do
  sleep 5
  if [ "$(docker inspect -f '{{.RestartCount}}' "$id")" -gt 0 ] && docker exec "$id" clamdcheck.sh >/dev/null 2>&1; then
    echo "ok   the scanner came back after it died"
    exit 0
  fi
done
echo "FAIL the scanner stayed down"
docker exec "$id" ps -o pid,stat,comm || true
docker inspect -f '{{json .State}}' "$id"
exit 1
