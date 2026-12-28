#!/usr/bin/env bash
# Starts the whole production kit on this computer with made-up keys and a throwaway storage server,
# checks it with the production smoke test, and removes it. It needs Docker and never touches a server.
set -euo pipefail
cd "$(dirname "$0")"
here=$(mktemp -d)
env="$here/env"
compose() { docker compose -p donloft-rehearsal --env-file "$env" -f docker-compose.yml -f rehearsal.yml "$@"; }
made_network=
[ ! -e .env ] || { echo "deploy/production/.env exists; move it away first" >&2; exit 1; }
cleanup() {
  compose down -v --remove-orphans >/dev/null 2>&1 || true
  [ -z "$made_network" ] || docker network rm dokploy-network >/dev/null
  rm -rf "$here" .env release.rehearsal.yml
}
trap cleanup EXIT

sed -E -e "s#^DONLOFT_SECRETS_KEY=\$#DONLOFT_SECRETS_KEY=$(openssl rand -hex 32)#" \
  -e "s#^DONLOFT_MEDIA_SIGNING_SECRET=\$#DONLOFT_MEDIA_SIGNING_SECRET=$(openssl rand -hex 32)#" \
  -e 's#^SITE_HOST=$#SITE_HOST=app.example.com#' -e "s#^POSTGRES_PASSWORD=\$#POSTGRES_PASSWORD=$(openssl rand -hex 16)#" \
  -e 's#^DONLOFT_S3_KEEP_DELETED=1$#DONLOFT_S3_KEEP_DELETED=#' `# the throwaway key may do everything; tested in api/tests/s3.test.ts` \
  -e 's#^DONLOFT_S3_BUCKET=$#DONLOFT_S3_BUCKET=files#' -e 's#^BACKUP_S3_BUCKET=$#BACKUP_S3_BUCKET=backups#' \
  -e 's#^(DONLOFT|BACKUP)_S3_ENDPOINT=$#\1_S3_ENDPOINT=http://storage:7070#' -e 's#^(DONLOFT|BACKUP)_S3_REGION=$#\1_S3_REGION=us-east-1#' \
  -e 's#^(DONLOFT|BACKUP)_S3_ACCESS_KEY_ID=$#\1_S3_ACCESS_KEY_ID=test#' \
  -e 's#^(DONLOFT|BACKUP)_S3_SECRET_ACCESS_KEY=$#\1_S3_SECRET_ACCESS_KEY=testsecret#' .env.example >"$env"
cp "$env" .env # the api reads it too, as Dokploy writes it

# Every required value left empty must stop the deploy.
for name in SITE_HOST POSTGRES_PASSWORD DONLOFT_OIDC_ISSUER DONLOFT_ACCESSLOBBY_API DONLOFT_OIDC_CLIENT_ID DONLOFT_SECRETS_KEY DONLOFT_MEDIA_SIGNING_SECRET \
  {DONLOFT,BACKUP}_S3_{BUCKET,ENDPOINT,REGION,ACCESS_KEY_ID,SECRET_ACCESS_KEY}; do
  sed "s#^$name=.*#$name=#" "$env" >"$here/missing"
  if docker compose --env-file "$here/missing" -f docker-compose.yml config --quiet 2>/dev/null; then
    echo "FAIL an empty $name is accepted"; exit 1
  fi
done
echo "ok   an empty required value stops the deploy"
rendered=$(docker compose --env-file "$env" -f docker-compose.yml config)
! grep -q 'published:' <<<"$rendered" || { echo "FAIL a host port is published"; exit 1; }
grep -q 'DONLOFT_AUTH_MODE: oidc' <<<"$rendered" || { echo "FAIL test sign-in is possible"; exit 1; }
echo "ok   no host port, AccessLobby sign-in only"

