#!/bin/sh
# DonLoft database backups: compressed pg_dump files in /backups, rotated, and proved by restoring.
#
#   backup.sh loop          run forever: a backup every interval, a restore check every week
#   backup.sh once          take one backup now
#   backup.sh check         the weekly check: every checksum, then restore the newest and the oldest
#                           backup into a throwaway database server and compare the contents
#   backup.sh verify [FILE] the same restore for one backup (default: newest)
#   backup.sh restore FILE [--keep-access | --close-access]
#                           replace the live database with FILE (stop the api first). Access that was
#                           withdrawn after FILE was made is closed again, also when the database
#                           itself was lost (see access-ID below). When nothing says what was
#                           withdrawn, the restore stops and asks for one of the two:
#                           --keep-access opens everything that FILE has open; --close-access closes
#                           whatever is not known to be still allowed, and leaves owners their files.
#                           Accounts people closed and what staff blocked stay closed in every case, and
#                           identity, money and legal files stay marked, and department folders closed
#   backup.sh record        write down now who may open what (the loop does it every five minutes)
#   backup.sh before-update RELEASE
#                           save the database before RELEASE replaces the running one, once for each
#                           release; the newest BACKUP_KEEP_UPDATES (default 5) stay. The new API starts
#                           only after it succeeded (deploy/release/release.mjs)
#   backup.sh fresh         exit 0 when the newest backup and the record of access are recent and the
#                           last restore check did not fail (health check)
#
# The throwaway server is a second PostgreSQL inside this container, reachable only through a
# socket in its own temporary folder. A check only ever reads from the live database.
#
# Next to each donloft-TIME.dump: .tables (rows and a content fingerprint per table, read from the
# very snapshot that was dumped) and .sha256 (covers both files).
#
# closed-accounts: the IDs of accounts that people closed, refreshed every five minutes. A backup may
# still hold such an account, and the live database that knew better may be lost.
#
# access-ID: for the same reason, what lets somebody in and what no longer does, as of the last few
# minutes. ID is the moment the database was first set up, so a new, empty database never writes over
# the record of the one that was lost. It is as private as the backups: some rows are link addresses.
#
# Connection: PGHOST, PGDATABASE, PGUSER, PGPASSWORD. Settings: BACKUP_INTERVAL_SECONDS
# (default 86400), BACKUP_KEEP (newest dumps kept, default 14), BACKUP_KEEP_DAYS (also the first dump of each
# of the newest days, default 0: for backups made every hour), BACKUP_DIR (default /backups),
# RESTORE_CHECK_INTERVAL_SECONDS (default 604800), RECORD_INTERVAL_SECONDS (default 300), STATUS_DIR (default /status; when the folder
# exists, backups.json there tells the web server how things stand).
# With BACKUP_S3_BUCKET set, the loop also copies every backup off the server (offsite.sh).
set -eu

