#!/bin/sh
# DonLoft database backups: compressed pg_dump files in /backups, rotated, and proved by restoring.
#
#   backup.sh loop          run forever: a backup every interval, a restore check every week
#   backup.sh once          take one backup now
#   backup.sh check         the weekly check: every checksum, then restore the newest and the oldest
#                           backup into a throwaway database server and compare the contents
#   backup.sh verify [FILE] the same restore for one backup (default: newest)
#   backup.sh restore FILE [--keep-access]
#                           replace the live database with FILE (stop the api first). Access that was
#                           withdrawn after FILE was made is closed again, unless --keep-access.
#                           Accounts that people closed stay closed in every case
#   backup.sh before-update RELEASE
#                           save the database before RELEASE replaces the running one, once for each
#                           release; the newest BACKUP_KEEP_UPDATES (default 5) stay. The new API starts
#                           only after it succeeded (deploy/release/release.mjs)
#   backup.sh fresh         exit 0 when the newest backup is recent and the last restore check did
#                           not fail (health check)
#
# The throwaway server is a second PostgreSQL inside this container, reachable only through a
# socket in its own temporary folder. A check only ever reads from the live database.
#
# Next to each donloft-TIME.dump: .tables (rows and a content fingerprint per table, read from the
# very snapshot that was dumped) and .sha256 (covers both files).
#
# closed-accounts: the IDs of accounts that people closed, refreshed at least every hour. A backup may
# still hold such an account, and the live database that knew better may be lost.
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
CLOSED="$DIR/closed-accounts"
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

# Adds to closed-accounts; an ID never leaves it. Random IDs only, which mean nothing without a backup.
note_closed() {
  [ "$(psql -X -At -c "select to_regclass('public.principal') is not null")" = t ] || return 0
  psql -X -q -At -v ON_ERROR_STOP=1 -c "select id from public.principal where kind = 'person' and status = 'disabled'" >"$CLOSED.new"
  [ ! -f "$CLOSED" ] || cat "$CLOSED" >>"$CLOSED.new"
  sort -u "$CLOSED.new" >"$CLOSED.sorted"
  mv "$CLOSED.sorted" "$CLOSED"
  rm -f "$CLOSED.new"
}

take() {
  note_closed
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

before_update() {
  case "${1:-}" in '' | *[!0-9a-f]*) die "before-update needs the commit of the release" ;; esac
  if [ "$(cat "$DIR/LAST_RELEASE" 2>/dev/null || true)" = "$1" ]; then
    log "release $1 is already here, nothing to save"
    return 0
  fi
  # An assignment, so that a database that does not answer stops the update.
  there=$(psql -X -At -c "select to_regclass('public.schema_migration') is not null")
  if [ "$there" = t ]; then
    note_closed
    out="$DIR/before-update-$(date -u +%Y%m%dT%H%M%SZ)-$(echo "$1" | cut -c1-12).dump"
    dump_to "$out"
    log "wrote $out, the database before release $1 ($(wc -c <"$out") bytes)"
    find "$DIR" -maxdepth 1 -name 'before-update-*.dump' | sort -r | tail -n +"$((${BACKUP_KEEP_UPDATES:-5} + 1))" | while read -r old; do
      rm -f "$old" "$old.tables" "$old.sha256"
      log "removed $old"
    done
  else
    log "a new database, nothing to save"
  fi
  echo "$1" >"$DIR/LAST_RELEASE"
}

checksum() {
  [ -f "$1" ] || die "no such backup: $1"
  [ -f "$1.sha256" ] || die "$1 has no checksum"
  (cd "$(dirname "$1")" && sha256sum --quiet -c "$(basename "$1").sha256") || die "$1 is damaged: checksum differs"
}

