#!/bin/sh
# Proves offsite.sh and the loop against an S3-compatible server (scripts/test-s3.sh), on the host network:
#   docker run --rm --network host -v "$PWD/deploy/backup/test-offsite.sh:/test.sh:ro" --entrypoint sh donloft-backup /test.sh
set -eu
export PGHOST=/tmp/live PGUSER=donloft PGDATABASE=donloft BACKUP_DIR=/tmp/backups STATUS_DIR=/tmp/status BACKUP_KEEP=1
export BACKUP_S3_BUCKET=offsite-test BACKUP_S3_ENDPOINT=http://127.0.0.1:7070 BACKUP_S3_REGION=us-east-1 \
  BACKUP_S3_ACCESS_KEY_ID=test BACKUP_S3_SECRET_ACCESS_KEY=testsecret
mkdir -p "$PGHOST" "$STATUS_DIR"
chown postgres "$PGHOST"
gosu postgres initdb -D /tmp/live/data -U donloft -A trust --no-sync >/dev/null
gosu postgres pg_ctl -D /tmp/live/data -l /tmp/live/log -w -o "-c listen_addresses='' -c unix_socket_directories=/tmp/live" start >/dev/null
createdb donloft

sql() { psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }
fail() { echo "FAIL $*"; cat /tmp/out; exit 1; }
passes() { what=$1; shift; "$@" >/tmp/out 2>&1 || fail "$what"; echo "ok   $what"; }
refuses() { what=$1; want=$2; shift 2; ! "$@" >/tmp/out 2>&1 || fail "$what (it passed)"; grep -q "$want" /tmp/out || fail "$what (wrong reason)"; echo "ok   $what"; }
is() { [ "$2" = "$3" ] || fail "$1: expected '$3', got '$2'"; echo "ok   $1"; }
published() { grep -o "\"$1\":\"[a-z]*\"" "$STATUS_DIR/backups.json" | cut -d'"' -f4; }
# One pass of the loop, as in the container: until it sleeps for the next hour.
loop() {
  BACKUP_FIRST_DELAY_SECONDS=0.1 backup.sh loop >/tmp/out 2>&1 &
  sleep 1
  for _ in $(seq 600); do
    child=$(cat /proc/$!/task/$!/children)
    [ -z "$child" ] || [ "$(cat "/proc/${child%% *}/comm" 2>/dev/null)" != sleep ] || break
    sleep 0.1
  done
  kill -9 $!
}
s3() {
  RCLONE_CONFIG=/dev/null RCLONE_CONFIG_T_TYPE=s3 RCLONE_CONFIG_T_PROVIDER=Other RCLONE_CONFIG_T_ENDPOINT=$BACKUP_S3_ENDPOINT \
    RCLONE_CONFIG_T_ACCESS_KEY_ID=test RCLONE_CONFIG_T_SECRET_ACCESS_KEY=testsecret RCLONE_CONFIG_T_REGION=us-east-1 rclone "$@"
}
says() { grep -q -- "$1" /tmp/out || fail "expected: $1"; echo "ok   says: $1"; }
copies() { offsite.sh list | wc -l; }

sql -c "create table note (id int primary key, body text)" -c "insert into note values (1, 'kept')"

loop
is "a bucket that does not exist is reported" "$(published status) $(published offsite)" "failing failing"
s3 mkdir t:offsite-test
refuses "a bucket that forgets what is written over is refused" "FAIL the bucket keeps a file that is written over" offsite.sh ready
s3 backend versioning t:offsite-test Enabled >/dev/null
# The test server's only key may do everything, so the last point must fail; what a refusal looks like is
# tried with a stand-in for rclone that refuses to delete, as the provider does.
refuses "a key that can delete for good is refused" "FAIL this key cannot delete anything for good" offsite.sh ready
says "ok   the bucket keeps a file that is written over"
mkdir -p /tmp/nodelete
printf '#!/bin/sh\ncase " $* " in *" deletefile "*) echo AccessDenied >&2; exit 1 ;; esac\nexec %s "$@"\n' "$(command -v rclone)" >/tmp/nodelete/rclone
chmod +x /tmp/nodelete/rclone
passes "a key without that right passes" env PATH="/tmp/nodelete:$PATH" offsite.sh ready
is "with all four points" "$(grep -c '^ok   ' /tmp/out)" 4
refuses "a restore check without copies fails" "there are no copies" offsite.sh check
rm -f "$BACKUP_DIR/OFFSITE_CHECK_FAILED"

