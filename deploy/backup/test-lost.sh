#!/bin/sh
# Proves that access withdrawn after a backup stays closed when the database itself is lost, for every
# way of sharing. Runs like test.sh, beside it:
#   docker run --rm -v "$PWD/deploy/backup/test-lost.sh:/test.sh:ro" -v "$PWD/api/migrations:/migrations:ro" \
#     --entrypoint sh donloft-backup /test.sh
set -eu
export PGHOST=/tmp/live PGUSER=donloft PGDATABASE=donloft BACKUP_DIR=/tmp/backups STATUS_DIR=/tmp/status
mkdir -p "$PGHOST" "$STATUS_DIR"
chown postgres "$PGHOST"
gosu postgres initdb -D /tmp/live/data -U donloft -A trust --no-sync >/dev/null
gosu postgres pg_ctl -D /tmp/live/data -l /tmp/live/log -w -o "-c listen_addresses='' -c unix_socket_directories=/tmp/live" start >/dev/null
createdb donloft

sql() { psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }
fail() { echo "FAIL $*"; cat /tmp/out; exit 1; }
passes() { what=$1; shift; "$@" >/tmp/out 2>&1 || fail "$what"; ! grep -q "ERROR" /tmp/out || fail "$what (errors in the output)"; echo "ok   $what"; }
refuses() { what=$1; want=$2; shift 2; ! "$@" >/tmp/out 2>&1 || fail "$what (it passed)"; [ -z "$want" ] || grep -q "$want" /tmp/out || fail "$what (wrong reason)"; echo "ok   $what"; }
says() { grep -q -- "$1" /tmp/out || fail "expected: $1"; echo "ok   says: $1"; }
is() { [ "$2" = "$3" ] || fail "$1: expected '$3', got '$2'"; echo "ok   $1"; }
newest() { find "$BACKUP_DIR" -name 'donloft-*.dump' | sort | tail -n 1; }
# The database is gone, and the API made a new one with its own tables before anyone could restore.
lose() {
  PGDATABASE=postgres dropdb donloft
  PGDATABASE=postgres createdb donloft
  sql -c "create table schema_migration (name text primary key, applied_at timestamptz not null default now())" \
    -c "insert into schema_migration (name) values ('0001_core.sql')"
}
# Everything that lets somebody in, by kind. A number is what is open.
open_now() {
  sql -F ' ' <<SQL
select 'share', count(*) from access_grant where revoked_at is null;
select 'folder-item', count(*) from share_reach;
select 'invitation', count(*) from access_invite where revoked_at is null;
select 'link', count(*) from file_link where kind = 'review' and revoked_at is null;
select 'page', count(*) from file_link where kind = 'public' and revoked_at is null;
select 'delivery', count(*) from delivery where revoked_at is null;
select 'delivered-file', count(*) from delivery_item where removed_at is null;
select 'client-page', count(*) from client_page where revoked_at is null;
select 'on-client-page', count(*) from client_page_item;
select 'found', count(*) from public_page where searchable;
select 'embedded', count(*) from public_page where embed <> 'off';
select 'gallery', count(*) from collection where token is not null;
select 'request', count(*) from file_request where token is not null;
select 'member', count(*) from scope_binding where status = 'active' and role <> 'owner';
select 'app', count(*) from connected_app where state = 'on';
select 'handoff', count(*) from file_handoff where ended_at is null;
select 'webhook', count(*) from webhook_endpoint where state = 'active';
select 'media-key', count(*) from media_key where revoked_at is null and app_scope is not null;
select 'public-size', count(*) from media_public where withdrawn_at is null;
select 'session', count(*) from browser_session;
select 'unblocked', count(*) from storage_scope s where state = 'active' and not exists (select 1 from takedown t where t.scope_id = s.id and t.target_kind = 'workspace' and t.lifted_at is null);
select 'unblocked-file', 1 - count(*) from takedown where target_kind = 'file' and lifted_at is null;
select 'safe', count(*) from content where safety <> 'blocked';
select 'unmarked', count(*) from entry where sensitivity is null;
select 'endless', count(*) from access_grant where revoked_at is null and expires_at is null;
select 'in-department', count(*) from department_member;
select 'editing-there', count(*) from department_member where role = 'editor';
select 'open-to-team', count(*) from entry where scope_id = '$T' and department_id is null;
SQL
}
line() { open_now | paste -sd, | sed 's/,/, /g'; }

