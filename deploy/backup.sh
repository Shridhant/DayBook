#!/usr/bin/env bash
# Backs up the salons' databases (and photos, off the server). Nightly from crontab, and before a
# deploy changes a database:
#
#   bash ~/daybook/deploy/backup.sh            every salon
#   bash ~/daybook/deploy/backup.sh <salon>    one
#
# Keeps 14 days in ~/salons/<salon>/backups. That doesn't help if the server itself is lost: put an
# rclone destination in ~/salons/backup.env (BACKUP_REMOTE=gdrive:salon-backups) and each run also
# copies the dumps and photos there. Nothing is ever deleted from that copy.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/lib.sh"
KEEP_DAYS=14
REMOTE=$(env_value BACKUP_REMOTE "$SALONS_DIR/backup.env")

backup() {
  local dir="$SALONS_DIR/$1" file
  [ -f "$dir/owner.env" ] || die "$1 has no database on this server."
  file="$dir/backups/$(date +%Y%m%d-%H%M%S).dump"
  (
    umask 077
    set -a
    . "$dir/owner.env"
    set +a
    pg_dump --format=custom --file="$file.part"
  )
  pg_restore --list "$file.part" >/dev/null # readable, not cut short
  mv "$file.part" "$file"
  find "$dir/backups" -name '*.dump*' -mtime +"$KEEP_DAYS" -delete
  if [ -n "$REMOTE" ]; then
    rclone copy "$dir/backups" "$REMOTE/$1/database"
    rclone copy "$dir/uploads" "$REMOTE/$1/uploads"
  fi
  echo "Backed up $1: $(basename "$file")${REMOTE:+, copied to $REMOTE}"
}

if [ $# -gt 0 ]; then
  check_salon_name "$1"
  backup "$1"
  exit
fi

# Each in its own run, so one salon's failure doesn't skip the rest.
failed=""
for salon in $(salons); do
  bash "$HERE/backup.sh" "$salon" || failed="$failed $salon"
done
[ -n "$REMOTE" ] || echo "Warning: these backups are only on this server. Set BACKUP_REMOTE in $SALONS_DIR/backup.env."
[ -z "$failed" ] || die "Not backed up:$failed"
