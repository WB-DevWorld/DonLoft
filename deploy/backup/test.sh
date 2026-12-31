#!/bin/sh
# Proves backup.sh against a real PostgreSQL with DonLoft's own migrations, damage included.
# Everything lives inside one throwaway container:
#   docker build -t donloft-backup deploy/backup
#   docker run --rm -v "$PWD/deploy/backup/test.sh:/test.sh:ro" -v "$PWD/api/migrations:/migrations:ro" \
#     --entrypoint sh donloft-backup /test.sh
set -eu
export PGHOST=/tmp/live PGUSER=donloft PGDATABASE=donloft BACKUP_DIR=/tmp/backups STATUS_DIR=/tmp/status BACKUP_KEEP=3
mkdir -p "$PGHOST" "$STATUS_DIR"
chown postgres "$PGHOST"
gosu postgres initdb -D /tmp/live/data -U donloft -A trust --no-sync >/dev/null
gosu postgres pg_ctl -D /tmp/live/data -l /tmp/live/log -w -o "-c listen_addresses='' -c unix_socket_directories=/tmp/live" start >/dev/null
createdb donloft

sql() { psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }
fail() { echo "FAIL $*"; cat /tmp/out; exit 1; }
passes() { what=$1; shift; "$@" >/tmp/out 2>&1 || fail "$what"; ! grep -q "ERROR" /tmp/out || fail "$what (errors in the output)"; echo "ok   $what"; }
refuses() { what=$1; want=$2; shift 2; ! "$@" >/tmp/out 2>&1 || fail "$what (it passed)"; [ -z "$want" ] || grep -q "$want" /tmp/out || fail "$what (wrong reason)"; echo "ok   $what"; }
says() { grep -q "$1" /tmp/out || fail "expected: $1"; echo "ok   says: $1"; }
is() { [ "$2" = "$3" ] || fail "$1: expected '$3', got '$2'"; echo "ok   $1"; }
newest() { find "$BACKUP_DIR" -name 'donloft-*.dump' | sort | tail -n 1; }
migrate() { sql --single-transaction -f "$1" -c "insert into schema_migration (name) values ('$(basename "$1")')"; }
# Shares, links, invitations, galleries, file requests, sessions, webhooks, members and accounts that work now.
open_now() {
  sql -F ' ' -c "select (select count(*) from access_grant where revoked_at is null), (select count(*) from file_link where revoked_at is null),
    (select count(*) from access_invite where revoked_at is null), (select count(*) from collection where token is not null),
    (select count(*) from file_request where token is not null), (select count(*) from browser_session),
    (select count(*) from webhook_endpoint where state = 'active'), (select count(*) from scope_binding where status = 'active'),
    (select count(*) from principal where status = 'active')"
}
state() { sed 's/.*"status":"\([a-z]*\)".*/\1/' "$STATUS_DIR/backups.json"; }
# One pass of the loop, as in the container: until it has published its status.
loop() {
  rm -f "$STATUS_DIR/backups.json"
  BACKUP_FIRST_DELAY_SECONDS=0 backup.sh loop >/tmp/out 2>&1 &
  for _ in $(seq 300); do [ ! -f "$STATUS_DIR/backups.json" ] || break; sleep 0.1; done
  kill -9 $!
}