sql -c "create table schema_migration (name text primary key, applied_at timestamptz not null default now())"
for m in $(find /migrations -name '*.sql' | sort); do
  sql --single-transaction -f "$m" -c "insert into schema_migration (name) values ('$(basename "$m")')"
done
id() { printf '00000000-0000-4000-8000-0000000000%s' "$1"; }
A=$(id 0a) B=$(id 0b) E=$(id 0e) P=$(id 0c) S=$(id 01) T=$(id 02) X=$(id 03) F=$(id 11) V=$(id 12) G=$(id 13) H=$(id 14) I=$(id 15) C=$(id 21) C2=$(id 22) W=$(id 31) D=$(id 41) O=$(id 42) OI=$(id 43)
sql <<SQL
insert into principal (id, kind, person_ref) values ('$A', 'person', 'ama'), ('$B', 'person', 'kofi'), ('$E', 'person', 'esi');
insert into principal (id, kind) values ('$P', 'workload');
insert into storage_scope (id, kind, label, owner_ref) values ('$S', 'personal', 'Ama', 'ama'), ('$T', 'organization', 'Team', 'org'), ('$X', 'application', 'App', 'app');
insert into scope_binding (scope_id, principal_id, role) values ('$S', '$A', 'owner'), ('$T', '$A', 'owner'), ('$T', '$B', 'editor'), ('$T', '$E', 'viewer'), ('$X', '$A', 'owner');
insert into entry (scope_id, id, kind, display_name, normalized_name, created_by) values ('$S', '$F', 'file', 'a.pdf', 'a.pdf', '$A'), ('$S', '$G', 'folder', 'Shared', 'shared', '$A');
insert into entry (scope_id, id, parent_id, kind, display_name, normalized_name, created_by) values ('$S', '$H', '$G', 'folder', 'Stays', 'stays', '$A'), ('$S', '$I', '$G', 'folder', 'Goes', 'goes', '$A');
insert into entry (scope_id, id, kind, display_name, normalized_name, created_by) values ('$T', '$D', 'folder', 'Finance', 'finance', '$A'), ('$T', '$O', 'folder', 'Sales', 'sales', '$A');
insert into entry (scope_id, id, parent_id, kind, display_name, normalized_name, created_by) values ('$T', '$OI', '$O', 'folder', 'Offers', 'offers', '$A');
insert into department (scope_id, folder_id, created_by) values ('$T', '$D', '$A');
insert into department_member (scope_id, folder_id, principal_id, role) values ('$T', '$D', '$B', 'viewer'), ('$T', '$D', '$E', 'editor');
update entry set department_id = null where id = '$D';
insert into access_grant (scope_id, file_id, principal_id, role, created_by) values ('$T', '$OI', '$E', 'editor', '$A');
insert into content (scope_id, id, byte_length, sha256) values ('$S', '$C', 6, sha256('hello')), ('$S', '$C2', 7, sha256('virus'));
insert into file_version (scope_id, id, file_id, sequence, content_id, created_by) values ('$S', '$V', '$F', 1, '$C', '$A');
insert into access_grant (scope_id, file_id, version_id, principal_id, role, created_by) values ('$S', '$F', '$V', '$B', 'downloader', '$A');
insert into access_grant (scope_id, file_id, principal_id, role, created_by) values ('$S', '$G', '$E', 'editor', '$A');
insert into file_link (scope_id, file_id, kind, token, mode, name, created_by, expires_at) values ('$S', '$F', 'review', 'review-token-ended-1', 'latest', 'x', '$A', now() + interval '1 day');
insert into file_link (scope_id, file_id, kind, token, mode, name, created_by, expires_at) values ('$S', '$F', 'review', 'review-token-locked-1', 'latest', 'x', '$A', now() + interval '1 day');
insert into file_link (scope_id, file_id, kind, token, mode, name, created_by, expires_at, max_downloads) values ('$S', '$F', 'review', 'review-token-used-01', 'latest', 'x', '$A', now() + interval '1 day', 1);
insert into file_link (scope_id, file_id, kind, token, mode, version_id, name, created_by) values ('$S', '$F', 'public', 'public-token-0123456', 'pinned', '$V', 'x', '$A');
insert into delivery (scope_id, id, token, title, created_by, expires_at) select '$S', ('00000000-0000-4000-8000-00000000005' || n)::uuid, 'delivery-token-000' || n, 'x', '$A', now() + interval '1 day' from generate_series(1, 4) n;
insert into delivery_item (scope_id, delivery_id, position, file_id, version_id, name) select '$S', id, 0, '$F', '$V', 'a.pdf' from delivery;
-- Used up, but it still takes answers: withdrawing it has to hold as well.
insert into file_link (scope_id, file_id, kind, token, mode, name, created_by, expires_at, max_downloads, downloads, answers) values ('$S', '$F', 'review', 'review-token-asked-01', 'latest', 'x', '$A', now() + interval '1 day', 1, 1, true);
insert into client_page (scope_id, id, token, name, sender, created_by, expires_at) select '$S', ('00000000-0000-4000-8000-00000000006' || n)::uuid, 'client-page-token-' || n, 'x', 'x', '$A', now() + interval '1 day' from generate_series(1, 4) n;
insert into client_page_item (scope_id, page_id, delivery_id) select '$S', p.id, d.id from client_page p, delivery d where d.token = 'delivery-token-0004';
insert into public_page (token, scope_id, searchable, embed) values ('public-token-0123456', '$S', true, 'anywhere');
insert into access_invite (scope_id, file_id, version_id, label, role, token_digest, created_by, expires_at) values ('$S', '$F', '$V', 'x', 'viewer', sha256('i'), '$A', now() + interval '1 day');
insert into collection (scope_id, id, published, token, created_by) values ('$S', '$C', '{}', 'gallery-token-012345', '$A');
insert into file_request (scope_id, id, title, folder_id, token, expires_at, created_by) values ('$S', '$C', 'x', '$G', 'request-token-012345', now() + interval '1 day', '$A');
insert into browser_session (token_digest, principal_id, issuer, subject, csrf_token, expires_at) values (sha256('s'), '$A', 'i', 's', 'c', now() + interval '1 day');
insert into connected_app (scope_id, principal_id, issuer, accesslobby_id, created_by) values ('$X', '$P', 'i', '$X', '$A');
insert into file_handoff (scope_id, file_id, version_id, app_scope_id, created_by, expires_at) values ('$S', '$F', '$V', '$X', '$A', now() + interval '1 day');
insert into webhook_endpoint (scope_id, url, secret, created_by) values ('$S', 'https://example.com', 's', '$A');
insert into media_key (kid, app_scope) values ('app.$X.1', '$X'), ('donloft.1', null);
insert into provider_account (id, adapter) values ('test', 'disk') on conflict do nothing;
insert into media_public (name, scope_id, file_id, rendition_id, variant, media_type, ext, byte_length, sha256, account_id, locator) values ('$W', '$S', '$F', '$V', 'w320', 'image/webp', 'webp', 1, sha256('x'), 'test', 'public/$W.webp');
SQL
passes "a backup with every way of sharing open" backup.sh once
first=$(newest)
all=$(line)
echo "     $all"
withdraw() {
  sql <<SQL
update access_grant set revoked_at = now() where version_id is not null;
update entry set parent_id = null where id = '$I';
update access_invite set revoked_at = now();
update file_link set revoked_at = now() where token in ('review-token-ended-1', 'review-token-asked-01');
update file_link set password_hash = 'scrypt\$x\$y', pass_key = 'new' where token = 'review-token-locked-1';
update file_link set downloads = 1 where token = 'review-token-used-01';
update delivery set revoked_at = now() where token = 'delivery-token-0001';
update delivery set password_hash = 'scrypt\$x\$y', pass_key = 'new' where token = 'delivery-token-0002';
update delivery_item set removed_at = now() where delivery_id = (select id from delivery where token = 'delivery-token-0003');
update client_page set revoked_at = now() where token = 'client-page-token-1';
update client_page set password_hash = 'scrypt\$x\$y', pass_key = 'new' where token = 'client-page-token-2';
delete from client_page_item where page_id = (select id from client_page where token = 'client-page-token-3');
update public_page set searchable = false, embed = 'off';
update collection set published = null, token = null;
update file_request set token = null;
update scope_binding set status = 'removed' where principal_id = '$B';
update connected_app set state = 'off';
update file_handoff set ended_at = now();
delete from webhook_endpoint;
update media_key set revoked_at = now() where app_scope is not null;
update media_public set withdrawn_at = now();
insert into takedown (scope_id, target_kind, target_id, digests, reason, message, created_by)
  values ('$S', 'file', '$F', array[sha256('hello')], 'scam', 'Say "why",	tab
and line \\ slash', '$A'), ('$T', 'workspace', '$T', '{}', 'other', 'x', '$A');
update storage_scope set state = 'suspended' where id = '$T';
update content set safety = 'blocked', safety_reason = 'malware' where id = '$C2';
update entry set sensitivity = 'legal' where id = '$G';
update access_grant set expires_at = now() + interval '30 days' where version_id is null;
delete from department_member where principal_id = '$B';
update department_member set role = 'viewer';
insert into department (scope_id, folder_id, created_by) values ('$T', '$O', '$A');
update entry set department_id = null where id = '$O';
update access_grant set revoked_at = now() where scope_id = '$T';
SQL
}
closed="share 1, folder-item 1, invitation 0, link 0, page 1, delivery 2, delivered-file 3, client-page 2, on-client-page 3, found 0, embedded 0, gallery 0, request 0, member 1, app 0, handoff 0, webhook 0, media-key 0, public-size 0, session 0, unblocked 2, unblocked-file 0, safe 1, unmarked 6, endless 0, in-department 1, editing-there 0, open-to-team 0"

# Blocks by staff, the virus check, marks and new departments stay even with --keep-access, so they are lifted first.
again() {
  sql -c "delete from takedown" -c "update content set safety = 'clean'" -c "update entry set sensitivity = null" -c "delete from media_withdrawal" \
    -c "delete from department where folder_id = '$O'" -c "update entry set department_id = null where id = '$O'"
  passes "back to the start" backup.sh restore "$first" --keep-access
  is "with everything open" "$(line | sed 's/session ./session/')" "$(echo "$all" | sed 's/session ./session/')"
}

# The database is still there
withdraw
passes "a restore over the live database" backup.sh restore "$first"
is "nothing that was withdrawn is open, and the rest is" "$(line)" "$(echo "$closed" | sed 's/session 0/session 1/')"
says "blocked again.*: 1 item, 1 unsafe-file, 1 workspace"
says "marked as sensitive again.*: 1"
says "made a department again.*: 1"
is "what the owner is told is intact" "$(sql -c "select message = E'Say \"why\",\ttab\nand line \\\\ slash' from takedown where target_kind = 'file'")" t
is "and no address of the blocked workspace's media works" "$(sql -c "select count(*) from media_withdrawal where key = 'w:$T'")" 1

# A new department stays one also when everything else is opened, also when it was inside a folder before
passes "a restore that opens everything" backup.sh restore "$first" --keep-access
is "leaves the new department closed, and ends the share of a colleague outside it" \
  "$(sql -F ' ' -c "select (select count(*) from entry where scope_id = '$T' and department_id is null), (select count(*) from access_grant where scope_id = '$T' and revoked_at is null)")" "0 0"
again
sql -c "update entry set parent_id = null where id = '$OI'" -c "insert into department (scope_id, folder_id, created_by) values ('$T', '$OI', '$A')" \
  -c "insert into department_member (scope_id, folder_id, principal_id, role) values ('$T', '$OI', '$E', 'editor')" -c "update entry set department_id = null where id = '$OI'"
passes "a restore from before a folder moved to the top as a department" backup.sh restore "$first"
is "has it at the top, with its member" "$(sql -F ' ' -c "select parent_id is null, department_id = id, (select role from department_member m where m.folder_id = e.id) from entry e where id = '$OI'")" "t t editor"
sql -c "delete from department where folder_id = '$OI'" -c "update entry set department_id = null where id = '$OI'"

# The database is gone
sql -c "delete from browser_session"
again
withdraw
# Staff who joined after the backup blocked the workspace
N=$(id 0f)
sql -c "insert into principal (id, kind, person_ref) values ('$N', 'person', 'new')" -c "update takedown set created_by = '$N' where target_kind = 'workspace'"
passes "what may be opened is written down" backup.sh record
lose
passes "a new, empty database is written down too" backup.sh record
passes "a restore after the database was lost" backup.sh restore "$first"
is "nothing that was withdrawn is open, and the rest is" "$(line)" "$closed"
says "used the record of access from 20"
refuses "and nobody is asked to review" "" grep WARNING /tmp/out
passes "the restored database goes on with the same record" backup.sh record
again

# Half of the database is gone: what the record knows to be closed stays closed
sql -c "update access_grant set revoked_at = now() where version_id is not null"
passes "one share withdrawn" backup.sh record
sql -c "truncate access_grant cascade"
passes "the damage is recorded too" backup.sh record
passes "a restore after shares were lost" backup.sh restore "$first"
is "the withdrawn share stays closed, the others are back" "$(sql -c "select bool_and(version_id is null) from access_grant where revoked_at is null")" t
again

# Nothing says what was withdrawn
rm "$BACKUP_DIR"/access-*
lose
refuses "a restore without any record stops" "It would open: .*3 share" backup.sh restore "$first"
says "--close-access closes all sharing"
is "and changed nothing" "$(sql -c "select to_regclass('entry') is null")" t
passes "unless everything is to be closed" backup.sh restore "$first" --close-access
is "then only owners get in" "$(line)" "share 0, folder-item 0, invitation 0, link 0, page 0, delivery 0, delivered-file 0, client-page 0, on-client-page 0, found 0, embedded 0, gallery 0, request 0, member 0, app 0, handoff 0, webhook 0, media-key 0, public-size 0, session 0, unblocked 3, unblocked-file 1, safe 2, unmarked 7, endless 0, in-department 0, editing-there 0, open-to-team 2"
is "with their files and DonLoft's own media key" "$(sql -F ' ' -c "select (select count(*) from scope_binding where role = 'owner' and status = 'active'), (select count(*) from principal where status = 'active'), (select count(*) from media_key where revoked_at is null)")" "3 4 1"
again

# A record from before the backup knows nothing of what came after
passes "an old record" backup.sh record
old=$(find "$BACKUP_DIR" -name 'access-*')
sed -i '1s/recorded\t[^\t]*/recorded\t2020-01-01T00:00:00Z/' "$old"
lose
refuses "an older record is not used" "older than this backup" backup.sh restore "$first"

# A record that stops is noticed
passes "healthy" backup.sh fresh
touch -d '2 hours ago' "$BACKUP_DIR/LAST_RECORD"
refuses "unhealthy when nothing is written down any more" "" backup.sh fresh
echo "All tests of a lost database passed"