# Everything that lets somebody in, one kind a line:
#   kind ~ table ~ row ~ detail ~ open ~ rows ~ how to close it
# A shared-item is one that people reach through a shared folder above it (share_reach is a view).
# `row` names the thing and `detail` how far it goes, so a lower role or a picture taken out of a
# gallery counts too (every open gallery has a detail '/' besides its pictures). `rows` says what a missing row means: `kept` tables never lose one through the
# app, so a row the live database lacks is damage, not a withdrawal; `deleted` ones do.
KINDS=$(cat <<'KINDS'
share~access_grant~id~''~revoked_at is null and (expires_at is null or expires_at > now())~kept~update public.access_grant set revoked_at = now() where id::text in (CLOSING)
shared-item~share_reach~grant_id || '/' || entry_id~''~true~deleted~insert into public.share_cut (scope_id, grant_id, entry_id) select scope_id, grant_id, entry_id from public.share_reach where grant_id || '/' || entry_id in (CLOSING) on conflict do nothing
invitation~access_invite~id~''~revoked_at is null and claimed_at is null and expires_at > now()~kept~update public.access_invite set revoked_at = now() where id::text in (CLOSING)
link~file_link~id~coalesce(version_id::text, 'latest')~revoked_at is null and (expires_at is null or expires_at > now())~kept~update public.file_link set revoked_at = now() where id::text in (CLOSING)
gallery~collection~token~concat(jsonb_array_elements(coalesce(published -> 'pins', '[]') || '[{}]') ->> 'itemId', '/', jsonb_array_elements(coalesce(published -> 'pins', '[]') || '[{}]') ->> 'versionId')~token is not null~deleted~update public.collection c set draft = coalesce(draft, published), published = jsonb_set(published, '{pins}', coalesce((select jsonb_agg(p order by n) from jsonb_array_elements(published -> 'pins') with ordinality x (p, n) where not exists (select 1 from pg_temp.closing k where k.kind = 'gallery' and k.row = c.token and k.detail = (p ->> 'itemId') || '/' || (p ->> 'versionId'))), '[]')) where token in (CLOSING); update public.collection set published = null, token = null, published_at = null where published -> 'pins' = '[]'
file-request~file_request~token~''~token is not null and expires_at > now()~deleted~update public.file_request set token = null where token in (CLOSING)
member~scope_binding~scope_id || '/' || principal_id~unnest((array['viewer', 'editor', 'owner'])[:array_position(array['viewer', 'editor', 'owner'], role)])~status = 'active'~kept~update public.scope_binding m set role = b.role, status = b.status from pg_temp.member_before b where m.scope_id || '/' || m.principal_id = b.row and b.row in (CLOSING)
team-rule~team_settings~scope_id~unnest(array['outside ' || nullif(outside_sharing, 'managers'), 'new viewer' || left(nullif(new_members, 'approve'), 0), 'new editor' || left(nullif(nullif(new_members, 'approve'), 'viewer'), 0)])~true~kept~update public.team_settings set new_members = 'approve', outside_sharing = 'managers' where scope_id::text in (CLOSING)
account~principal~id~''~status = 'active'~kept~update public.principal set status = 'disabled' where id::text in (CLOSING)
session~browser_session~encode(token_digest, 'hex')~''~expires_at > now()~deleted~delete from public.browser_session where encode(token_digest, 'hex') in (CLOSING)
webhook~webhook_endpoint~id~md5(url)~state = 'active'~deleted~update public.webhook_endpoint set state = 'paused' where id::text in (CLOSING)
app~connected_app~scope_id~accesslobby_id~state = 'on'~kept~update public.connected_app set state = 'off' where scope_id::text in (CLOSING)
handoff~file_handoff~id~''~ended_at is null and expires_at > now()~kept~update public.file_handoff set ended_at = now() where id::text in (CLOSING)
media-key~media_key~kid~''~revoked_at is null~kept~update public.media_key set revoked_at = now() where kid in (CLOSING); insert into public.media_withdrawal (key) select 'kr:' || kid from public.media_key where kid in (CLOSING) on conflict do nothing
public-size~media_public~name~''~withdrawn_at is null~kept~update public.media_public set withdrawn_at = now() where name::text in (CLOSING); insert into public.media_withdrawal (key) select 'w:p/' || name from public.media_public where name::text in (CLOSING) on conflict do nothing
KINDS
)
put() { printf '%s\n' "$1"; } # echo would read the backslashes
# each_kind BEFORE AFTER: one psql statement per kind, "BEFORE select kind, row, detail, open, rows AFTER",
# skipping tables that this schema does not have yet.
each_kind() {
  put "$KINDS" | while IFS='~' read -r kind table row detail open rows _; do
    put "select to_regclass('public.$table') is not null as there \\gset"
    put '\if :there'
    put "$1 select * from (select '$kind' as kind, ($row)::text as row, ($detail)::text as detail, ($open) as open, '$rows' as rows from public.$table) t where row is not null and detail is not null $2;"
    put '\endif'
  done
}

