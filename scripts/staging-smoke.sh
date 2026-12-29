#!/usr/bin/env bash
# Checks a deployed DonLoft from outside, without any password:
#   1. /health answers 200 with status ok (API and database are up), and the API and the site run
#      the code of this checkout (api/build-id.sh),
#   2. the site itself and /metrics are behind the staging gate (401) and the site sends the tested security policy,
#   3. AccessLobby sign-in is on (the back-channel logout route refuses a fake token with 400;
#      a server on test sign-in answers 404).
#   4. a connected app's request reaches the API, which refuses a fake token (docs/31-apps.md),
#   5. the nightly backup is recent and the weekly restore check passed (/health/backups), and
#      /health/backups/ok says the same as a status alone.
# Production has no gate, so there: the site is open and asks browsers to stay on HTTPS, /metrics does
# not exist, the backups must also have copies off the server, and no log may be older than 90 days. Production is deployed by hand, so
# the version it runs is printed, not compared.
# Usage: scripts/staging-smoke.sh https://staging.donloft.com
#        scripts/staging-smoke.sh https://PRODUCTION production
set -euo pipefail
base="${1:?base URL}"
kind="${2:-staging}"
fail=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected $3, got $2"; fail=1; fi; }

health=$(curl -sS --max-time 20 -o /tmp/health.json -w '%{http_code}' "$base/health" || echo 000)
check "health status" "$health" 200
field() { node -p "JSON.parse(require('fs').readFileSync('/tmp/health.json', 'utf8')).$1" 2>/dev/null || echo "no answer"; }
check "health body" "$(field status)" ok
if [ "$kind" = production ]; then
  echo "     API build $(field build), site build $(curl -sS --max-time 20 "$base/health/site" | head -c 40 || true)"
else
  check "API runs this code" "$(field build)" "$(cd api && sh build-id.sh src migrations package-lock.json)"
  site=$(curl -sS --max-time 20 "$base/health/site" | head -c 40 || true)
  check "site runs this code" "$site" \
    "$(sh api/build-id.sh app components lib public scripts package-lock.json next.config.mjs deploy/staging/Caddyfile)"
fi

root=$(curl -sS --max-time 20 -o /dev/null -D /tmp/gate.headers -w '%{http_code}' "$base/" || echo 000)
metrics=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' "$base/metrics" || echo 000)
if [ "$kind" = production ]; then
  check "site open" "$root" 200
  check "no metrics" "$metrics" 404
  check "HTTPS only" "$(tr -d '\r' < /tmp/gate.headers | grep -ic '^strict-transport-security: max-age=31536000' || true)" 1
  check "search engines allowed" "$(grep -ic '^x-robots-tag' /tmp/gate.headers || true)" 0
else
  check "password gate" "$root" 401
  check "metrics closed to the public" "$metrics" 401
fi
csp=$(curl -sS --max-time 20 -o /dev/null -D - -X POST "$base/auth/backchannel-logout" | tr -d '\r' | grep -i '^content-security-policy:' | cut -d' ' -f2- || true)
want=$(node -e "import('./scripts/csp.mjs').then(m => console.log(m.CSP))")
# With direct storage on, connect-src also names that one address.
csp=$(printf '%s' "$csp" | sed -E "s#(connect-src 'self') https://[a-z0-9.-]+/?;#\1;#")
check "security policy" "$csp" "$want"

logout=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' -X POST \
  -H 'content-type: application/x-www-form-urlencoded' --data 'logout_token=not-a-token' \
  "$base/auth/backchannel-logout" || echo 000)
check "AccessLobby sign-in on" "$logout" 400

app=$(curl -sS --max-time 20 -H 'Authorization: Bearer not-a-token' "$base/v1/scopes" | grep -o app_sign_in_failed || echo "no answer from the API")
check "apps must sign in" "$app" app_sign_in_failed

# The backup container rewrites this every hour; a stale answer means it stopped.
rm -f /tmp/backups.json
curl -sS --max-time 20 -o /tmp/backups.json "$base/health/backups" || true
backups=$(node -e '
  const s = JSON.parse(require("fs").readFileSync("/tmp/backups.json", "utf8"))
  const stale = !(Date.now() - Date.parse(s.at) < 3 * 3600_000)
  console.log(stale ? `stale since ${s.at}` : s.status === "ok" ? "ok" : `${s.status}, last backup ${s.lastBackup || "never"}, last restore check ${s.lastRestoreCheck || "never"}`)
' 2>/dev/null || echo "no answer")
if [ -s /tmp/backups.json ]; then head -c 400 /tmp/backups.json; fi
check "backups restore" "$backups" ok
# The same as a status alone, for a watcher outside GitHub.
watched=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' "$base/health/backups/ok" || echo 000)
check "backups can be watched" "$watched" "$([ "$backups" = ok ] && echo 200 || echo 503)"
if [ "$kind" = production ]; then
  check "backups off the server" "$(node -p 'JSON.parse(require("fs").readFileSync("/tmp/backups.json", "utf8")).offsite' 2>/dev/null || echo "no answer")" ok
  # The privacy notice says up to 90 days. deploy/production/renew-logs.sh notes how old the oldest log is.
  check "logs end within 90 days" "$(node -p '
    const since = JSON.parse(require("fs").readFileSync("/tmp/backups.json", "utf8")).logsSince
    since ? (Date.now() - Date.parse(since) < 90 * 86400_000 ? "yes" : `the oldest is from ${since}`) : "renew-logs.sh has not run"
  ' 2>/dev/null || echo "no answer")" yes
fi

exit $fail