sql -c "create table schema_migration (name text primary key, applied_at timestamptz not null default now())"
last=$(find /migrations -name '*.sql' | sort | tail -n 1)
for m in $(find /migrations -name '*.sql' | sort); do [ "$m" = "$last" ] || migrate "$m"; done
A=00000000-0000-4000-8000-00000000000a B=00000000-0000-4000-8000-00000000000b
S=00000000-0000-4000-8000-000000000001 F=00000000-0000-4000-8000-000000000002 W0=00000000-0000-4000-8000-0000000000a0
V=00000000-0000-4000-8000-000000000003 C=00000000-0000-4000-8000-000000000004 D=00000000-0000-4000-8000-00000000000d
sql <<SQL
insert into principal (id, kind, person_ref) values ('$A', 'person', 'ama'), ('$B', 'person', 'kofi'), ('$D', 'person', 'esi');
insert into storage_scope (id, kind, label, owner_ref) values ('$S', 'personal', 'Ama''s files', 'ama');
insert into scope_binding (scope_id, principal_id, role) values ('$S', '$A', 'owner'), ('$S', '$B', 'editor');
insert into entry (scope_id, id, kind, display_name, normalized_name, created_by) values ('$S', '$F', 'file', 'Résumé 履歴.pdf', 'résumé 履歴.pdf', '$A');
insert into content (scope_id, id, byte_length, sha256) values ('$S', '$C', 6, sha256('hello'));
insert into file_version (scope_id, id, file_id, sequence, content_id, created_by) values ('$S', '$V', '$F', 1, '$C', '$A');
update entry set current_version_id = '$V' where id = '$F';
insert into access_grant (scope_id, file_id, version_id, principal_id, role, created_by) values ('$S', '$F', '$V', '$B', 'downloader', '$A');
insert into file_link (scope_id, file_id, kind, token, mode, name, created_by, expires_at) values ('$S', '$F', 'review', 'review-token-0123456789', 'latest', 'x', '$A', now() + interval '1 day');
insert into access_invite (scope_id, file_id, version_id, label, role, token_digest, created_by, expires_at) values ('$S', '$F', '$V', 'x', 'viewer', sha256('i'), '$A', now() + interval '1 day');
insert into collection (scope_id, id, published, token, created_by) values ('$S', '$C', '{}', 'gallery-token-0123456789', '$A');
insert into entry (scope_id, id, kind, display_name, normalized_name, created_by) values ('$S', '$D', 'folder', 'Inbox', 'inbox', '$A');
insert into file_request (scope_id, id, title, folder_id, token, expires_at, created_by) values ('$S', '$C', 'x', '$D', 'request-token-0123456789', now() + interval '1 day', '$A');
insert into browser_session (token_digest, principal_id, issuer, subject, csrf_token, expires_at) values (sha256('s'), '$A', 'i', 's', 'c', now() + interval '1 day');
SQL

refuses "check fails when there is no backup" "no backup to check" backup.sh check
loop
is "the loop takes a backup and proves it" "$(state)" ok
first=$(newest)
says "contents identical"
loop
is "a restart does not take another backup" "$(newest)" "$first"
rm "$BACKUP_DIR/UNREADABLE"
loop
says "restore check passed"
grep -q '"unreadable":0,"offsite":"off"' "$STATUS_DIR/backups.json" || fail "the count of unreadable backups is published"
grep -qE '"freeGiB":[0-9]+\.[0-9]\}$' "$STATUS_DIR/backups.json" || fail "the free disk space is published"
passes "health check" backup.sh fresh

# Access withdrawn after the backup
sql -c "update access_grant set revoked_at = now()" -c "update file_link set revoked_at = now()" -c "delete from browser_session" \
  -c "update access_invite set revoked_at = now()" -c "update collection set published = null, token = null" -c "update file_request set token = null" \
  -c "update scope_binding set status = 'removed' where principal_id = '$B'" -c "update principal set status = 'disabled' where id = '$D'"
before=$(sql -c "select count(*) from access_grant where revoked_at is null")
passes "an older backup still restores" backup.sh verify "$first"
says "would close again what was withdrawn since: 1 account, 1 file-request, 1 gallery, 1 invitation, 1 link, 1 member, 1 session, 1 share"
is "the check changed nothing in the live database" "$(sql -c "select count(*) from access_grant where revoked_at is null")" "$before"
is "the live server has no extra database" "$(sql -c "select count(*) from pg_database where not datistemplate")" 2
is "the throwaway server is gone" "$(find /tmp -maxdepth 1 -name 'donloft-restore-check*')" ""