DIR=${BACKUP_DIR:-/backups}
INTERVAL=${BACKUP_INTERVAL_SECONDS:-86400}
CHECK_INTERVAL=${RESTORE_CHECK_INTERVAL_SECONDS:-604800}
RECORD_INTERVAL=${RECORD_INTERVAL_SECONDS:-300}
KEEP=${BACKUP_KEEP:-14}
KEEP_DAYS=${BACKUP_KEEP_DAYS:-0}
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
  record # after the dump, so that there is always a record that is newer than the newest backup
  log "wrote $out ($(wc -c <"$out") bytes)"
  # Keep the newest $KEEP dumps, and the first of each of the newest $KEEP_DAYS days.
  dumps | awk -v keep="$KEEP" -v days="$KEEP_DAYS" '
    { file[NR] = $0; day[NR] = substr($0, length($0) - 20, 8); first[NR] = day[NR] != day[NR - 1]; n += first[NR]; nth[NR] = n }
    END { for (i = 1; i <= NR - keep; i++) if (!first[i] || nth[i] <= n - days) print file[i] }' | while read -r old; do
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
    out="$DIR/before-update-$(date -u +%Y%m%dT%H%M%SZ)-$(echo "$1" | cut -c1-12).dump"
    dump_to "$out"
    record # as in take: who may open what, no older than the copy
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
# gallery counts too (every open gallery has a detail '/' besides its pictures). Columns that older
# backups lack are read through to_jsonb, which answers null. `rows` says what a missing row means: `kept` tables never lose one through the
# app, so a row the live database lacks is damage, not a withdrawal; `deleted` ones do.
KINDS=$(cat <<'KINDS'
share~access_grant~id~''~revoked_at is null and (expires_at is null or expires_at > now())~kept~update public.access_grant set revoked_at = now() where id::text in (CLOSING)
shared-item~share_reach~grant_id || '/' || entry_id~''~true~deleted~insert into public.share_cut (scope_id, grant_id, entry_id) select scope_id, grant_id, entry_id from public.share_reach where grant_id || '/' || entry_id in (CLOSING) on conflict do nothing
invitation~access_invite~id~''~revoked_at is null and claimed_at is null and expires_at > now()~kept~update public.access_invite set revoked_at = now() where id::text in (CLOSING)
link~file_link~id~coalesce(version_id::text, 'latest') || coalesce(' ' || md5(to_jsonb(file_link) ->> 'password_hash'), '')~revoked_at is null and (expires_at is null or expires_at > now()) and (coalesce((to_jsonb(file_link) ->> 'downloads')::int < (to_jsonb(file_link) ->> 'max_downloads')::int, true) or coalesce((to_jsonb(file_link) ->> 'answers')::boolean, false))~kept~update public.file_link set revoked_at = now() where id::text in (CLOSING)
delivery~delivery~id~'open' || coalesce(' ' || md5(password_hash), '')~revoked_at is null and expires_at > now() and (coalesce(downloads < max_downloads, true) or coalesce((to_jsonb(delivery) ->> 'answers')::boolean, false))~kept~update public.delivery set revoked_at = now() where id::text in (CLOSING)
delivery-file~delivery_item~delivery_id || '/' || position~''~removed_at is null~kept~update public.delivery_item set removed_at = now() where delivery_id || '/' || position in (CLOSING)
client-page~client_page~id~'open' || coalesce(' ' || md5(password_hash), '')~revoked_at is null and expires_at > now()~kept~update public.client_page set revoked_at = now() where id::text in (CLOSING)
client-page-item~client_page_item~page_id || '/' || coalesce(delivery_id, request_id)~''~true~deleted~delete from public.client_page_item where page_id || '/' || coalesce(delivery_id, request_id) in (CLOSING)
page-in-search~public_page~token~''~searchable~deleted~update public.public_page set searchable = false where token in (CLOSING)
page-on-other-sites~public_page~token~embed || ' ' || sites::text~embed <> 'off'~deleted~update public.public_page set embed = 'off', sites = '{}' where token in (CLOSING)
gallery~collection~token~concat(jsonb_array_elements(coalesce(published -> 'pins', '[]') || '[{}]') ->> 'itemId', '/', jsonb_array_elements(coalesce(published -> 'pins', '[]') || '[{}]') ->> 'versionId')~token is not null~deleted~update public.collection c set draft = coalesce(draft, published), published = jsonb_set(published, '{pins}', coalesce((select jsonb_agg(p order by n) from jsonb_array_elements(published -> 'pins') with ordinality x (p, n) where not exists (select 1 from pg_temp.closing k where k.kind = 'gallery' and k.row = c.token and k.detail = (p ->> 'itemId') || '/' || (p ->> 'versionId'))), '[]')) where token in (CLOSING); update public.collection set published = null, token = null, published_at = null where published -> 'pins' = '[]'
file-request~file_request~token~''~token is not null and expires_at > now()~deleted~update public.file_request set token = null where token in (CLOSING)
member~scope_binding~scope_id || '/' || principal_id~unnest((array['viewer', 'editor', 'owner'])[:array_position(array['viewer', 'editor', 'owner'], role)])~status = 'active'~kept~update public.scope_binding m set role = b.role, status = b.status from pg_temp.member_before b where m.scope_id || '/' || m.principal_id = b.row and b.row in (CLOSING)
department-member~department_member~scope_id || '/' || folder_id || '/' || principal_id~unnest((array['viewer', 'editor'])[:array_position(array['viewer', 'editor'], role)])~true~deleted~delete from public.department_member where scope_id || '/' || folder_id || '/' || principal_id in (CLOSING and detail = 'viewer'); update public.department_member set role = 'viewer' where scope_id || '/' || folder_id || '/' || principal_id in (CLOSING)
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

# copy_if TABLE COLUMN QUERY: the rows of QUERY, when this schema has that column.
copy_if() {
  put "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = '$1' and column_name = '$2') as there \\gset"
  put '\if :there'
  put "copy ($3) to stdout;"
  put '\endif'
}

# access FILE: what lets somebody in right now, and what no longer does. Read-only.
access() {
  {
    # One moment for all of it.
    put 'begin isolation level repeatable read read only;'
    # Backups of one database share the moment its first migration ran; another database differs.
    copy_if schema_migration applied_at "select 'database', extract(epoch from applied_at)::text, '', true, 'kept' from public.schema_migration where name = '0001_core.sql'"
    each_kind 'copy (' ') to stdout'
    copy_if scope_binding status "select 'was-member', scope_id || '/' || principal_id, role || ' ' || status, false, 'kept' from public.scope_binding"
    # What staff blocked and what failed the virus check: closed for everyone, whatever else is open.
    copy_if takedown lifted_at "select 'blocked', id, row_to_json(t)::text, false, 'now' from public.takedown t where lifted_at is null"
    copy_if content safety "select 'unsafe', scope_id || '/' || id, coalesce(safety_reason, ''), false, 'now' from public.content where safety = 'blocked'"
    # Identity, money and legal files (docs/sensitive-files.md).
    copy_if entry sensitivity "select 'sensitive', scope_id || '/' || id, sensitivity, false, 'now' from public.entry where sensitivity is not null and state <> 'purged'"
    # Folders that only some members of a team may open (docs/departments.md).
    copy_if department folder_id "select 'department', scope_id || '/' || folder_id, created_by::text, false, 'now' from public.department"
    # Accounts in their waiting time. Not those that wait because AccessLobby said the person's account there
    # closed: the API asks AccessLobby again after a restore, and the days start anew (api/src/standing.ts).
    copy_if account_closing closed_at "select 'account-closing', principal_id, json_build_array(requested_at, closes_at)::text, false, 'now' from public.account_closing where closed_at is null and to_jsonb(account_closing) ->> 'accesslobby_closed_at' is null"
    put 'commit;'
  } >"$1.sql"
  PGOPTIONS="$PGOPTIONS -c default_transaction_read_only=on" psql -X -q -At -v ON_ERROR_STOP=1 -f "$1.sql" >"$1"
}

# Which database an `access` file is about; nothing for one without DonLoft's tables.
origin_of() { awk -F '\t' '$1 == "database" { print $2 }' "$1"; }
# The same for a backup.
origin_in() {
  first=$(pg_restore --data-only --schema=public --table=schema_migration --file=- "$1" | awk -F '\t' '$1 == "0001_core.sql" { print $2 }')
  [ -z "$first" ] || psql -X -q -At -v ON_ERROR_STOP=1 -v first="$first" <<'SQL'
select extract(epoch from :'first'::timestamptz);
SQL
}
# When an access record was written, and when a backup was made (from inside the file; its name may change).
recorded_at() { awk -F '\t' '$1 == "recorded" { print $2 }' "$1"; }
made_at() { TZ=UTC pg_restore --list "$1" | sed -n 's/^; *Archive created at \([0-9-]*\) \([0-9:]*\).*/\1T\2Z/p'; }

# known_closed RECORD ACCESS: rows of RECORD that were closed and are missing from ACCESS, although the
# app never deletes them: the live database is damaged, and the record still knows.
known_closed() {
  [ ! -f "$1" ] || awk -F '\t' 'FNR == NR { seen[$1 FS $2] = 1; next } $4 == "f" && $5 == "kept" && !(($1 FS $2) in seen)' "$2" "$1"
}

# Writes access-ID. Without sign-ins: a restore into another database ends all of them anyway.
record() {
  note_closed
  new="$DIR/.access"
  at=$(now)
  access "$new.live"
  id=$(origin_of "$new.live")
  if [ -n "$id" ]; then
    {
      printf 'recorded\t%s\t\tf\tnow\n' "$at"
      { grep -v '^session' "$new.live"; known_closed "$DIR/access-$id" "$new.live"; } | LC_ALL=C sort
    } >"$new"
    mv "$new" "$DIR/access-$id"
  fi
  rm -f "$new.live" "$new.live.sql"
  now >"$DIR/LAST_RECORD"
}

# close_withdrawn BEFORE REPORT KEEP BACK: SQL that runs on a freshly restored database and closes what
# the live database (its `access` file BEFORE) no longer allowed. REPORT gets three lines: what was
# closed, what is open although the live database did not have it, and whether it was the same database.
#   KEEP=t      close nothing, only report. KEEP=close  close all that the live database does not have,
#               except accounts and owners.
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
      -- Ending a session costs one sign-in; without a record of who signed out, end them all.
      when a.kind = 'session' and not o.same then true
      when '$3' = 't' then false
      when a.kind = 'session' and '$4' = 't' then true
      when not o.same then false
      when '$4' = 't' then b.row is not null and not b.open
      else b.row is not null or a.rows = 'deleted'
    end as closing
  from pg_temp.access_after a cross join pg_temp.origin o
  left join (select kind, row, bool_or(open) as open from pg_temp.access_before group by kind, row) b on b.kind = a.kind and b.row = a.row
  where not exists (select 1 from pg_temp.access_before x where x.kind = a.kind and x.row = a.row and x.detail = a.detail and x.open);
update pg_temp.opened o set closing = true where '$3' = 'close' and kind <> 'account'
  -- DonLoft's own media key opens nothing by itself; without it no picture would show.
  and not (kind = 'media-key' and o.row like 'donloft.%')
  and not (kind = 'member' and exists (select 1 from pg_temp.access_after x where x.kind = 'member' and x.row = o.row and x.detail = 'owner'));
insert into pg_temp.member_before
  select o.row, case when bool_or(detail = 'editor') then 'editor' else 'viewer' end, 'removed' from pg_temp.opened o
  where kind = 'member' and closing and o.row not in (select b.row from pg_temp.member_before b) group by o.row;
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

# ask_first: SQL that stops the restore, with nothing changed, when nobody can say what was withdrawn.
ask_first() {
  cat <<'SQL'
do $$ declare what text; begin
  select string_agg(n || ' ' || kind, ', ' order by kind) into what from (select kind, count(distinct row) as n from pg_temp.opened where not closing group by kind) t;
  if what is not null and not (select same from pg_temp.origin) then
    raise exception 'nothing here says what was withdrawn after this backup was made. It would open: %', what;
  end if;
end $$;
SQL
}

# close_blocked REPORT: SQL that follows close_withdrawn in the same session. What staff blocked since, and
# files that failed the virus check since, are blocked again, with their media addresses.
close_blocked() {
  cat <<SQL
create temp table blocked_again (kind text, scope_id uuid, content_id uuid);
select to_regclass('public.takedown') is not null as there \\gset
\\if :there
with again as (
  insert into public.takedown (id, scope_id, target_kind, target_id, digests, reason, message, created_by, created_at)
  -- Staff who joined after the backup are not in it; the block matters more than the name on it.
  select t.id, t.scope_id, t.target_kind, t.target_id, t.digests, t.reason, t.message,
    (select p.id from public.principal p order by p.id = t.created_by desc, p.created_at, p.id limit 1), t.created_at
  from pg_temp.access_before b cross join lateral json_populate_record(null::public.takedown, case when b.kind = 'blocked' then b.detail::json end) t
  where b.kind = 'blocked' and exists (select 1 from public.storage_scope s where s.id = t.scope_id)
  on conflict do nothing returning id, scope_id, target_kind)
insert into pg_temp.blocked_again select case target_kind when 'workspace' then 'workspace' else 'item' end, scope_id from again;
update public.storage_scope set state = 'suspended' where state = 'active' and id in (select scope_id from pg_temp.blocked_again where kind = 'workspace');
\\endif
select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'content' and column_name = 'safety') as there \\gset
\\if :there
with again as (
  update public.content c set safety = 'blocked', safety_reason = nullif(b.detail, '')
  from pg_temp.access_before b where b.kind = 'unsafe' and b.row = c.scope_id || '/' || c.id and c.safety <> 'blocked' returning c.scope_id, c.id)
insert into pg_temp.blocked_again select 'unsafe-file', scope_id, id from again;
delete from public.scan_job j using pg_temp.blocked_again b where b.kind = 'unsafe-file' and j.scope_id = b.scope_id and j.content_id = b.content_id;
\\endif
select to_regclass('public.media_withdrawal') is not null and to_regclass('public.takedown') is not null as there \\gset
\\if :there
insert into public.media_withdrawal (key)
  select 'w:' || scope_id from pg_temp.blocked_again where kind = 'workspace'
  union
  select 'w:' || r.scope_id || '/' || substring(r.locator from '^renditions/[0-9a-f-]{36}/([0-9a-f-]{36})[.]')
  from public.rendition r join public.content c on c.scope_id = r.scope_id and c.id = r.content_id
  where r.locator ~ '^renditions/[0-9a-f-]{36}/[0-9a-f-]{36}[.]' and (
    exists (select 1 from pg_temp.blocked_again b where b.scope_id = c.scope_id and b.content_id = c.id)
    or exists (select 1 from public.takedown t where t.scope_id = c.scope_id and t.target_kind = 'file' and t.lifted_at is null
      and c.byte_length > 0 and c.sha256 = any (t.digests)))
  on conflict do nothing;
\\endif
\\o $1
select coalesce(string_agg(n || ' ' || kind, ', ' order by kind), '') from (select kind, count(*) as n from pg_temp.blocked_again group by kind) t;
\\o
SQL
}

