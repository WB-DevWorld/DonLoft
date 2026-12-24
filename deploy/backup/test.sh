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
S=00000000-0000-4000-8000-000000000001 F=00000000-0000-4000-8000-000000000002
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
passes "health check" backup.sh fresh

# Access withdrawn after the backup
sql -c "update access_grant set revoked_at = now()" -c "update file_link set revoked_at = now()" -c "delete from browser_session" \
  -c "update access_invite set revoked_at = now()" -c "update collection set published = null, token = null" -c "update file_request set token = null" \
  -c "update scope_binding set status = 'removed' where principal_id = '$B'" -c "update principal set status = 'disabled' where id = '$D'"
before=$(sql -c "select count(*) from access_grant where revoked_at is null")
passes "an older backup still restores" backup.sh verify "$first"
says "would bring back access withdrawn since: 1 account, 1 file-request, 1 gallery, 1 invitation, 1 link, 1 member, 1 session, 1 share"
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
says "is open again: 1 account, 1 file-request, 1 gallery, 1 invitation, 1 link, 1 member, 1 session, 1 share"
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
# A comparison that cannot run is a failed check, not an empty answer
sql -c "alter table file_link rename column revoked_at to gone_at"
refuses "access that cannot be compared fails the check" "revoked_at" backup.sh verify
sql -c "alter table file_link rename column gone_at to revoked_at"

# Rotation
for _ in 1 2 3; do sleep 1; backup.sh once >/dev/null; done
is "only the newest backups are kept" "$(find "$BACKUP_DIR" -name 'donloft-*' | wc -l)" 9
[ -f "$back" ] || fail "rotation removed the copy made before the restore"
echo "All backup tests passed"