loop
is "the loop copies the backup and restores the copy" "$(published status) $(published offsite)" "ok ok"
is "one copy is there" "$(copies)" 1
is "with its checksum and fingerprints" "$(s3 lsf t:offsite-test/donloft --include 'donloft-*' | wc -l)" 3

sleep 1
sql -c "insert into note values (2, 'newer')"
backup.sh once >/dev/null
echo 00000000-0000-4000-8000-00000000000a >"$BACKUP_DIR/closed-accounts"
passes "a newer backup is copied" offsite.sh push
# The record of who may open what, of two databases, each with an older copy
for x in 100.5 200; do
  for t in 01 02; do
    printf 'recorded\t2026-12-24T10:%s:00Z\t\tf\tnow\nshare\t%s-%s\t\tt\tkept\n' "$t" "$x" "$t" >"$BACKUP_DIR/access-$x"
    offsite.sh record
  done
  sed -i '1s/10:02/10:03/' "$BACKUP_DIR/access-$x"
  offsite.sh record # only the time changed: not copied again
done
is "the record is copied when it changed" "$(s3 lsf t:offsite-test/donloft | grep -c '^access-')" 4
is "the older copy stays when the server drops its own" "$(find "$BACKUP_DIR" -name 'donloft-*.dump' | wc -l) $(copies)" "1 2"

is "a later backup of the same day goes to the hourly folder" "$(s3 lsf t:offsite-test/donloft --include '*.dump' | wc -l) $(s3 lsf t:offsite-test/donloft-hourly | wc -l)" "1 3"
old=$(find "$BACKUP_DIR" -name 'donloft-*.dump')
for t in 20991231T000100 20991231T010100; do cp "$old" "$BACKUP_DIR/donloft-${t}Z.dump"; done
passes "backups of another day are copied" offsite.sh push
is "its first one is that day's copy" "$(s3 lsf t:offsite-test/donloft --include 'donloft-2099*.dump') $(s3 lsf t:offsite-test/donloft-hourly --include 'donloft-2099*.dump')" "donloft-20991231T000100Z.dump donloft-20991231T010100Z.dump"
passes "copying again changes nothing" offsite.sh push
is "and moves nothing" "$(copies)" 4
rm -f "$BACKUP_DIR"/donloft-2099*
s3 delete t:offsite-test --include '*2099*'

# Someone changes a backup on the server: the copy is not replaced.
newest=$(find "$BACKUP_DIR" -name 'donloft-*.dump')
cp -p "$newest" /tmp/good.dump
echo damaged >>"$newest"
refuses "a changed backup does not replace its copy" "immutable" offsite.sh push
is "the copy is still the good one" "$(s3 cat "t:offsite-test/donloft-hourly/$(basename "$newest")" | sha256sum)" "$(sha256sum </tmp/good.dump)"

# The whole server is lost: a new one with an empty volume and an empty database.
rm -rf "$BACKUP_DIR"
mkdir "$BACKUP_DIR"
sql -c "drop table note"
passes "the newest copy comes back" offsite.sh fetch
is "with the newest record of each database" "$(tail -qn 1 "$BACKUP_DIR/access-100.5" "$BACKUP_DIR/access-200" | cut -f2 | paste -sd' ')" "100.5-02 200-02"
is "with the accounts that people closed" "$(cat "$BACKUP_DIR/closed-accounts")" 00000000-0000-4000-8000-00000000000a
passes "and restores into an empty database" backup.sh restore "$(find "$BACKUP_DIR" -name 'donloft-*.dump')"
is "with everything in it" "$(sql -c "select string_agg(body, ',' order by id) from note")" kept,newer

# Damage at the other end is found by the weekly check.
echo rotten | s3 rcat "t:offsite-test/donloft-hourly/$(basename "$newest")"
refuses "a damaged copy is caught" "checksum differs" offsite.sh check
backup.sh once >/dev/null
date >"$BACKUP_DIR/LAST_OFFSITE"
loop
is "and the public status is failing" "$(published offsite)" failing
# The copy made before an update goes too, and does not take the place of the newest one.
sql -c "create table if not exists schema_migration (name text primary key, applied_at timestamptz not null default now())"
rm -rf "$BACKUP_DIR"
mkdir "$BACKUP_DIR"
backup.sh before-update 77 >/dev/null
passes "the copy made before an update leaves the server" offsite.sh push
is "with its checksum and fingerprints" "$(s3 lsf t:offsite-test/donloft --include 'before-update-*' | wc -l)" 3

echo "All off-server tests passed"