# mark_sensitive REPORT: SQL that follows close_withdrawn in the same session. What was marked as an identity,
# money or legal document since is marked again, and people keep it for 30 days at most (MAX_SHARE_DAYS in
# api/src/sensitive.ts). A mark taken off since comes back: that shows less, never more.
mark_sensitive() {
  cat <<SQL
create temp table marked_again (scope_id uuid, id uuid);
select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'entry' and column_name = 'sensitivity') as there \\gset
\\if :there
with again as (
  update public.entry e set sensitivity = b.detail from pg_temp.access_before b
  where b.kind = 'sensitive' and b.row = e.scope_id || '/' || e.id and e.sensitivity is null returning e.scope_id, e.id)
insert into pg_temp.marked_again select scope_id, id from again;
create temp table covered as with recursive down as (
  select scope_id, id from public.entry where sensitivity is not null
  union
  select e.scope_id, e.id from down d join public.entry e on e.scope_id = d.scope_id and e.parent_id = d.id) select * from down;
update public.access_grant g set expires_at = now() + interval '30 days' from pg_temp.covered c
  where c.scope_id = g.scope_id and c.id = g.file_id and g.revoked_at is null and (g.expires_at is null or g.expires_at > now() + interval '30 days');
update public.access_invite i set revoked_at = now() from pg_temp.covered c
  where c.scope_id = i.scope_id and c.id = i.file_id and i.revoked_at is null and i.claimed_at is null and i.email is null;
