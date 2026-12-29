#!/usr/bin/env bash
# Every service in the compose files must limit its log, or one busy container can fill a shared disk.
# Reads the files only; it starts nothing. Usage: check-log-limits.sh [compose file]...
set -euo pipefail
cd "$(dirname "$0")/.."

[ $# -gt 0 ] || set -- deploy/*/docker-compose.yml deploy/scanner.yml deploy/documents.yml
for file in "$@"; do
  # Missing settings stay empty here: this looks at the log limit and nothing else.
  open=$(docker compose --profile '*' -f "$file" config --no-interpolate --no-env-resolution --format json |
    jq -r '.services | to_entries[] | select((.value.logging.options // {}) | (.["max-size"] and .["max-file"]) | not) | .key')
  [ -z "$open" ] || { echo "FAIL $file: no log limit for" $open >&2; exit 1; }
  echo "ok   $file"
done