# Damage
cp -r "$BACKUP_DIR" /tmp/good
reset() { rm -rf "$BACKUP_DIR"; cp -rp /tmp/good "$BACKUP_DIR"; }
reseal() { (cd "$BACKUP_DIR" && sha256sum "$(basename "$first")" "$(basename "$first").tables" >"$first.sha256"); }
# In the rows, near the end. The list of tables at the start grows with the schema, and damage there is caught as unreadable.
printf 'damaged' | dd of="$first" bs=1 seek="$(($(wc -c <"$first") - 100))" conv=notrunc 2>/dev/null
refuses "a changed row is caught" "checksum differs" backup.sh check
refuses "and the container reports unhealthy" "" backup.sh fresh
loop
is "and the public status is failing" "$(state)" failing
reset
truncate -s -500 "$first" && reseal
refuses "a cut-off dump is caught even with a matching checksum" "does not restore" backup.sh check
reset
sed -i 's/^\(entry 2\) .*/\1 12345/' "$first.tables" && reseal
refuses "same row count, different contents is caught" "contents differ" backup.sh check
reset
empty="$BACKUP_DIR/donloft-20200101T000000Z.dump"
: >"$empty" && (cd "$BACKUP_DIR" && sha256sum "$(basename "$empty")" >"$empty.sha256")
refuses "an empty file kept by the old script is caught" "1 of 2 kept backups cannot be read" backup.sh check
reset
rm "$first.sha256"
refuses "a missing checksum is caught" "no checksum" backup.sh check
reset
passes "check passes again on good backups" backup.sh check
passes "and the container is healthy again" backup.sh fresh

# A database that cannot be reached is never recorded as a success
rm -rf "$BACKUP_DIR"
PGHOST=/nowhere loop
is "an unreachable database leaves no success mark" "$(ls "$BACKUP_DIR"/LAST_SUCCESS "$BACKUP_DIR"/*.dump 2>/dev/null || true)" ""
is "and the public status is failing" "$(state)" failing
reset

# Restore for real, over a newer schema
migrate "$last"
sql -c "create table later_feature (id uuid references principal (id))" -c "insert into entry (scope_id, kind, display_name, normalized_name, created_by) values ('$S', 'folder', 'new', 'new', '$A')"
cp "$first" "$BACKUP_DIR/bad.dump" && truncate -s 5000 "$BACKUP_DIR/bad.dump" && (cd "$BACKUP_DIR" && sha256sum bad.dump >bad.dump.sha256)
refuses "a restore that fails" "" backup.sh restore "$BACKUP_DIR/bad.dump"
is "leaves the live database alone" "$(sql -c "select count(*) from entry")" 3
passes "restore an older backup over a newer schema" backup.sh restore "$first"
says "closed again, because it was withdrawn since this backup: 1 account, 1 file-request, 1 gallery, 1 invitation, 1 link, 1 member, 1 session, 1 share"
refuses "nothing is left open for review" "" grep WARNING /tmp/out
is "withdrawn access stays closed" "$(open_now)" "0 0 0 0 0 0 0 1 2"
is "the data is back" "$(sql -c "select display_name from entry where kind = 'file'")" "Résumé 履歴.pdf"
is "later tables are gone" "$(sql -c "select to_regclass('later_feature') is null")" t
migrate "$last"
echo "ok   the missing migration applies again"
passes "a backup of the restored database" backup.sh once
passes "restores too" backup.sh verify
# Request counts hold visitors' addresses and last a minute: they stay out of backups
sql -c "insert into rate_limit (key, count, reset_at) values ('ip:192.0.2.1', 1, now())"
sleep 1
passes "a backup while requests are counted" backup.sh once
passes "still matches when restored" backup.sh verify
is "and holds no visitor addresses" "$(pg_restore -a -f - "$(newest)" | grep -c 192.0.2.1 || true)" 0
back=$(find "$BACKUP_DIR" -name 'before-restore-*.dump' | sort | tail -n 1)
passes "the copy made before the restore works" backup.sh restore "$back"
is "and brings everything back" "$(sql -c "select count(*) from entry")" 3
is "with the access as it was" "$(open_now)" "0 0 0 0 0 0 0 1 2"

