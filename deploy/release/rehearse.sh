#!/usr/bin/env bash
# Rehearses staging's releases on this computer, with real images and Dokploy's own command:
# the first one, an update with a migration, an update whose backup fails, an update that does not
# start, going back, and going back with the data. It needs Docker, uses a throwaway registry and a
# throwaway copy of the repository, and removes everything afterwards. It never touches a server.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
here=$(mktemp -d)
project=donloft-release-rehearsal
registry=donloft-rehearsal-registry
builder=donloft-rehearsal
base=http://127.0.0.1:18092
made_network=

compose() { (cd "$here/server/deploy/dokploy" && docker compose -p $project -f docker-compose.yml -f "$here/port.yml" "$@"); }
cleanup() {
  [ ! -d "$here/server/deploy" ] || compose down -v --remove-orphans >/dev/null 2>&1 || true
  docker rm -f $registry >/dev/null 2>&1 || true
  docker buildx rm $builder >/dev/null 2>&1 || true
  [ -z "$made_network" ] || docker network rm dokploy-network >/dev/null 2>&1 || true
  rm -rf "$here"
}
trap cleanup EXIT
fail() { echo "FAIL $*"; compose ps -a || true; compose logs --tail 30 || true; exit 1; }
is() { [ "$2" = "$3" ] || fail "$1: expected '$3', got '$2'"; echo "ok   $1"; }

docker network inspect dokploy-network >/dev/null 2>&1 || { docker network create dokploy-network >/dev/null; made_network=1; }
docker run -d --name $registry -p 127.0.0.1:5055:5000 registry:3 >/dev/null
docker buildx create --name $builder --driver docker-container --driver-opt network=host >/dev/null
export BUILDX_BUILDER=$builder IMAGE=localhost:5055/donloft SITE_URL=https://staging.example.com CACHE=1

# "remote" stands in for GitHub, "work" for the workflow's checkout, "server" for Dokploy's.
git clone -q --no-local "$root" "$here/work"
git init -q --bare "$here/remote"
export REMOTE="$here/remote"
cd "$here/work"
git config user.name rehearsal
git config user.email rehearsal@example.com

release() { # COMMIT-MESSAGE: commit what changed, build, move the branch
  [ -z "$(git status --porcelain)" ] || { git add -A; git commit -qm "$1"; }
  commit=$(git rev-parse HEAD)
  deploy/release/images.sh >"$here/images"
  # shellcheck disable=SC2046
  node deploy/release/release.mjs publish "$commit" $(cut -d= -f2 "$here/images") >/dev/null
}
deploy() { # What Dokploy does after a push to the branch it follows.
  if [ -d "$here/server/.git" ]; then git -C "$here/server" fetch -q origin deploy-staging && git -C "$here/server" reset -q --hard FETCH_HEAD
  else git clone -q -b deploy-staging "$REMOTE" "$here/server"; fi
  cp "$here/env" "$here/server/deploy/dokploy/.env"
  compose up -d --build --remove-orphans >"$here/up" 2>&1
}
sql() { compose exec -T db psql -X -q -At -U donloft -d donloft -c "$1"; }
running() { curl -s --max-time 5 $base/health | jq -r '.build // empty' 2>/dev/null || true; }
source_of() { (cd api && sh build-id.sh src migrations package-lock.json); }
wait_for() { # WHAT BUILD
  for _ in $(seq 60); do [ "$(running)" != "$2" ] || break; sleep 1; done
  is "$1" "$(running)" "$2"
}
id_of() { compose ps -q "$1"; }
copies() { compose exec -T backup sh -c 'ls /backups | grep -c "^before-update.*dump$" || true'; }

{
  echo "SITE_HOST=staging.example.com"
  echo "STAGING_USER=ci"
  echo "STAGING_PASSWORD_HASH='$(docker run --rm caddy:2 caddy hash-password --plaintext rehearsal)'"
  echo "POSTGRES_PASSWORD=$(openssl rand -hex 16)"
  echo "DONLOFT_AUTH_MODE=dev"
  echo "DONLOFT_ALLOW_DEV_AUTH=1"
} >"$here/env"
printf 'services:\n  web:\n    ports: ["127.0.0.1:18092:80"]\n' >"$here/port.yml"