\\endif
\\o $1
select count(*) from pg_temp.marked_again;
\\o
SQL
}

# close_departments REPORT: SQL that follows close_withdrawn in the same session. A folder that became a
# department since is one again, with the members it has now, and colleagues outside it lose what the backup
# still lets them open it with (closeToOthers in api/src/departments.ts). A folder that was inside another one
# at the time moves to the top, where departments are; REPORT gets how many came back, and how many could not
# because the name is taken there. What was only moved into a department since is where the backup has it.
close_departments() {
  cat <<SQL
create temp table departments_again (scope_id uuid, id uuid, done boolean not null default true);
select to_regclass('public.department') is not null as there \\gset
\\if :there
insert into pg_temp.departments_again
  select e.scope_id, e.id from pg_temp.access_before b join public.entry e on b.kind = 'department' and b.row = e.scope_id || '/' || e.id
  where e.kind = 'folder' and e.state <> 'purged' and not exists (select 1 from public.department d where d.scope_id = e.scope_id and d.folder_id = e.id);
do \$\$ declare d record; begin
  for d in select * from pg_temp.departments_again loop
    begin
      update public.entry set parent_id = null where scope_id = d.scope_id and id = d.id and parent_id is not null;
      insert into public.department (scope_id, folder_id, created_by)
        select d.scope_id, d.id, p.id from public.principal p join pg_temp.access_before b on b.kind = 'department' and b.row = d.scope_id || '/' || d.id
        order by p.id::text = b.detail desc, p.created_at, p.id limit 1;
      update public.entry set department_id = null where scope_id = d.scope_id and id = d.id;
    exception when unique_violation then
      update pg_temp.departments_again set done = false where scope_id = d.scope_id and id = d.id;
    end;
  end loop;
end \$\$;
insert into public.department_member (scope_id, folder_id, principal_id, role)
  select a.scope_id, a.id, p.id, case when bool_or(b.detail = 'editor') then 'editor' else 'viewer' end
  from pg_temp.departments_again a join pg_temp.access_before b on b.kind = 'department-member' and b.open and b.row like a.scope_id || '/' || a.id || '/%'
  join public.principal p on p.id::text = split_part(b.row, '/', 3) where a.done group by a.scope_id, a.id, p.id;
create temp table outside_department as
  select a.scope_id, e.id, b.principal_id from pg_temp.departments_again a join public.entry e on e.scope_id = a.scope_id and e.department_id = a.id
  join public.scope_binding b on b.scope_id = a.scope_id and b.role <> 'owner'
  where not exists (select 1 from public.department_member m where m.scope_id = a.scope_id and m.folder_id = a.id and m.principal_id = b.principal_id);
update public.access_grant g set revoked_at = now() from pg_temp.outside_department o
  where g.scope_id = o.scope_id and g.file_id = o.id and g.principal_id = o.principal_id and g.revoked_at is null;
update public.access_invite i set revoked_at = now() from pg_temp.outside_department o
  where i.scope_id = o.scope_id and i.file_id = o.id and i.created_by = o.principal_id and i.revoked_at is null and i.claimed_at is null;
update public.file_link l set revoked_at = now() from pg_temp.outside_department o
  where l.scope_id = o.scope_id and l.file_id = o.id and l.created_by = o.principal_id and l.kind = 'review' and l.revoked_at is null;
do \$\$ begin
  -- A copy from before deliveries has no such table.
  if to_regclass('public.delivery') is not null then
    update public.delivery_item i set removed_at = now() from pg_temp.outside_department o, public.delivery d
      where i.scope_id = o.scope_id and i.file_id = o.id and i.removed_at is null
        and d.scope_id = i.scope_id and d.id = i.delivery_id and d.created_by = o.principal_id;
  end if;
end \$\$;
update public.file_handoff h set ended_at = now() from pg_temp.outside_department o
  where h.scope_id = o.scope_id and h.file_id = o.id and h.created_by = o.principal_id and h.ended_at is null;
\\endif
\\o $1
select count(*) filter (where done), count(*) filter (where not done) from pg_temp.departments_again;
\\o
SQL
}
# say_departments REPORT WORDS
say_departments() {
  again=$(cut -d '|' -f 1 "$1") left=$(cut -d '|' -f 2 "$1")
  [ "$again" = 0 ] || log "$2: $again"
  [ "$left" = 0 ] || log "WARNING open to the whole team, because its name is taken at the top of the workspace, although it is a department now: $left. Make it one again on the Team page"
}

