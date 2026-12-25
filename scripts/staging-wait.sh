#!/usr/bin/env bash
# Waits until a deployed DonLoft runs the code of COMMIT and passes scripts/staging-smoke.sh of that
# commit, up to ten minutes. Usage: scripts/staging-wait.sh https://staging.donloft.com COMMIT
set -euo pipefail
base="${1:?base URL}"
commit="${2:?commit}"
root=$(git rev-parse --show-toplevel)
tree=$(mktemp -d)
trap 'git -C "$root" worktree remove --force "$tree" >/dev/null 2>&1 || true' EXIT
git -C "$root" worktree add -q --detach --force "$tree" "$commit"
cd "$tree"
for i in $(seq "${TRIES:-10}"); do
  if scripts/staging-smoke.sh "$base" >/tmp/smoke.txt 2>&1; then cat /tmp/smoke.txt; exit 0; fi
  [ "$i" = "${TRIES:-10}" ] || sleep 60
done
cat /tmp/smoke.txt
exit 1