# Webhooks send data out, so a deleted one coming back counts too
sql -c "insert into webhook_endpoint (scope_id, url, secret, created_by) values ('$S', 'https://example.com', 's', '$A')"
sleep 1
backup.sh once >/dev/null
sql -c "delete from webhook_endpoint"
passes "a backup with a webhook deleted since" backup.sh verify
says "withdrawn since: 1 webhook"
# An app switched off since comes back too
sql -c "insert into connected_app (scope_id, principal_id, issuer, accesslobby_id, created_by) values ('$S', '$B', 'i', '$C', '$A')"
sleep 1
backup.sh once >/dev/null
sql -c "update connected_app set state = 'off'"
passes "a backup with an app switched off since" backup.sh verify
says "withdrawn since: 1 app"
# So does a file given to an app and stopped since
sql -c "insert into file_handoff (scope_id, file_id, version_id, app_scope_id, created_by, expires_at) values ('$S', '$F', '$V', '$S', '$A', now() + interval '1 day')"
sleep 1
backup.sh once >/dev/null
sql -c "update file_handoff set ended_at = now()"
passes "a restore after a file given to an app was stopped" backup.sh restore "$(newest)"
says "since this backup: 1 handoff"
is "the app does not get the file again" "$(sql -c "select count(*) from file_handoff where ended_at is null")" 0
# An app's media key ended since, and a public photo size withdrawn since, stay ended, here and on the edge
sql -c "insert into provider_account (id, adapter) values ('test', 'disk') on conflict do nothing" \
  -c "insert into media_key (kid, app_scope) values ('app.$S.1', '$S')" \
  -c "insert into media_public (name, scope_id, file_id, rendition_id, variant, media_type, ext, byte_length, sha256, account_id, locator) values ('$W0', '$S', '$F', '$V', 'w320', 'image/webp', 'webp', 1, sha256('x'), 'test', 'public/$W0.webp')"
sleep 1
backup.sh once >/dev/null
sql -c "update media_key set revoked_at = now()" -c "update media_public set withdrawn_at = now()" -c "delete from media_withdrawal"
passes "a restore after a media key ended and a public size was withdrawn" backup.sh restore "$(newest)"
says "since this backup: 1 media-key, 1 public-size"
is "neither works again" "$(sql -F ' ' -c "select (select count(*) from media_key where revoked_at is null), (select count(*) from media_public where withdrawn_at is null)")" "0 0"
is "and the edge is told" "$(sql -c "select string_agg(key, ' ' order by key) from media_withdrawal")" "kr:app.$S.1 w:p/$W0"

# Restores where something changed without being withdrawn altogether
E=00000000-0000-4000-8000-00000000000e W=00000000-0000-4000-8000-00000000000f
sql <<SQL
insert into principal (id, kind, person_ref) values ('$E', 'person', 'yaw');
insert into storage_scope (id, kind, label, owner_ref) values ('$E', 'organization', 'Team', 'org');
insert into team_settings (scope_id, new_members, outside_sharing) values ('$E', 'viewer', 'editors');
insert into scope_binding (scope_id, principal_id, role, status) values ('$E', '$A', 'owner', 'active'), ('$E', '$B', 'editor', 'active'), ('$E', '$E', 'viewer', 'active');
insert into file_version (scope_id, id, file_id, sequence, content_id, created_by) values ('$S', '$W', '$F', 2, '$C', '$A');
update collection set token = 'gallery-token-0123456789', published = '{"title":"t","pins":[{"itemId":"$F","versionId":"$V"},{"itemId":"$D","versionId":"$W"}]}';
insert into file_link (scope_id, file_id, kind, token, mode, version_id, name, created_by) values ('$S', '$F', 'public', 'public-token-0123456789', 'pinned', '$V', 'x', '$A');
insert into access_grant (scope_id, file_id, version_id, principal_id, role, created_by) values ('$S', '$F', '$V', '$E', 'viewer', '$A');
insert into webhook_endpoint (scope_id, url, secret, created_by) values ('$S', 'https://example.com', 's', '$A');
insert into browser_session (token_digest, principal_id, issuer, subject, csrf_token, expires_at) values (sha256('t'), '$A', 'i', 's', 'c', now() + interval '1 day');
SQL
sleep 1
backup.sh once >/dev/null
full=$(newest)
team() { sql -F ' ' -c "select (select string_agg(role || '-' || status, ' ' order by principal_id) from scope_binding where scope_id = '$E'), new_members, outside_sharing from team_settings"; }
passes "a restore with nothing withdrawn since" backup.sh restore "$full"
refuses "closes nothing and warns of nothing" "" grep -E "closed again|WARNING" /tmp/out
is "and everything stays open" "$(open_now)" "1 1 0 1 0 1 1 4 3"
is "with every role" "$(team)" "owner-active editor-active viewer-active viewer editors"
# One role lowered, one raised, one person declined, a stricter rule, one picture taken out, another version published
sql -c "update scope_binding set role = 'viewer' where scope_id = '$E' and principal_id = '$B'" \
  -c "update scope_binding set role = 'editor' where scope_id = '$E' and principal_id = '$E'" \
  -c "update scope_binding set status = 'declined' where scope_id = '$E' and principal_id = '$A'" \
  -c "update team_settings set new_members = 'approve'" \
  -c "update collection set published = jsonb_set(published, '{pins}', '[{\"itemId\":\"$F\",\"versionId\":\"$V\"}]')" \
  -c "update file_link set version_id = '$W' where kind = 'public'"