# close_accounts REPORT KEEP BACK: SQL that follows close_withdrawn in the same session. Accounts that
# people closed are shut at once; the API deletes what came back of them within a minute of its start
# (closeDueAccounts in api/src/account.ts). Requests to close, and changes of mind, follow the live
# database; on another database, which knows of neither, the wait is at least 7 more days.
close_accounts() {
  put "create temp table closed_account (id uuid);"
  [ ! -s "$CLOSED" ] || put "\\copy pg_temp.closed_account from '$CLOSED'"
  cat <<SQL
create temp table closing_before as select b.row::uuid as principal_id, (b.detail::json ->> 0)::timestamptz as requested_at,
  (b.detail::json ->> 1)::timestamptz as closes_at from pg_temp.access_before b where b.kind = 'account-closing';
select to_regclass('public.principal') is not null as there \\gset
\\if :there
update public.principal set status = 'disabled' where kind = 'person' and id in (select id from pg_temp.closed_account);
update public.storage_scope s set state = 'closed' from public.scope_binding b
  where b.scope_id = s.id and b.role = 'owner' and s.kind in ('personal', 'application') and b.principal_id in (select id from pg_temp.closed_account);
\\o $1
select count(*) from public.principal where id in (select id from pg_temp.closed_account);
\\o
\\endif
select to_regclass('public.account_closing') is not null as there \\gset
\\if :there
update public.account_closing set closes_at = greatest(closes_at, now() + interval '7 days')
  where closed_at is null and not (select same from pg_temp.origin);
create temp table follow as select same and '$2' <> 't' and '$3' <> 't' as live from pg_temp.origin;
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

# What may be shown of a failed load. The database repeats the row it refused, which is people's data, and
# this output ends in the container's log: only the table, the line, the error's
# code, a lost or refused connection and this script's own refusal go through.
without_rows() {
  shown=$(sed -n -E \
    -e 's/^(psql|pg_restore): error: connection to server .*/the connection to the database failed or was refused/p' \
    -e 's/^(psql:[^ ]*: (error: )?|psql: error: |pg_restore: error: )?(connection to server was lost|server closed the connection unexpectedly).*/the connection to the database was lost/p' \
    -e 's/^psql:[^ ]*: ERROR:  P0001: (nothing here says what was withdrawn .*)/\1/p' \
    -e 's/.*(COPY failed for table "[a-z0-9_]+").*/\1/p' \
    -e 's/.*from (TOC entry [0-9]+); [0-9]+ [0-9]+ ([A-Z ]+ [a-z0-9_]+) .*/\1, \2/p' \
    -e 's/^psql:[^ ]*:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*/error \2 at line \1/p' \
    -e 's/^CONTEXT:  (COPY [a-z0-9_]+, line [0-9]+).*/\1/p' "$1")
  echo "${shown:-the database gave a reason that is not shown here, because it may hold what people wrote}" >&2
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

  throwaway pg_restore --no-owner --exit-on-error -d restored "$file" 2>"$WORK/errors" || { without_rows "$WORK/errors"; die "$file does not restore"; }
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
  close_blocked "$WORK/blocked" >>"$WORK/close.sql"
  mark_sensitive "$WORK/marked" >>"$WORK/close.sql"
  close_departments "$WORK/departments" >>"$WORK/close.sql"
  close_accounts "$WORK/accounts" f f >>"$WORK/close.sql"
  throwaway psql -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose --single-transaction -f "$WORK/close.sql" 2>"$WORK/errors" || {
    without_rows "$WORK/errors"
    die "$file: access withdrawn since could not be closed"
  }
  closed=$(sed -n 1p "$WORK/report")
  blocked=$(cat "$WORK/blocked")
  [ -z "$blocked" ] || log "restoring $file would block again: $blocked"
  [ "$(cat "$WORK/marked")" = 0 ] || log "restoring $file would mark as sensitive again: $(cat "$WORK/marked")"
  say_departments "$WORK/departments" "restoring $file would make departments again"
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
    --close-access) keep=close ;;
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
  # The live database knows best. When it is another one, or lost some rows, the record does.
  id=$(origin_in "$file")
  known="$DIR/access-$id"
  recorded=
  if [ -n "$id" ] && [ -f "$known" ]; then
    if [ "$(origin_of "$tmp/before")" = "$id" ]; then
      known_closed "$known" "$tmp/before" >"$tmp/lost"
      cat "$tmp/lost" >>"$tmp/before"
    elif [ "$(printf '%s\n' "$(made_at "$file")" "$(recorded_at "$known")" | sort | head -n 1)" = "$(made_at "$file")" ]; then
      cp "$known" "$tmp/before"
      recorded=$(recorded_at "$known")
    else
      log "the record of access is from $(recorded_at "$known"), older than this backup, so it does not help"
    fi
  fi
  # Start from an empty schema: tables added by later migrations would otherwise survive and stop
  # the API's next start. One transaction, so a failure leaves the live database as it was, and
  # nobody ever sees withdrawn access open again.
  {
    echo "set lock_timeout = '30s';"
    # The live server would write a refused row to its own log. Only a superuser may turn that off.
    echo "select set_config('log_min_messages', 'fatal', true) from pg_roles where rolname = current_user and rolsuper;"
    echo "drop schema public cascade; create schema public authorization pg_database_owner; grant usage on schema public to public;"
  } >"$tmp/restore.sql"
  pg_restore --no-owner --exit-on-error --file=- "$file" >>"$tmp/restore.sql"
  close_withdrawn "$tmp/before" "$tmp/report" "$keep" "$back" >>"$tmp/restore.sql"
  [ "$keep" != f ] || ask_first >>"$tmp/restore.sql"
  close_blocked "$tmp/blocked" >>"$tmp/restore.sql"
  mark_sensitive "$tmp/marked" >>"$tmp/restore.sql"
  close_departments "$tmp/departments" >>"$tmp/restore.sql"
  close_accounts "$tmp/accounts" "$keep" "$back" >>"$tmp/restore.sql"
  psql -X -q -At -o /dev/null -v ON_ERROR_STOP=1 -v VERBOSITY=verbose --single-transaction -f "$tmp/restore.sql" 2>"$tmp/errors" || {
    without_rows "$tmp/errors"
    ! grep -q 'nothing here says what was withdrawn' "$tmp/errors" ||
      log "NOT restored. Look for a newer record of access first (offsite.sh fetch). Without one, choose: --close-access closes all sharing, which people must then share again; --keep-access opens all of it, withdrawn or not"
    die "nothing was changed"
  }
  log "restored $file into $DB"
  [ -z "$recorded" ] || log "used the record of access from $recorded. Whatever was withdrawn in the minutes after it is not known"
  closed=$(sed -n 1p "$tmp/report")
  [ -z "$closed" ] || log "closed again, because it was withdrawn since this backup: $closed"
  blocked=$(cat "$tmp/blocked")
  [ -z "$blocked" ] || log "blocked again, because staff or the virus check blocked it since this backup: $blocked"
  marked=$(cat "$tmp/marked")
  [ "$marked" = 0 ] || log "marked as sensitive again, because they were since this backup: $marked"
  say_departments "$tmp/departments" "made a department again, because it became one since this backup"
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

fresh() { ! older "$DIR/LAST_SUCCESS" "$((INTERVAL * 2))" && ! older "$DIR/LAST_RECORD" "$((RECORD_INTERVAL + 3600))" && [ ! -f "$DIR/RESTORE_CHECK_FAILED" ]; }

# off, ok, or failing when a copy is late or the last restore from a copy failed.
offsite() {
  if [ -z "${BACKUP_S3_BUCKET:-}" ]; then echo off
  elif older "$DIR/LAST_OFFSITE" "$((INTERVAL * 2))" || older "$DIR/LAST_OFFSITE_CHECK" "$((CHECK_INTERVAL + 86400))" || [ -f "$DIR/OFFSITE_CHECK_FAILED" ]; then echo failing
  else echo ok; fi
}

# Times, counts and pass/fail only: this file is served without a password. freeGiB is the disk that
# holds the backups; Docker keeps images there too, so it says whether the next build has room.
publish() {
  [ -d "$STATUS" ] || return 0
  status=failing
  # A day's grace, so a check that is merely due is not a failure.
  if fresh && ! older "$DIR/LAST_RESTORE_CHECK" "$((CHECK_INTERVAL + 86400))"; then status=ok; fi
  [ "$(offsite)" != failing ] || status=failing
  printf '{"status":"%s","at":"%s","lastBackup":"%s","lastRestoreCheck":"%s","kept":%d,"unreadable":%s,"offsite":"%s","lastOffsite":"%s","logsSince":"%s","freeGiB":%s}\n' "$status" "$(now)" \
    "$(cat "$DIR/LAST_SUCCESS" 2>/dev/null || true)" "$(cat "$DIR/LAST_RESTORE_CHECK" 2>/dev/null || true)" \
    "$(dumps | wc -l)" "$(cat "$DIR/UNREADABLE" 2>/dev/null || echo null)" \
    "$(offsite)" "$(cat "$DIR/LAST_OFFSITE" 2>/dev/null || true)" "$(cat "$DIR/LOGS_SINCE" 2>/dev/null || true)" \
    "$(df -Pk "$DIR" | awk 'NR == 2 { printf "%.1f", $4 / 1048576 }' | grep . || echo null)" >"$STATUS/.backups.json"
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
  once | check | verify | restore | record | before-update)
    exec 9>"$DIR/.lock"
    flock 9
    ;;
esac
case "${1:-loop}" in
  once) take ;;
  record) record ;;
  before-update) before_update "${2:-}" ;;
  check) check; publish ;;
  # After deploy/production/renew-logs.sh wrote LOGS_SINCE.
  publish) publish ;;
  verify) verify "${2:-$(newest)}" ;;
  restore) restore "${2:?usage: backup.sh restore FILE [--keep-access | --close-access]}" "${3:-}" ;;
  fresh) fresh ;;
  loop)
    tick=$((INTERVAL < 3600 ? INTERVAL : 3600))
    sleep "${BACKUP_FIRST_DELAY_SECONDS:-120}"
    while :; do
      # Separate processes: inside `take || ...` the shell would ignore every error in take.
      "$0" record || log "FAILED: the record of who may open what"
      if backup_due; then "$0" once || log "FAILED: backup"; fi
      if check_due; then "$0" check || log "FAILED: restore check"; fi
      if offsite_due; then offsite.sh push || log "FAILED: copy off the server"; fi
      if offsite_check_due; then offsite.sh check || log "FAILED: restore from the copy off the server"; fi
      if [ -n "${BACKUP_S3_BUCKET:-}" ]; then offsite.sh record || log "FAILED: copy of the record of access off the server"; fi
      publish
      # The rest is due once an hour at most; the record goes on in between.
      left=$tick
      while [ "$left" -gt "$RECORD_INTERVAL" ]; do
        sleep "$RECORD_INTERVAL"
        left=$((left - RECORD_INTERVAL))
        "$0" record || log "FAILED: the record of who may open what"
        if [ -n "${BACKUP_S3_BUCKET:-}" ]; then offsite.sh record || log "FAILED: copy of the record of access off the server"; fi
        publish
      done
      sleep "$left"
    done
    ;;
  *) echo "unknown command: $1" >&2; exit 2 ;;
esac
