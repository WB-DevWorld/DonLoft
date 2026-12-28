#!/bin/sh
# Copies of the database backups on storage outside this server (S3-compatible, e.g. Backblaze B2).
#
#   offsite.sh ready        try the bucket and its key once, before the first backup; it leaves one tiny test file there
#   offsite.sh push         copy every backup kept here that is not there yet
#   offsite.sh record       copy the record of who may open what, when it changed (backup.sh, access-ID)
#   offsite.sh check        fetch the newest copy and restore it into the throwaway server (backup.sh verify)
#   offsite.sh list         the copies kept there
#   offsite.sh fetch [NAME] bring one copy (default: newest) back into /backups, ready for backup.sh restore
#
# Settings: BACKUP_S3_BUCKET, BACKUP_S3_ENDPOINT, BACKUP_S3_REGION, BACKUP_S3_ACCESS_KEY_ID,
# BACKUP_S3_SECRET_ACCESS_KEY, BACKUP_S3_PREFIX (default donloft). Without a bucket nothing is copied.
#
# The first backup of each day goes to PREFIX/, the later ones of that day to PREFIX-hourly/, so that the
# bucket can keep a day's copy for months and the hours in between for a week.
#
# The key needs list, read and write but NOT delete: this script never deletes or overwrites a copy,
# so whoever takes over this server cannot erase them. The bucket itself removes old copies
# (lifecycle rule) and keeps replaced ones (versioning or object lock).
set -eu

DIR=${BACKUP_DIR:-/backups}
log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) offsite: $*" >&2; }
die() { log "$*"; exit 1; }

[ -n "${BACKUP_S3_BUCKET:-}" ] || die "BACKUP_S3_BUCKET is not set"
export RCLONE_CONFIG=/dev/null RCLONE_CONFIG_OFFSITE_TYPE=s3 RCLONE_CONFIG_OFFSITE_PROVIDER=Other \
  RCLONE_CONFIG_OFFSITE_NO_CHECK_BUCKET=true \
  RCLONE_CONFIG_OFFSITE_ENDPOINT="${BACKUP_S3_ENDPOINT:?set BACKUP_S3_ENDPOINT}" \
  RCLONE_CONFIG_OFFSITE_REGION="${BACKUP_S3_REGION:-}" \
  RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID="${BACKUP_S3_ACCESS_KEY_ID:?set BACKUP_S3_ACCESS_KEY_ID}" \
  RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY="${BACKUP_S3_SECRET_ACCESS_KEY:?set BACKUP_S3_SECRET_ACCESS_KEY}"
REMOTE="offsite:$BACKUP_S3_BUCKET/${BACKUP_S3_PREFIX:-donloft}"
HOURLY="$REMOTE-hourly"
rc() { rclone --log-level ERROR --retries 3 "$@"; }

# in_folder FOLDER HOW: the backups in it. A folder that is not there yet is empty; any other fault is told.
in_folder() {
  why=$(mktemp)
  rc "${2:-lsf}" --include 'donloft-*.dump' "$1" 2>"$why" && r=0 || r=$?
  [ "$r" = 0 ] || [ "$r" = 3 ] || cat "$why" >&2
  rm -f "$why"
  [ "$r" = 0 ] || [ "$r" = 3 ]
}
# Names begin with their time, so the newest of both folders is last.
names() { { in_folder "$REMOTE"; in_folder "$HOURLY"; } | sort; }
# Where the copy NAME is.
home_of() { if [ -n "$(rc lsf --files-only --include "$1" "$REMOTE")" ]; then echo "$REMOTE"; else echo "$HOURLY"; fi; }
# fetch_to NAME FOLDER: the dump with its checksum and fingerprint files.
fetch_to() { rc copy --include "$1" --include "$1.sha256" --include "$1.tables" "$(home_of "$1")" "$2"; [ -s "$2/$1" ] || die "no such copy: $1"; }
newest() {
  all=$(names)
  [ -n "$all" ] || die "there are no copies"
  echo "$all" | tail -n 1
}

# Compressed, under a name with its time: a copy is never replaced. --checksum: the same contents again are no change.
push_record() {
  for f in $(find "$DIR" -maxdepth 1 -name 'access-*' | sort); do
    # Told apart by contents, without the time in the first line.
    sum=$(tail -n +2 "$f" | sha256sum | cut -c1-64)
    sent="$DIR/.sent-$(basename "$f")"
    [ "${1:-}" = always ] || [ "$(cat "$sent" 2>/dev/null)" != "$sum" ] || continue
    gz=$(mktemp)
    gzip -nc "$f" >"$gz"
    rc copyto --immutable --checksum "$gz" "$REMOTE/$(basename "$f")-$(sed -n 1p "$f" | cut -f2 | tr -d ':-').gz"
    rm -f "$gz"
    echo "$sum" >"$sent"
  done
}