passes "a restore after access was narrowed" backup.sh restore "$full"
says "since this backup: 1 gallery, 1 link, 2 member, 1 team-rule"
is "roles do not rise again, and a raised one goes back to the backup's" "$(team)" "owner-declined viewer-active viewer-active approve managers"
is "the picture stays out of the gallery" "$(sql -c "select jsonb_array_length(published -> 'pins') from collection")" 1
is "the replaced public version stays closed, the rest open" "$(open_now)" "1 0 0 1 0 1 1 3 3"

# Rows the app never deletes are gone: that is damage, and the reason for the restore
backup.sh restore "$full" --keep-access >/tmp/out 2>&1 || fail "restore and keep access"
is "--keep-access leaves the backup's access open" "$(team) $(open_now)" "owner-active editor-active viewer-active viewer editors 1 1 0 1 0 1 1 4 3"
says "WARNING open now, but not in the database as it was"
sql -c "delete from access_grant where revoked_at is null" -c "update scope_binding set status = 'removed' where scope_id = '$E' and principal_id = '$B'"
passes "a restore after rows were lost" backup.sh restore "$full"
says "since this backup: 1 member"
says "Review it before starting the api: 1 share"
is "brings the lost rows back" "$(sql -c "select count(*) from access_grant where revoked_at is null")" 1
# Undoing a restore: what was made after the backup is newer, not withdrawn
sql -c "insert into access_grant (scope_id, file_id, version_id, principal_id, role, created_by) values ('$S', '$F', '$W', '$E', 'viewer', '$A')" \
  -c "update scope_binding set role = 'owner' where scope_id = '$E' and principal_id = '$E'" -c "delete from webhook_endpoint"
sql -c "insert into webhook_endpoint (scope_id, url, secret, created_by) values ('$S', 'https://example.org', 's', '$A')"
sleep 1
passes "an older backup again" backup.sh restore "$full"
back=$(find "$BACKUP_DIR" -name 'before-restore-*.dump' | sort | tail -n 1)
sql -c "update access_grant set revoked_at = now() where version_id = '$V'"
sleep 1 # the copy made before a restore is named by the second
passes "and back to how it was" backup.sh restore "$back"
says "since this backup: 1 share"
says "as it was before that restore: 1 member, 1 share, 1 webhook"
is "newer access works, what was withdrawn in between does not" "$(open_now) $(team)" "1 1 0 1 0 1 1 3 3 owner-active editor-removed owner-active viewer editors"

# Something taken out of a shared folder since: the folder stays shared, without it
G=00000000-0000-4000-8000-000000000010 H=00000000-0000-4000-8000-000000000011 I=00000000-0000-4000-8000-000000000012
sql <<SQL
insert into entry (scope_id, id, kind, display_name, normalized_name, created_by) values ('$S', '$G', 'folder', 'Shared', 'shared', '$A');
insert into entry (scope_id, id, parent_id, kind, display_name, normalized_name, created_by) values ('$S', '$H', '$G', 'folder', 'Stays', 'stays', '$A'), ('$S', '$I', '$G', 'folder', 'Goes', 'goes', '$A');
insert into access_grant (scope_id, file_id, principal_id, role, created_by) values ('$S', '$G', '$E', 'editor', '$A');
SQL
sleep 1
backup.sh once >/dev/null
is "a shared folder reaches what is in it" "$(sql -c "select count(*) from share_reach")" 2
sql -c "update entry set parent_id = null where id = '$I'"
passes "a restore after something left a shared folder" backup.sh restore "$(newest)"
says "since this backup: 1 shared-item$"
is "it is back in the folder, but not shared again" "$(sql -c "select parent_id = '$G' from entry where id = '$I'") $(sql -c "select string_agg(entry_id::text, ' ') from share_reach")" "t $H"

# A comparison that cannot run is a failed check, not an empty answer
sql -c "alter table file_link rename column revoked_at to gone_at"
refuses "access that cannot be compared fails the check" "revoked_at" backup.sh verify
sql -c "alter table file_link rename column gone_at to revoked_at"