# Staging as it is today: built on the server from main, with data in it.
git clone -q --no-local "$root" "$here/server"
cp "$here/env" "$here/server/deploy/dokploy/.env"
(unset BUILDX_BUILDER; compose up -d --build --remove-orphans >"$here/up" 2>&1) || { cat "$here/up"; exit 1; }
first=$(source_of)
wait_for "today's way: built where it runs" "$first"
sql "create table rehearsal (note text); insert into rehearsal values ('from before the switch')"
rm -rf "$here/server"

release "first release"
first_commit=$commit
deploy || { cat "$here/up"; fail "the switch"; }
wait_for "the switch: finished images take over" "$first"
is "the data is still there" "$(sql 'select note from rehearsal')" "from before the switch"
is "nothing is built on the server" "$(grep -c 'build:' "$here/server/deploy/dokploy/docker-compose.yml" || true)" 0
is "the database was saved first" "$(copies)" 1
(cd "$here/server" && "$root/scripts/check-log-limits.sh" "$here/server/deploy/dokploy/docker-compose.yml")
api=$(id_of api) web=$(id_of web) db=$(id_of db)
deploy
is "the same release again changes nothing" "$(id_of api) $(id_of web) $(copies)" "$api $web 1"

echo "create table rehearsal_later (id int);" >api/migrations/9999_rehearsal.sql
echo "// rehearsal" >>api/src/main.ts
before=$(docker system df --format '{{.Size}}' | head -1)
release "an update with a migration"
second=$(source_of) second_commit=$commit
deploy || { cat "$here/up"; fail "the update"; }
wait_for "an update takes over" "$second"
echo "     images on the server before it $before, after it $(docker system df --format '{{.Size}}' | head -1)"
is "only what changed was replaced" "$(id_of web) $(id_of db)" "$web $db"
is "its migration ran" "$(sql "select to_regclass('rehearsal_later') is not null")" t
is "the database was saved before it" "$(copies)" 2
sql "insert into rehearsal values ('from after the update')"

# The backup step cannot finish: the new version must not touch the database. Compose has taken the
# old API away by then, so staging stays down until the release before is put back.
compose exec -T backup mkdir /backups/closed-accounts.new
echo "create table rehearsal_third (id int);" >api/migrations/9999_rehearsal_third.sql
release "an update whose backup fails"
if deploy; then fail "an update went on although its backup failed"; fi
is "without a backup the new version never starts" "$(running)$(sql "select to_regclass('rehearsal_third') is null")" t
is "back names the release before" "$(node deploy/release/release.mjs back)" "$second_commit"
deploy || { cat "$here/up"; fail "going back after a failed backup"; }
wait_for "going back needs no backup, as nothing changed" "$second"
compose exec -T backup rmdir /backups/closed-accounts.new

sed -i '1i if (process.env.PORT) process.exit(1)' api/src/main.ts
release "an update that does not start"
deploy || true
sleep 5
is "a version that does not start answers nothing" "$(running)" ""
node deploy/release/release.mjs back >/dev/null
deploy || { cat "$here/up"; fail "going back"; }
wait_for "going back brings the version before" "$second"
is "with everything in it" "$(sql 'select count(*) from rehearsal')" 2

is "back again goes one release further" "$(node deploy/release/release.mjs back)" "$first_commit"
deploy || { cat "$here/up"; fail "going back twice"; }
wait_for "the older version runs on the newer database" "$first"
is "with everything in it" "$(sql 'select count(*) from rehearsal')" 2

# And with the data as it was, when the update damaged it.
saved=$(compose exec -T backup sh -c "ls /backups/before-update-*-${second_commit:0:12}.dump | head -1")
compose stop api >/dev/null 2>&1
compose exec -T backup backup.sh restore "$saved" >"$here/restore" 2>&1 || { cat "$here/restore"; fail "restore"; }
compose start api >/dev/null 2>&1
wait_for "it also starts on the database from before the update" "$first"
is "with what was in it then" "$(sql "select string_agg(note, ',') from rehearsal") $(sql "select to_regclass('rehearsal_later') is null")" "from before the switch t"
echo "Release rehearsal passed"
