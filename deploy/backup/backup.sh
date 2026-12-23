#!/bin/sh
# DonLoft database backups: compressed pg_dump files in /backups, rotated, and proved by restoring.
#
#   backup.sh loop          run forever: a backup every interval, a restore check every week
#   backup.sh once          take one backup now
#   backup.sh check         the weekly check: every checksum, then restore the newest and the oldest
#                           backup into a throwaway database server and compare the contents
#   backup.sh verify [FILE] the same restore for one backup (default: newest)
#   backup.sh restore FILE  replace the live database with FILE (stop the api first)
#   backup.sh fresh         exit 0 when the newest backup is recent and the last restore check did
#                           not fail (health check)
#
# The throwaway server is a second PostgreSQL inside this container, reachable only through a
# socket in its own temporary folder. A check only ever reads from the live database.
#
# Next to each donloft-TIME.dump: .tables (rows and a content fingerprint per table, read from the
# very snapshot that was dumped) and .sha256 (covers both files).
#
# Connection: PGHOST, PGDATABASE, PGUSER, PGPASSWORD. Settings: BACKUP_INTERVAL_SECONDS
# (default 86400), BACKUP_KEEP (newest dumps kept, default 14), BACKUP_DIR (default /backups),
# RESTORE_CHECK_INTERVAL_SECONDS (default 604800), STATUS_DIR (default /status; when the folder
# exists, backups.json there tells the web server how things stand).
# With BACKUP_S3_BUCKET set, the loop also copies every backup off the server (offsite.sh).
set -eu

DIR=${BACKUP_DIR:-/backups}
INTERVAL=${BACKUP_INTERVAL_SECONDS:-86400}
CHECK_INTERVAL=${RESTORE_CHECK_INTERVAL_SECONDS:-604800}
KEEP=${BACKUP_KEEP:-14}
STATUS=${STATUS_DIR:-/status}
WORK=/tmp/donloft-restore-check
DB=${PGDATABASE:-donloft}
export PGDATABASE="$DB"
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
log() { echo "$(now) backup: $*"; }
die() { log "$*"; exit 1; }

dumps() { find "$DIR" -maxdepth 1 -name 'donloft-*.dump' | sort; }
newest() { dumps | tail -n 1; }

# True when FILE is missing or was written at least SECONDS ago.
older() { [ ! -f "$1" ] || [ $(($(date +%s) - $(stat -c %Y "$1"))) -ge "$2" ]; }