# Accounts that people closed, or were closing, or kept after all
K=00000000-0000-4000-8000-000000000020 L=00000000-0000-4000-8000-000000000021 M=00000000-0000-4000-8000-000000000022
# N and O wait because AccessLobby said that the account there closed, not because they asked
N=00000000-0000-4000-8000-000000000023 O=00000000-0000-4000-8000-000000000024
for x in "$K" "$L" "$M" "$N" "$O"; do
  sql -c "insert into principal (id, kind, person_ref) values ('$x', 'person', '$x')" \
    -c "insert into storage_scope (id, kind, label, owner_ref) values ('$x', 'personal', 'Personal', '$x')" \
    -c "insert into scope_binding (scope_id, principal_id, role) values ('$x', '$x', 'owner')"
done
accounts() { sql -F ' ' -c "select p.status, s.state, coalesce((c.closes_at > now() + interval '6 days')::text, '-') from principal p join storage_scope s on s.id = p.id left join account_closing c on c.principal_id = p.id where p.id in ('$K', '$L', '$M') order by p.id" | paste -sd' '; }
ask() { sql -c "insert into account_closing (principal_id, closes_at) values ('$1', now() + interval '1 day')" -c "update storage_scope set state = 'closing' where id = '$1'"; }
told() { ask "$1"; sql -c "update account_closing set accesslobby_closed_at = now(), confirmed_at = now() where principal_id = '$1'"; }
ask "$M"
told "$N"
sleep 1
backup.sh once >/dev/null
closing=$(newest)
sql -c "update principal set status = 'disabled', person_ref = 'closed' where id = '$K'" -c "update storage_scope set state = 'closed' where id = '$K'"
ask "$L"
told "$O"
sql -c "delete from account_closing where principal_id = '$M'" -c "update storage_scope set state = 'active' where id = '$M'"
passes "a restore after an account closed" backup.sh restore "$closing"
says "stay closed: 2\."
is "it stays closed, a request stays, and a change of mind too" "$(accounts)" "disabled closed - active closing false active active -"
is "whoever waited on AccessLobby's word is open until it is asked again" \
  "$(sql -c "select count(*) filter (where s.state = 'active'), count(c.*) from storage_scope s left join account_closing c on c.principal_id = s.id where s.id in ('$N', '$O')")" "2|0"
passes "a restore that keeps access" backup.sh restore "$closing" --keep-access
is "a request from the backup still needs AccessLobby's word" "$(sql -c "select accesslobby_closed_at is not null from account_closing where principal_id = '$N'")" t
is "still opens no closed account" "$(accounts)" "disabled closed - active active - active closing false"
is "closed accounts are listed next to the backups" "$(paste -sd' ' "$BACKUP_DIR/closed-accounts")" "$D $K"

# On a new server there is no record of what was withdrawn
createdb empty
export PGDATABASE=empty
rm "$BACKUP_DIR"/access-*
refuses "a restore into an empty database asks first" "nothing here says what was withdrawn" backup.sh restore "$full"
passes "restore into an empty database" backup.sh restore "$full" --keep-access
says "WARNING this was another database"
says "Everyone was signed out. Open now: 3 account, 1 gallery, 1 link, 4 member, 1 share, 1 team-rule, 1 webhook"
is "leaves the access of the backup, without sessions" "$(open_now)" "1 1 0 1 0 0 1 4 3"
export PGDATABASE=postgres
dropdb empty
createdb empty
export PGDATABASE=empty
passes "a newer backup into a database that knows nothing" backup.sh restore "$closing" --keep-access
is "the list keeps the account closed, and whoever was closing gets a week" "$(accounts)" "disabled closed - active active - active closing true"
# A backup from before the first migration
sql -c "drop schema public cascade" -c "create schema public" -c "create table t (id int)"
passes "a database without DonLoft's tables is backed up" backup.sh once
passes "and restores" backup.sh restore "$(newest)"
export PGDATABASE=donloft
dropdb empty

# Rotation
for _ in 1 2 3; do sleep 1; backup.sh once >/dev/null; done
is "only the newest backups are kept" "$(find "$BACKUP_DIR" -name 'donloft-*' | wc -l)" 9
[ -f "$back" ] || fail "rotation removed the copy made before the restore"