# access FILE: what lets somebody in right now, and what no longer does. Read-only.
access() {
  {
    # Backups of one database share the moment its first migration ran; another database differs.
    put "select to_regclass('public.schema_migration') is not null as there \\gset"
    put '\if :there'
    put "copy (select 'database', extract(epoch from applied_at)::text, '', true, 'kept' from public.schema_migration where name = '0001_core.sql') to stdout;"
    put '\endif'
    each_kind 'copy (' ') to stdout'
    put "select to_regclass('public.scope_binding') is not null as there \\gset"
    put '\if :there'
    put "copy (select 'was-member', scope_id || '/' || principal_id, role || ' ' || status, false, 'kept' from public.scope_binding) to stdout;"
    put '\endif'
  } >"$1.sql"
  PGOPTIONS="$PGOPTIONS -c default_transaction_read_only=on" psql -X -q -At -v ON_ERROR_STOP=1 -f "$1.sql" >"$1"
  # Accounts in their waiting time.
  psql -X -q -At -v ON_ERROR_STOP=1 >"$1.closing" <<'SQL'
select to_regclass('public.account_closing') is not null as there \gset
\if :there
copy (select principal_id, requested_at, closes_at from public.account_closing where closed_at is null) to stdout;
\endif
SQL
}

# close_withdrawn BEFORE REPORT KEEP BACK: SQL that runs on a freshly restored database and closes what
# the live database (its `access` file BEFORE) no longer allowed. REPORT gets three lines: what was
# closed, what is open although the live database did not have it, and whether it was the same database.
#   KEEP=t  close nothing, only report.
#   BACK=t  going back to the copy made before a restore. That copy is newer than the live database, so
#           a row the live database lacks was made in between, not deleted.
close_withdrawn() {
  cat <<SQL
create temp table access_before (kind text, row text, detail text, open boolean, rows text);
\\copy pg_temp.access_before from '$1'
create temp table access_after (like access_before);
SQL
  each_kind 'insert into pg_temp.access_after' 'and open'
  cat <<SQL
create temp table member_before as select row, split_part(detail, ' ', 1) as role, split_part(detail, ' ', 2) as status
  from pg_temp.access_before where kind = 'was-member';
create temp table origin as select false as same;
select to_regclass('public.schema_migration') is not null as there \\gset
\\if :there
update pg_temp.origin set same = exists (select 1 from pg_temp.access_before b join public.schema_migration m
  on b.kind = 'database' and m.name = '0001_core.sql' and b.row = extract(epoch from m.applied_at)::text);
\\endif
create temp table opened as
  select a.*, case
      when '$3' = 't' then false
      -- Ending a session costs one sign-in; without a record of who signed out, end them all.
      when a.kind = 'session' and ('$4' = 't' or not o.same) then true
      when not o.same then false
      when '$4' = 't' then b.row is not null and not b.open
      else b.row is not null or a.rows = 'deleted'
    end as closing
  from pg_temp.access_after a cross join pg_temp.origin o
  left join (select kind, row, bool_or(open) as open from pg_temp.access_before group by kind, row) b on b.kind = a.kind and b.row = a.row
  where not exists (select 1 from pg_temp.access_before x where x.kind = a.kind and x.row = a.row and x.detail = a.detail and x.open);
create temp table closing as select * from pg_temp.opened where closing;
SQL
  put "$KINDS" | while IFS='~' read -r kind table _ _ _ _ close; do
    put "select to_regclass('public.$table') is not null as there \\gset"
    put '\if :there'
    put "$close;" | sed "s/CLOSING/select row from pg_temp.closing where kind = '$kind'/g"
    put '\endif'
  done
  cat <<SQL
\\o $2
select coalesce(string_agg(n || ' ' || kind, ', ' order by kind), '') from (select kind, count(distinct row) as n from pg_temp.closing group by kind) t;
select coalesce(string_agg(n || ' ' || kind, ', ' order by kind), '') from (select kind, count(distinct row) as n from pg_temp.opened where not closing group by kind) t;
select same from pg_temp.origin;
\\o
SQL
}

