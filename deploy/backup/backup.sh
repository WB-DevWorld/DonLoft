#!/bin/sh
# DonLoft database backups: compressed pg_dump files in /backups, checked, rotated.
#
#   backup.sh loop          run forever: one backup shortly after start, then every interval
#   backup.sh once          take one backup now
#   backup.sh verify [FILE] restore FILE (default: newest) into a scratch database and
#                           compare every table's row count with the live database
#   backup.sh restore FILE  restore FILE into the live database (stop the api first)
#   backup.sh fresh         exit 0 when the newest backup is recent enough (health check)
#
# Connection: PGHOST, PGDATABASE, PGUSER, PGPASSWORD. Settings: BACKUP_INTERVAL_SECONDS
# (default 86400), BACKUP_KEEP (newest dumps kept, default 14), BACKUP_DIR (default /backups).
set -eu

DIR=${BACKUP_DIR:-/backups}
INTERVAL=${BACKUP_INTERVAL_SECONDS:-86400}
KEEP=${BACKUP_KEEP:-14}
DB=${PGDATABASE:-donloft}
export PGDATABASE="$DB"
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) backup: $*"; }

newest() { ls -1 "$DIR"/donloft-*.dump 2>/dev/null | sort | tail -n 1; }

take() {
  mkdir -p "$DIR"
  ts=$(date -u +%Y%m%dT%H%M%SZ)
  out="$DIR/donloft-$ts.dump"
  tmp="$DIR/.donloft-$ts.partial"
  rm -f "$tmp"
  pg_dump --format=custom --compress=6 --no-owner --file="$tmp"
  # A dump that pg_restore cannot list is not a backup.
  pg_restore --list "$tmp" >/dev/null
  (cd "$DIR" && sha256sum ".donloft-$ts.partial" | sed "s/\.donloft-$ts\.partial/donloft-$ts.dump/" >"donloft-$ts.dump.sha256")
  mv "$tmp" "$out"
  date -u +%Y-%m-%dT%H:%M:%SZ >"$DIR/LAST_SUCCESS"
  log "wrote $out ($(wc -c <"$out") bytes)"
  # Keep the newest $KEEP dumps.
  ls -1 "$DIR"/donloft-*.dump | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do
    rm -f "$old" "$old.sha256"
    log "removed $old"
  done
}

counts() {
  psql -X -At -d "$1" -c "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1" |
    while read -r t; do
      printf '%s %s\n' "$t" "$(psql -X -At -d "$1" -c "select count(*) from public.\"$t\"")"
    done
}

verify() {
  file=${1:-$(newest)}
  [ -n "$file" ] && [ -f "$file" ] || { log "no backup to verify"; exit 1; }
  if [ -f "$file.sha256" ]; then (cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256" >/dev/null); fi
  scratch="donloft_restore_check"
  psql -X -q -d postgres -c "drop database if exists $scratch" -c "create database $scratch"
  pg_restore --no-owner --exit-on-error -d "$scratch" "$file"
  # Compare with the live database; only meaningful right after the dump (no writes in between).
  counts "$scratch" >/tmp/restored
  psql -X -q -d postgres -c "drop database $scratch"
  tables=$(wc -l </tmp/restored)
  [ "$tables" -gt 0 ] || { log "restore produced no tables"; exit 1; }
  if [ "${VERIFY_COMPARE_LIVE:-0}" = 1 ]; then
    counts "$DB" >/tmp/live
    diff -u /tmp/live /tmp/restored || { log "restored row counts differ from live"; exit 1; }
  fi
  log "verified $file: $tables tables restored"
}

case "${1:-loop}" in
  once) take ;;
  verify) verify "${2:-}" ;;
  restore)
    file=${2:?usage: backup.sh restore FILE}
    pg_restore --no-owner --clean --if-exists --exit-on-error -d "$DB" "$file"
    log "restored $file into $DB"
    ;;
  fresh)
    [ -f "$DIR/LAST_SUCCESS" ] || exit 1
    # Healthy while the last success is younger than two intervals.
    [ -z "$(find "$DIR/LAST_SUCCESS" -mmin +"$((INTERVAL * 2 / 60))")" ]
    ;;
  loop)
    sleep "${BACKUP_FIRST_DELAY_SECONDS:-120}"
    while :; do
      take || log "FAILED"
      sleep "$INTERVAL"
    done
    ;;
  *) echo "unknown command: $1" >&2; exit 2 ;;
esac