# Backups made every hour: the newest ones, and the first of each day
hourly=$BACKUP_DIR
export BACKUP_DIR=/tmp/hourly
mkdir "$BACKUP_DIR"
for t in 1224T0100 1224T0200 1225T0100 1225T0200 1226T0100 1226T0200 1226T0300 1226T0400; do touch "$BACKUP_DIR/donloft-2020${t}00Z.dump"; done
BACKUP_KEEP=3 BACKUP_KEEP_DAYS=3 backup.sh once >/dev/null
is "the newest three stay, and the first of each of the newest three days" \
  "$(find "$BACKUP_DIR" -name 'donloft-2020*.dump' | sort | sed 's/.*donloft-2020//; s/00Z.dump//' | paste -sd' ')" "1225T0100 1226T0100 1226T0300 1226T0400"
export BACKUP_DIR=$hourly

# A row that the database refuses is people's data: it must not reach a log
kept=$BACKUP_DIR
export BACKUP_DIR=/tmp/refused
sql <<SQL
create function fits(text) returns boolean language sql immutable as 'select true';
create table picky (words text check (fits(words)));
insert into picky values (E'private-words-0123456789\nprivate-words, line 0244123456');
create or replace function fits(text) returns boolean language sql immutable as 'select false';
SQL
backup.sh once >/dev/null 2>&1
no_row() { ! grep -q "private-words" /tmp/out /tmp/live/log || fail "$1 shows the row"; echo "ok   $1 shows no row"; }
refuses "a backup with a row that does not load" "does not restore" backup.sh verify "$(newest)"
says 'picky'
no_row "the check"
refuses "restoring it" "nothing was changed" backup.sh restore "$(newest)" --keep-access
says 'error 23514 at line'
says 'COPY picky, line 1'
no_row "the restore"
is "and the database is as it was" "$(sql -c 'select count(*) from picky')" 1
# The other direction: a failure without a row still says something
eval "$(sed -n '/^without_rows()/,/^}/p' "$(command -v backup.sh)")"
psql "postgres://x:y@127.0.0.1:1/x" -c 'select 1' 2>/tmp/errors || without_rows /tmp/errors 2>/tmp/out
says 'the connection to the database failed or was refused'
echo 'pg_restore: error: private-words' >/tmp/errors
without_rows /tmp/errors 2>/tmp/out
says 'a reason that is not shown here'
no_row "a reason of another kind"
sql -c "drop table picky; drop function fits(text)"
rm -rf "$BACKUP_DIR"
export BACKUP_DIR=$kept

# Before an update: one copy for each release, kept apart from the nightly ones
old=1111111111111111111111111111111111111111 new=2222222222222222222222222222222222222222
saved() { find "$BACKUP_DIR" -name 'before-update-*.dump' | wc -l; }
passes "a release saves the database first" backup.sh before-update "$old"
is "one copy, and the nightly ones stay" "$(saved) $(find "$BACKUP_DIR" -name 'donloft-*' | wc -l)" "1 9"
passes "the same release again" backup.sh before-update "$old"
is "saves nothing twice" "$(saved)" 1
passes "that copy proves itself" backup.sh verify "$(find "$BACKUP_DIR" -name 'before-update-*.dump')"
refuses "a release without a name" "needs the commit" backup.sh before-update ""
refuses "a database that does not answer stops the update" "" env PGHOST=/nowhere backup.sh before-update "$new"
is "and the release is not marked as saved" "$(cat "$BACKUP_DIR/LAST_RELEASE")" "$old"
sql -c "create table later (id int)"
passes "the next release saves too" backup.sh before-update "$new"
sql -c "create table after_update (id int)"
passes "going back to the data before it" backup.sh restore "$(find "$BACKUP_DIR" -name 'before-update-*-222222222222.dump')"
is "brings back what was there then, and nothing newer" "$(sql -c "select to_regclass('later') is not null, to_regclass('after_update') is null")" "t|t"
for n in 3 4 5 6; do sleep 1; backup.sh before-update "$n$n$n$n" >/dev/null; done
is "the newest five are kept" "$(saved)" 5
createdb fresh
passes "a new, empty database has nothing to save" env PGDATABASE=fresh backup.sh before-update 77
says "nothing to save"
is "so no copy is made" "$(saved)" 5
echo "All backup tests passed"