if grep -Eq "^export const DRAFT = true|'\[" ../../app/legal/details.ts; then
  if compose build web >"$here/log" 2>&1; then echo "FAIL draft legal pages were built for production"; exit 1; fi
  grep -q 'is still a draft' "$here/log" || { cat "$here/log"; exit 1; }
  echo "ok   draft Terms and Privacy stop the deploy"
  export REFUSE_DRAFT_LEGAL=0
fi

docker network inspect dokploy-network >/dev/null 2>&1 || { docker network create dokploy-network >/dev/null; made_network=1; }
compose up -d --quiet-pull storage
for bucket in files backups; do
  compose run --rm --no-deps -T --entrypoint sh backup -c "RCLONE_CONFIG=/dev/null rclone mkdir ':s3,provider=Other,endpoint=\"http://storage:7070\",access_key_id=test,secret_access_key=testsecret,region=us-east-1:$bucket'"
done
compose up -d --build --wait || { compose logs --tail 40; exit 1; }
compose exec -T api node dist/storage-cli.js check https://app.example.com
# The first backup, its copy and both restore checks take a few seconds.
for _ in $(seq 40); do
  ! curl -s http://127.0.0.1:18090/health/backups | grep -q '"status":"ok"' || break
  sleep 3
done

# Logs: nothing is replaced while it is young; with a limit of 0 days everything is, and the data stays.
running() { docker ps -q --filter label=com.docker.compose.project=donloft-rehearsal | sort; }
young=$(running)
./renew-logs.sh donloft-rehearsal
[ "$(running)" = "$young" ] || { echo "FAIL a young container was replaced"; exit 1; }
compose exec -T db psql -q -U donloft -d donloft -c 'create table rehearsal (id int)'
sleep 2
./renew-logs.sh donloft-rehearsal 0
[ -z "$(comm -12 <(echo "$young") <(running))" ] || { echo "FAIL a log was kept"; exit 1; }
[ "$(wc -l <<<"$young")" = "$(running | wc -l)" ] || { echo "FAIL a container is missing"; compose ps -a; exit 1; }
compose exec -T db psql -q -U donloft -d donloft -c 'select id from rehearsal' >/dev/null || { echo "FAIL the data is gone"; exit 1; }
echo "ok   old logs end, and the data stays"
smoke() { (cd ../.. && scripts/staging-smoke.sh http://127.0.0.1:18090 production) || { compose logs --tail 40; exit 1; }; }
smoke

# The same as a release (deploy/release/release.mjs): finished images, and the database saved first.
node --input-type=module - >release.rehearsal.yml <<'JS'
import { readFileSync } from 'node:fs'
import { render } from '../release/release.mjs'
const part = { api: '1', web: '2', backup: '3' }
const image = (n) => `rehearsal@sha256:${n.repeat(64)}`
let out = render(readFileSync('docker-compose.yml', 'utf8'), { commit: 'a'.repeat(40), api: image('1'), web: image('2'), backup: image('3') }, 'production')
for (const [name, n] of Object.entries(part)) out = out.replaceAll(image(n), `donloft-rehearsal-${name}`)
console.log(out)
JS
released() { docker compose -p donloft-rehearsal --env-file "$env" -f release.rehearsal.yml -f rehearsal.yml "$@"; }
released up -d --remove-orphans --wait api web backup || { released logs --tail 40; exit 1; }
copies() { released exec -T backup sh -c 'ls /backups | grep -c "^before-update.*dump$" || true'; }
[ "$(copies)" = 1 ] || { echo "FAIL the database was not saved before the release"; exit 1; }
released exec -T db psql -q -U donloft -d donloft -c 'select id from rehearsal' >/dev/null || { echo "FAIL the release lost the data"; exit 1; }
echo "ok   a release takes over, with the database saved first"
sleep 1
./renew-logs.sh donloft-rehearsal 0
[ -z "$(docker ps -aq --filter label=com.docker.compose.project=donloft-rehearsal --filter label=com.docker.compose.service=before-update)" ] || { echo "FAIL the finished backup step kept its log"; exit 1; }
smoke
echo "Rehearsal passed"
