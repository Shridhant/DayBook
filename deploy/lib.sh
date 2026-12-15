# Shared by the scripts in this folder: where each salon lives on the server.
#
#   demo       ~/daybook (link to the live release), ~/daybook-releases, ~/daybook-shared   port 3100
#   any other  ~/salons/<salon>/ with current (link), releases/, uploads/, backups/ and
#              .env.production.local (the app's settings), owner.env (database owner, for
#              migrations and backups; never linked into a release, so the app can't read it as its own)

SALONS_DIR="$HOME/salons"

log() { printf '\n==> %s\n' "$*"; }
die() {
  printf '\nFAILED: %s\n' "$*" >&2
  exit 1
}

# The name becomes a web address, a folder and a database name (same rule as scripts/new-salon.mjs).
check_salon_name() {
  [[ "$1" =~ ^[a-z][a-z0-9-]{0,28}[a-z0-9]$ ]] || die "\"$1\" isn't a salon name: use small letters, numbers and dashes."
}

# env_value KEY FILE: one setting from an env file, without quotes.
env_value() {
  { grep -E "^$1=" "$2" 2>/dev/null || true; } | tail -n 1 | cut -d= -f2- | sed -E 's/^"(.*)"$/\1/'
}

# Every salon set up with new-salon.sh (not the demo), one per line.
salons() {
  local f
  for f in "$SALONS_DIR"/*/.env.production.local; do
    if [ -f "$f" ]; then basename "$(dirname "$f")"; fi
  done
}

# Sets SALON, CURRENT, RELEASES, SHARED_ENV, OWNER_ENV, APP (its PM2 name) and LIVE_PORT.
use_salon() {
  SALON="$1"
  check_salon_name "$SALON"
  if [ "$SALON" = demo ]; then
    CURRENT="$HOME/daybook"
    RELEASES="$HOME/daybook-releases"
    SHARED_ENV="$HOME/daybook-shared/.env.production.local"
    OWNER_ENV="$HOME/daybook-shared/owner.env" # not there: the demo's database is on Supabase
    APP=daybook
    LIVE_PORT=3100
    return
  fi
  CURRENT="$SALONS_DIR/$SALON/current"
  RELEASES="$SALONS_DIR/$SALON/releases"
  SHARED_ENV="$SALONS_DIR/$SALON/.env.production.local"
  OWNER_ENV="$SALONS_DIR/$SALON/owner.env"
  APP="salon-$SALON"
  [ -f "$SHARED_ENV" ] || die "$SALON isn't set up on this server. First: bash $HOME/daybook/deploy/new-salon.sh $SALON \"Salon Name\""
  LIVE_PORT=$(env_value PORT "$SHARED_ENV")
  [[ "$LIVE_PORT" =~ ^[0-9]{4,5}$ ]] || die "No PORT in $SHARED_ENV."
}