case "${1:-}" in
  ready)
    name="ready-$(date -u +%Y%m%dT%H%M%SZ)-$$.txt"
    say() { if [ "$1" = 0 ]; then echo "ok   $2"; else echo "FAIL $2"; bad=1; fi; }
    bad=
    put() { echo "$1" | rc rcat "$REMOTE/$name"; }
    put first && r=0 || r=1
    say $r "this key may write to the bucket"
    [ $r = 0 ] || exit 1
    [ "$(rc cat "$REMOTE/$name")" = first ] && r=0 || r=1
    say $r "a file reads back as it was written"
    sleep 1 # versions are told apart by their time
    put second
    # Earlier versions are listed under their time: ready-...-v2026-12-28-101500-000.txt
    old=$(rc lsf --s3-versions --include "${name%.txt}-v*" "$REMOTE" | head -n 1)
    [ -n "$old" ] && r=0 || r=1
    say $r "the bucket keeps a file that is written over"
    if [ -n "$old" ]; then
      rc deletefile --s3-versions "$REMOTE/$old" 2>/dev/null || true
      [ "$(rc lsf --s3-versions --include "$old" "$REMOTE")" = "$old" ] && r=0 || r=1
      say $r "this key cannot delete anything for good"
    fi
    [ -z "$bad" ] || exit 1
    ;;
  record) push_record ;;
  push)
    # The checksum goes last, so a copy that has one is complete. --immutable refuses to replace a copy.
    lists=$(mktemp -d)
    trap 'rm -rf "$lists"' EXIT
    in_folder "$REMOTE" >"$lists/there"
    find "$DIR" -maxdepth 1 -name 'donloft-*.dump' -exec basename {} \; | sort >"$lists/here"
    # The first backup of a day that has none there yet becomes that day's copy.
    awk -v out="$lists" '
      { day = substr($0, 9, 8) }
      FILENAME ~ /there$/ { taken[day] = $0; next }
      { if (!(day in taken)) taken[day] = $0; print > (out (taken[day] == $0 ? "/daily" : "/hourly")) }' "$lists/there" "$lists/here"
    find "$DIR" -maxdepth 1 -name 'before-update-*.dump' -exec basename {} \; >>"$lists/daily"
    for when in daily hourly; do
      [ -s "$lists/$when" ] || continue
      if [ "$when" = daily ]; then to=$REMOTE; else to=$HOURLY; fi
      sed 'p; s/$/.tables/' "$lists/$when" >"$lists/first"
      sed 's/$/.sha256/' "$lists/$when" >"$lists/last"
      rc copy --immutable --files-from "$lists/first" "$DIR" "$to"
      rc copy --immutable --files-from "$lists/last" "$DIR" "$to"
    done
    # The accounts that people closed, under a name made from the contents: a copy is never replaced.
    if [ -s "$DIR/closed-accounts" ]; then
      rc copyto --immutable --checksum "$DIR/closed-accounts" "$REMOTE/closed-accounts-$(sha256sum "$DIR/closed-accounts" | cut -c1-16)"
    fi
    # Newer than every backup above, or a restore could not use it.
    push_record always
    date -u +%Y-%m-%dT%H:%M:%SZ >"$DIR/LAST_OFFSITE"
    log "copies are up to date"
    ;;
  check)
    touch "$DIR/OFFSITE_CHECK_FAILED" # until proved otherwise
    name=$(newest)
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    fetch_to "$name" "$tmp"
    backup.sh verify "$tmp/$name"
    date -u +%Y-%m-%dT%H:%M:%SZ >"$DIR/LAST_OFFSITE_CHECK"
    rm -f "$DIR/OFFSITE_CHECK_FAILED"
    log "the newest copy, $name, restores"
    ;;
  list)
    rc lsl --include '{donloft,before-update}-*.dump' "$REMOTE"
    in_folder "$HOURLY" lsl
    ;;
  fetch)
    name=${2:-$(newest)}
    fetch_to "$name" "$DIR"
    # Without these a restore would open accounts again that people closed after the backup.
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    rc copy --include 'closed-accounts-*' "$REMOTE" "$tmp"
    find "$tmp" "$DIR/closed-accounts" -type f -exec cat {} + 2>/dev/null | sort -u >"$DIR/closed-accounts.new"
    mv "$DIR/closed-accounts.new" "$DIR/closed-accounts"
    # The newest record of access of each database, unless the one here is newer.
    rc lsf --files-only --include 'access-*.gz' "$REMOTE" | sort | awk '{ id = $0; sub(/-[^-]*$/, "", id); last[id] = $0 } END { for (i in last) print i, last[i] }' |
      while read -r id copy; do
        rc cat "$REMOTE/$copy" | gunzip >"$tmp/access"
        if [ ! -f "$DIR/$id" ] || [ "$(printf '%s\n' "$(sed -n 1p "$tmp/access" | cut -f2)" "$(sed -n 1p "$DIR/$id" | cut -f2)" | sort | tail -n 1)" != "$(sed -n 1p "$DIR/$id" | cut -f2)" ]; then
          mv "$tmp/access" "$DIR/$id"
        fi
      done
    log "fetched $DIR/$name"
    ;;
  *) echo "usage: offsite.sh ready | push | check | list | fetch [NAME]" >&2; exit 2 ;;
esac
