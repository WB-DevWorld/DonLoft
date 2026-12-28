#!/usr/bin/env bash
# Checks DonLoft against the real document service, closed in as the deploys close it in
# (deploy/documents.yml). It needs Docker, sudo and `npm ci` in api/.
set -euo pipefail
cd "$(dirname "$0")/.."
compose() { docker compose -p donloft-documents-test -f deploy/documents.yml "$@"; }
trap 'compose logs --no-log-prefix | tail -30; compose down -v >/dev/null 2>&1' EXIT
compose up -d --build --wait --wait-timeout 120
id=$(compose ps -q documents)
echo "Image: $(docker image inspect -f '{{.Size}}' "$(docker inspect -f '{{.Image}}' "$id")") bytes"
echo "Memory at rest: $(docker stats --no-stream --format '{{.MemUsage}}' "$id")"

# Nothing but its own loopback, nothing to write to but the socket's folder and /tmp, and no root.
[ "$(docker exec "$id" ls /sys/class/net)" = lo ] || { echo "FAIL it has a network"; exit 1; }
if docker exec "$id" sh -c 'echo x > /usr/x' 2>/dev/null; then echo "FAIL it can write to its own system"; exit 1; fi
[ "$(docker exec "$id" id -u)" != 0 ] || { echo "FAIL it runs as root"; exit 1; }
echo "ok   no network, a read-only system, no root"

# The socket is for the API's own user only, so the test reaches it as root.
folder=$(docker volume inspect -f '{{.Mountpoint}}' donloft-documents-test_documents)
(cd api && sudo env "PATH=$PATH" TEST_DOCUMENTS="$folder/socket" "$(command -v node)" --import tsx --test --test-name-pattern='the real service' tests/documents.test.ts)
echo "Memory after: $(docker stats --no-stream --format '{{.MemUsage}}' "$id")"
echo "Largest memory: $(docker exec "$id" cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo unknown) bytes"

# One that died comes back by itself.
sudo kill -9 "$(docker inspect -f '{{.State.Pid}}' "$id")"
for _ in $(seq 60); do
  sleep 2
  if [ "$(docker inspect -f '{{.RestartCount}} {{.State.Health.Status}}' "$id")" = "1 healthy" ]; then
    echo "ok   the document service came back after it died"
    exit 0
  fi
done
echo "FAIL the document service stayed down"
docker inspect -f '{{json .State}}' "$id"
exit 1