# One line per table: name, rows, and an order-independent sum of row hashes. Unlogged tables hold
# only short-lived counts and visitors' addresses, so their rows are neither dumped nor compared.
FINGERPRINT="set timezone = 'UTC';
select format('select %L, count(*), coalesce(sum(hashtextextended(t::text, 0)::numeric), 0) from public.%I t', c.relname, c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relpersistence = 'p' order by c.relname collate \"C\" \\gexec"

# dump_to FILE: FILE, FILE.tables and FILE.sha256. FILE appears last, once everything else is good.
dump_to() {
  name=$(basename "$1")
  part="$DIR/.partial"
  rm -rf "$part"
  mkdir -p "$part"
  export DUMP_FILE="$part/$name"
  # pg_dump and the fingerprint read one shared snapshot, so writes in between cannot differ.
  # The lock timeout keeps a waiting migration from blocking the two on each other.
  psql -X -q -At -F ' ' -v ON_ERROR_STOP=1 <<SQL
begin isolation level repeatable read read only;
select pg_export_snapshot() as snapshot \gset
\setenv DUMP_SNAPSHOT :snapshot
\o $DUMP_FILE.tables
$FINGERPRINT
\o
\! pg_dump --snapshot="\$DUMP_SNAPSHOT" --lock-wait-timeout=60s --format=custom --compress=6 --no-owner --no-unlogged-table-data --file="\$DUMP_FILE" || rm -f "\$DUMP_FILE"
commit;
SQL
  [ -s "$DUMP_FILE" ] || die "pg_dump failed"
  pg_restore --list "$DUMP_FILE" >/dev/null
  (cd "$part" && sha256sum "$name" "$name.tables" >"$name.sha256")
  mv "$part/$name.tables" "$part/$name.sha256" "$DIR/"
  mv "$DUMP_FILE" "$1"
  rmdir "$part"
}

take() {
  out="$DIR/donloft-$(date -u +%Y%m%dT%H%M%SZ).dump"
  dump_to "$out"
  now >"$DIR/LAST_SUCCESS"
  log "wrote $out ($(wc -c <"$out") bytes)"
  # Keep the newest $KEEP dumps.
  dumps | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do
    rm -f "$old" "$old.tables" "$old.sha256"
    log "removed $old"
  done
}

checksum() {
  [ -f "$1" ] || die "no such backup: $1"
  [ -f "$1.sha256" ] || die "$1 has no checksum"
  (cd "$(dirname "$1")" && sha256sum --quiet -c "$(basename "$1").sha256") || die "$1 is damaged: checksum differs"
}

# access FILE: everything that lets somebody in right now, one "kind id" line each. Read-only.
# No pipelines here: a query that fails must fail the caller, not shorten the list.
access() {
  : >"$1.raw"
  while IFS='~' read -r kind table key active; do
    [ -n "$(psql -X -At -v ON_ERROR_STOP=1 -c "select to_regclass('public.$table')")" ] || continue
    PGOPTIONS="$PGOPTIONS -c default_transaction_read_only=on" \
      psql -X -At -v ON_ERROR_STOP=1 -c "select '$kind ' || $key from $table where $active" >>"$1.raw"
  done <<'KINDS'
share~access_grant~id~revoked_at is null and (expires_at is null or expires_at > now())
invitation~access_invite~id~revoked_at is null and claimed_at is null and expires_at > now()
link~file_link~id~revoked_at is null and (expires_at is null or expires_at > now())
gallery~collection~token~token is not null
file-request~file_request~token~token is not null and expires_at > now()
member~scope_binding~scope_id || '/' || principal_id~status = 'active'
account~principal~id~status = 'active'
session~browser_session~encode(token_digest, 'hex')~expires_at > now()
webhook~webhook_endpoint~id~state = 'active'
app~connected_app~scope_id || '/' || accesslobby_id~state = 'on'
KINDS
  LC_ALL=C sort "$1.raw" >"$1"
}

# returned BEFORE AFTER: count, per kind, what AFTER lets in and BEFORE does not.
returned() { LC_ALL=C comm -13 "$1" "$2" | cut -d' ' -f1 | uniq -c | awk '{ printf "%s%s %s", sep, $1, $2; sep = ", " }'; }

stop_throwaway() {
  [ ! -f "$WORK/data/postmaster.pid" ] || gosu postgres pg_ctl -D "$WORK/data" -m immediate -w stop >/dev/null 2>&1 || true
  rm -rf "$WORK"
}

# Run a command against the throwaway server; the live server's address is out of its reach.
throwaway() { env -u PGPASSWORD -u PGPORT -u DATABASE_URL PGHOST="$WORK" PGUSER=postgres PGDATABASE=restored "$@"; }
# The same for shell functions of this file.
in_throwaway() { (unset PGPASSWORD PGPORT; export PGHOST="$WORK" PGUSER=postgres PGDATABASE=restored; "$@"); }

verify() {
  file=$1
  [ -n "$file" ] || die "no backup to verify"
  checksum "$file"
  stop_throwaway
  trap stop_throwaway EXIT
  trap 'exit 1' INT TERM
  need=$(($(psql -X -At -c "select pg_database_size(current_database())") / 1024 + 524288))
  [ "$(df -Pk /tmp | awk 'NR == 2 { print $4 }')" -gt "$need" ] || die "not enough free disk for a restore check ($need KB needed)"

  mkdir "$WORK"
  chown postgres "$WORK"
  gosu postgres initdb -D "$WORK/data" -U postgres -A trust --encoding=UTF8 --no-sync >/dev/null
  gosu postgres pg_ctl -D "$WORK/data" -l "$WORK/log" -w start -o "-c listen_addresses='' -c unix_socket_directories=$WORK \
    -c fsync=off -c shared_buffers=32MB -c max_connections=10" >/dev/null 9>&- || { cat "$WORK/log"; die "the throwaway server did not start"; }
  throwaway createdb restored
  [ "$(throwaway psql -X -At -c 'show data_directory')" = "$WORK/data" ] || die "refusing to restore: not the throwaway server"

  throwaway pg_restore --no-owner --exit-on-error -d restored "$file" || die "$file does not restore"
  throwaway psql -X -q -At -F ' ' -v ON_ERROR_STOP=1 >"$WORK/tables" <<SQL
$FINGERPRINT
SQL
  tables=$(wc -l <"$WORK/tables")
  [ "$tables" -gt 0 ] || die "$file restored no tables"
  if [ -f "$file.tables" ]; then
    diff -u "$file.tables" "$WORK/tables" || die "$file: restored contents differ from what was backed up"
    log "verified $file: $tables tables restored, contents identical"
  else
    log "verified $file: $tables tables restored (older backup without fingerprints, contents not compared)"
  fi

  access "$WORK/live"
  in_throwaway access "$WORK/restored-access"
  back=$(returned "$WORK/live" "$WORK/restored-access")
  [ -z "$back" ] || log "WARNING restoring $file would bring back access withdrawn since: $back"
  stop_throwaway
}

check() {
  touch "$DIR/RESTORE_CHECK_FAILED" # until proved otherwise, also when killed half way
  [ -n "$(newest)" ] || die "no backup to check"
  # Up to 21 Dec 2026 a failed dump could be kept as an empty file with a matching checksum.
  unreadable=0
  for f in $(dumps); do
    pg_restore --list "$f" >/dev/null 2>&1 || { log "unreadable: $f ($(wc -c <"$f") bytes)"; unreadable=$((unreadable + 1)); }
  done
  echo "$unreadable" >"$DIR/UNREADABLE"
  [ "$unreadable" = 0 ] || die "$unreadable of $(dumps | wc -l) kept backups cannot be read"
  for f in $(dumps); do checksum "$f"; done
  verify "$(newest)"
  oldest=$(dumps | head -n 1)
  [ "$oldest" = "$(newest)" ] || verify "$oldest"
  now >"$DIR/LAST_RESTORE_CHECK"
  rm -f "$DIR/RESTORE_CHECK_FAILED"
  log "restore check passed ($(dumps | wc -l) backups kept)"
}

restore() {
  file=$1
  checksum "$file"
  # A way back, never rotated away. Delete it by hand once the restore is accepted.
  safety="$DIR/before-restore-$(date -u +%Y%m%dT%H%M%SZ).dump"
  dump_to "$safety"
  log "wrote $safety (the database as it was)"
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  access "$tmp/before"
  # Start from an empty schema: tables added by later migrations would otherwise survive and stop
  # the API's next start. One transaction, so a failure leaves the live database as it was.
  {
    echo "set lock_timeout = '30s';"
    echo "drop schema public cascade; create schema public authorization pg_database_owner; grant usage on schema public to public;"
  } >"$tmp/restore.sql"
  pg_restore --no-owner --exit-on-error --file=- "$file" >>"$tmp/restore.sql"
  psql -X -q -o /dev/null -v ON_ERROR_STOP=1 --single-transaction -f "$tmp/restore.sql"
  access "$tmp/after"
  log "restored $file into $DB"
  back=$(returned "$tmp/before" "$tmp/after")
  [ -z "$back" ] || log "WARNING access withdrawn since this backup is open again: $back"
}

fresh() { ! older "$DIR/LAST_SUCCESS" "$((INTERVAL * 2))" && [ ! -f "$DIR/RESTORE_CHECK_FAILED" ]; }

# off, ok, or failing when a copy is late or the last restore from a copy failed.
offsite() {
  if [ -z "${BACKUP_S3_BUCKET:-}" ]; then echo off
  elif older "$DIR/LAST_OFFSITE" "$((INTERVAL * 2))" || older "$DIR/LAST_OFFSITE_CHECK" "$((CHECK_INTERVAL + 86400))" || [ -f "$DIR/OFFSITE_CHECK_FAILED" ]; then echo failing
  else echo ok; fi
}

# Times, counts and pass/fail only: this file is served without a password.
publish() {
  [ -d "$STATUS" ] || return 0
  status=failing
  # A day's grace, so a check that is merely due is not a failure.
  if fresh && ! older "$DIR/LAST_RESTORE_CHECK" "$((CHECK_INTERVAL + 86400))"; then status=ok; fi
  [ "$(offsite)" != failing ] || status=failing
  printf '{"status":"%s","at":"%s","lastBackup":"%s","lastRestoreCheck":"%s","kept":%d,"unreadable":%s,"offsite":"%s","lastOffsite":"%s"}\n' "$status" "$(now)" \
    "$(cat "$DIR/LAST_SUCCESS" 2>/dev/null || true)" "$(cat "$DIR/LAST_RESTORE_CHECK" 2>/dev/null || true)" \
    "$(dumps | wc -l)" "$(cat "$DIR/UNREADABLE" 2>/dev/null || echo null)" \
    "$(offsite)" "$(cat "$DIR/LAST_OFFSITE" 2>/dev/null || true)" >"$STATUS/.backups.json"
  mv "$STATUS/.backups.json" "$STATUS/backups.json"
}

backup_due() {
  # A restart alone takes no new backup: many deploys in a day would push out the older days.
  older "$DIR/LAST_SUCCESS" "$((INTERVAL - 60))" || [ ! -f "$(newest).tables" ]
}
check_due() {
  failed="$DIR/RESTORE_CHECK_FAILED"
  # Never counted yet: checked by a version that did not read every kept backup.
  [ -f "$DIR/UNREADABLE" ] || [ -f "$failed" ] || return 0
  [ -f "$failed" ] || { older "$DIR/LAST_RESTORE_CHECK" "$((CHECK_INTERVAL - 60))"; return; }
  # After a failure: again with the next backup, or after six hours.
  older "$failed" 21600 || [ -n "$(find "$(newest)" -newer "$failed" 2>/dev/null)" ]
}

offsite_due() {
  [ -n "${BACKUP_S3_BUCKET:-}" ] && [ -n "$(newest)" ] || return 1
  [ ! -f "$DIR/LAST_OFFSITE" ] || [ -n "$(find "$(newest)" -newer "$DIR/LAST_OFFSITE")" ]
}
offsite_check_due() {
  [ -n "${BACKUP_S3_BUCKET:-}" ] && [ -f "$DIR/LAST_OFFSITE" ] || return 1
  failed="$DIR/OFFSITE_CHECK_FAILED"
  if [ -f "$failed" ]; then older "$failed" 21600; else older "$DIR/LAST_OFFSITE_CHECK" "$((CHECK_INTERVAL - 60))"; fi
}

mkdir -p "$DIR"
case "${1:-loop}" in
  once | check | verify | restore)
    exec 9>"$DIR/.lock"
    flock 9
    ;;
esac
case "${1:-loop}" in
  once) take ;;
  check) check; publish ;;
  verify) verify "${2:-$(newest)}" ;;
  restore) restore "${2:?usage: backup.sh restore FILE}" ;;
  fresh) fresh ;;
  loop)
    tick=$((INTERVAL < 3600 ? INTERVAL : 3600))
    sleep "${BACKUP_FIRST_DELAY_SECONDS:-120}"
    while :; do
      # Separate processes: inside `take || ...` the shell would ignore every error in take.
      if backup_due; then "$0" once || log "FAILED: backup"; fi
      if check_due; then "$0" check || log "FAILED: restore check"; fi
      if offsite_due; then offsite.sh push || log "FAILED: copy off the server"; fi
      if offsite_check_due; then offsite.sh check || log "FAILED: restore from the copy off the server"; fi
      publish
      sleep "$tick"
    done
    ;;
  *) echo "unknown command: $1" >&2; exit 2 ;;
esac