# close_accounts BEFORE REPORT KEEP BACK: SQL that follows close_withdrawn in the same session. Accounts that
# people closed are shut at once; the API deletes what came back of them within a minute of its start
# (closeDueAccounts in api/src/account.ts). Requests to close, and changes of mind, follow the live
# database; on another database, which knows of neither, the wait is at least 7 more days.
close_accounts() {
  put "create temp table closed_account (id uuid);"
  [ ! -s "$CLOSED" ] || put "\\copy pg_temp.closed_account from '$CLOSED'"
  cat <<SQL
create temp table closing_before (principal_id uuid, requested_at timestamptz, closes_at timestamptz);
\\copy pg_temp.closing_before from '$1.closing'
select to_regclass('public.principal') is not null as there \\gset
\\if :there
update public.principal set status = 'disabled' where kind = 'person' and id in (select id from pg_temp.closed_account);
update public.storage_scope s set state = 'closed' from public.scope_binding b
  where b.scope_id = s.id and b.role = 'owner' and s.kind in ('personal', 'application') and b.principal_id in (select id from pg_temp.closed_account);
\\o $2
select count(*) from public.principal where id in (select id from pg_temp.closed_account);
\\o
\\endif
select to_regclass('public.account_closing') is not null as there \\gset
\\if :there
update public.account_closing set closes_at = greatest(closes_at, now() + interval '7 days')
  where closed_at is null and not (select same from pg_temp.origin);
create temp table follow as select same and '$3' <> 't' and '$4' <> 't' as live from pg_temp.origin;
delete from public.account_closing where closed_at is null and (select live from pg_temp.follow)
  and principal_id not in (select principal_id from pg_temp.closing_before);
insert into public.account_closing (principal_id, requested_at, closes_at)
  select c.* from pg_temp.closing_before c join public.principal p on p.id = c.principal_id and p.status = 'active'
  where (select live from pg_temp.follow) on conflict (principal_id) do update set closes_at = excluded.closes_at;
update public.storage_scope s set state = case when c.principal_id is null then 'active' else 'closing' end
  from public.scope_binding b left join public.account_closing c on c.principal_id = b.principal_id
  where b.scope_id = s.id and b.role = 'owner' and s.kind in ('personal', 'application')
    and s.state = case when c.principal_id is null then 'closing' else 'active' end;
\\endif
SQL
}

stop_throwaway() {
  [ ! -f "$WORK/data/postmaster.pid" ] || gosu postgres pg_ctl -D "$WORK/data" -m immediate -w stop >/dev/null 2>&1 || true
  rm -rf "$WORK"
}

# Run a command against the throwaway server; the live server's address is out of its reach.
throwaway() { env -u PGPASSWORD -u PGPORT -u DATABASE_URL PGHOST="$WORK" PGUSER=postgres PGDATABASE=restored "$@"; }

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

  # The closing step of a restore, rehearsed on the throwaway server.
  access "$WORK/live"
  close_withdrawn "$WORK/live" "$WORK/report" f f >"$WORK/close.sql"
  close_accounts "$WORK/live" "$WORK/accounts" f f >>"$WORK/close.sql"
  throwaway psql -X -q -At -v ON_ERROR_STOP=1 --single-transaction -f "$WORK/close.sql" || die "$file: access withdrawn since could not be closed"
  closed=$(sed -n 1p "$WORK/report")
  [ -z "$closed" ] || log "restoring $file would close again what was withdrawn since: $closed"
  unsure=$(sed -n 2p "$WORK/report")
  [ -z "$unsure" ] || log "WARNING restoring $file would open what the live database has no record of: $unsure"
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
  keep=f
  case "${2:-}" in
    '') ;;
    --keep-access) keep=t ;;
    *) die "unknown option: $2" ;;
  esac
  case "$(basename "$file")" in before-restore-*) back=t ;; *) back=f ;; esac
  checksum "$file"
  # A way back, never rotated away. Delete it by hand once the restore is accepted.
  safety="$DIR/before-restore-$(date -u +%Y%m%dT%H%M%SZ).dump"
  dump_to "$safety"
  log "wrote $safety (the database as it was)"
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  note_closed
  access "$tmp/before"
  # Start from an empty schema: tables added by later migrations would otherwise survive and stop
  # the API's next start. One transaction, so a failure leaves the live database as it was, and
  # nobody ever sees withdrawn access open again.
  {
    echo "set lock_timeout = '30s';"
    echo "drop schema public cascade; create schema public authorization pg_database_owner; grant usage on schema public to public;"
  } >"$tmp/restore.sql"
  pg_restore --no-owner --exit-on-error --file=- "$file" >>"$tmp/restore.sql"
  close_withdrawn "$tmp/before" "$tmp/report" "$keep" "$back" >>"$tmp/restore.sql"
  close_accounts "$tmp/before" "$tmp/accounts" "$keep" "$back" >>"$tmp/restore.sql"
  psql -X -q -At -o /dev/null -v ON_ERROR_STOP=1 --single-transaction -f "$tmp/restore.sql"
  log "restored $file into $DB"
  closed=$(sed -n 1p "$tmp/report")
  [ -z "$closed" ] || log "closed again, because it was withdrawn since this backup: $closed"
  accounts=$(cat "$tmp/accounts" 2>/dev/null || echo 0)
  [ "$accounts" = 0 ] || log "accounts that people closed, which stay closed: $accounts. Start the api to delete what came back of them"
  open=$(sed -n 2p "$tmp/report")
  if [ "$(sed -n 3p "$tmp/report")" != t ]; then
    log "WARNING this was another database, so nothing here says what was withdrawn after the backup. Everyone was signed out. Open now: ${open:-nothing}"
  elif [ -n "$open" ] && [ "$back" = t ]; then
    log "open again, as it was before that restore: $open"
  elif [ -n "$open" ]; then
    log "WARNING open now, but not in the database as it was. Review it before starting the api: $open"
  fi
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
  [ ! -f "$DIR/LAST_OFFSITE" ] ||
    [ -n "$(find "$DIR" -maxdepth 1 \( -name 'donloft-*.dump' -o -name 'before-update-*.dump' \) -newer "$DIR/LAST_OFFSITE")" ]
}
offsite_check_due() {
  [ -n "${BACKUP_S3_BUCKET:-}" ] && [ -f "$DIR/LAST_OFFSITE" ] || return 1
  failed="$DIR/OFFSITE_CHECK_FAILED"
  if [ -f "$failed" ]; then older "$failed" 21600; else older "$DIR/LAST_OFFSITE_CHECK" "$((CHECK_INTERVAL - 60))"; fi
}

mkdir -p "$DIR"
case "${1:-loop}" in
  once | check | verify | restore | note-closed | before-update)
    exec 9>"$DIR/.lock"
    flock 9
    ;;
esac
case "${1:-loop}" in
  once) take ;;
  before-update) before_update "${2:-}" ;;
  note-closed) note_closed ;;
  check) check; publish ;;
  verify) verify "${2:-$(newest)}" ;;
  restore) restore "${2:?usage: backup.sh restore FILE [--keep-access]}" "${3:-}" ;;
  fresh) fresh ;;
  loop)
    tick=$((INTERVAL < 3600 ? INTERVAL : 3600))
    sleep "${BACKUP_FIRST_DELAY_SECONDS:-120}"
    while :; do
      # Separate processes: inside `take || ...` the shell would ignore every error in take.
      "$0" note-closed || log "FAILED: the list of closed accounts"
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
