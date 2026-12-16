#!/usr/bin/env bash
# Safe deploys for the Daybook VPS (DEPLOY.md, "Updating"). Run on the server:
#
#   bash ~/daybook/deploy/deploy.sh <salon>            build the latest main and switch that salon to it
#   bash ~/daybook/deploy/deploy.sh <salon> rollback   switch it back to the release before the live one
#
# Only that salon's site changes. Without a name it's the demo. (Where each one lives: lib.sh.)
#
# Every deploy is a fresh checkout in the salon's releases folder, <time>-<commit>, and its
# "current" link (~/daybook for the demo) points at the live one, which PM2 runs from. A new
# release goes live only after it has built and served its pages (scripts and styles included) on a
# spare port, so a failed build never touches the running site. If the restarted app then doesn't
# answer, it switches straight back.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/lib.sh"

case "${1:-deploy}" in
  deploy | rollback) use_salon demo ;;
  *)
    use_salon "$1"
    shift
    ;;
esac
ACTION="${1:-deploy}"

REPO="${REPO:-$(git -C "$HERE" remote get-url origin)}"
BRANCH="${BRANCH:-main}"
CHECK_PORT="${CHECK_PORT:-3199}"
KEEP=3 # releases kept on disk, the live one included
FIRST="00000000-000000-first" # the demo's old single checkout, adopted on the first run

# One deploy at a time for the whole server: they share the check port, and a build needs the memory.
LOCK="$HOME/.daybook-deploying"
CHECK_PID=""
INCOMING=""
cleanup() {
  if [ -n "$CHECK_PID" ]; then kill "$CHECK_PID" 2>/dev/null || true; fi
  if [ -n "$INCOMING" ]; then rm -rf "$INCOMING"; fi
  rmdir "$LOCK" 2>/dev/null || true
}

take_lock() {
  mkdir -p "$RELEASES"
  mkdir "$LOCK" 2>/dev/null || die "Another deploy is running (or one crashed: remove $LOCK)."
  trap cleanup EXIT
}

# The live release's folder, or nothing before a salon's first deploy.
live_release() { if [ -e "$CURRENT" ]; then (cd "$CURRENT" && pwd -P); fi; }

# Release folders, oldest first. The names start with the time, so they sort by age.
releases() { ls -1d "$RELEASES"/*/ 2>/dev/null | sed 's:/$::' | sort; }

release_before() {
  local prev="" r
  for r in $(releases); do
    if [ "$r" = "$1" ]; then break; fi
    prev=$r
  done
  printf '%s' "$prev"
}

# One step: the link is renamed over the old one, so it never points nowhere.
# (`mv -T` is GNU; the fallback only exists so the script can be tried on a Mac.)
point_current_to() {
  ln -sfn "$1" "$CURRENT.new"
  mv -T "$CURRENT.new" "$CURRENT" 2>/dev/null || {
    rm -f "$CURRENT"
    mv "$CURRENT.new" "$CURRENT"
  }
}

# Re-registered rather than restarted, so PM2 can't keep paths from the previous release.
restart_app() {
  pm2 delete "$APP" >/dev/null 2>&1 || true
  SALON="$SALON" DAYBOOK_CURRENT="$CURRENT" DAYBOOK_APP="$APP" DAYBOOK_PORT="$LIVE_PORT" pm2 start "$CURRENT/ecosystem.config.cjs"
  pm2 save >/dev/null
}

# Waits for the app on 127.0.0.1:$1, then loads the main pages and every script and stylesheet
# the home page links. Chunks that fail to load are what a half-replaced build looks like.
check_site() {
  local base="http://127.0.0.1:$1" code="" html asset path tries=0
  until [ "$code" = 200 ]; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$base/" || true)
    tries=$((tries + 1))
    if [ "$code" != 200 ] && [ "$tries" -ge 60 ]; then
      echo "The home page answered ${code:-nothing} for 60s."
      return 1
    fi
    if [ "$code" != 200 ]; then sleep 1; fi
  done
  for path in /book /admin/login; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$base$path" || true)
    if [ "$code" != 200 ]; then
      echo "$path answered $code."
      return 1
    fi
  done
  html=$(curl -s --max-time 20 "$base/" || true)
  for asset in $(printf '%s' "$html" | grep -oE '/_next/static/[^"\\ ]+\.(js|css)' | sort -u); do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$base$asset" || true)
    if [ "$code" != 200 ]; then
      echo "$asset answered $code."
      return 1
    fi
  done
}

# The demo's first run only: the old single checkout in ~/daybook becomes the first release.
adopt_old_checkout() {
  if [ "$SALON" != demo ] || [ -L "$CURRENT" ]; then return; fi
  [ -d "$CURRENT" ] || die "$CURRENT not found. Set the server up first (DEPLOY.md §4)."
  local first="$RELEASES/$FIRST"
  log "First run: moving $CURRENT to $first and linking it back"
  mkdir -p "$(dirname "$SHARED_ENV")"
  if [ ! -f "$SHARED_ENV" ] && [ -f "$CURRENT/.env.production.local" ]; then
    cp "$CURRENT/.env.production.local" "$SHARED_ENV"
    chmod 600 "$SHARED_ENV"
  fi
  mv "$CURRENT" "$first"
  ln -s "$first" "$CURRENT"
}

# Keeps the newest $KEEP releases, and never the live one or the one before it.
prune() {
  local r count=0
  for r in $(releases | sort -r); do
    count=$((count + 1))
    if [ "$count" -gt "$KEEP" ] && [ "$r" != "$1" ] && [ "$r" != "$2" ]; then
      echo "Removing old release $(basename "$r")"
      rm -rf "$r"
    fi
  done
}

# Database changes in the new release, for salons whose database is on this server (the demo's are
# applied from the laptop). Before the build, which already reads the new tables to make the public
# pages; so a migration must also work with the release that's still live, and stays if the build
# then fails. The database is backed up first.
migrate() {
  if [ ! -f "$OWNER_ENV" ]; then return; fi
  command -v dbmate >/dev/null || die "dbmate not found (DEPLOY.md, \"Once per server\")."
  (
    set -a
    . "$OWNER_ENV"
    set +a
    if dbmate --migrations-dir "$1/db/migrations" status --exit-code >/dev/null; then exit 0; fi
    log "Backing up, then updating the database"
    # Chained: bash ignores `set -e` inside a subshell that's followed by ||.
    bash "$HERE/backup.sh" "$SALON" && dbmate --migrations-dir "$1/db/migrations" --no-dump-schema up
  ) || die "The database update failed. The live site hasn't been switched."
}

deploy() {
  command -v pm2 >/dev/null || die "pm2 not found."
  take_lock
  adopt_old_checkout
  [ -f "$SHARED_ENV" ] || die "Missing $SHARED_ENV (the server's settings, DEPLOY.md §4)."

  local live sha dir still
  live=$(live_release)
  still="${live:+$(basename "$live") is still live.}"

  log "Fetching $BRANCH"
  INCOMING="$RELEASES/.incoming-$$"
  git clone --quiet --depth 1 --branch "$BRANCH" "$REPO" "$INCOMING"
  sha=$(git -C "$INCOMING" rev-parse --short HEAD)
  [ -f "$INCOMING/salons/$SALON/site.ts" ] || die "$BRANCH has no salons/$SALON/site.ts. Push the salon's folder first (npm run salon:new)."
  # The folder's name says which commit was built. Its git HEAD doesn't: a `git pull` in there moves
  # it without building anything. The demo's adopted first checkout ("…-first") never matches, so it
  # always gets a fresh build.
  if [ -n "$live" ] && [ -z "${FORCE:-}" ] && [ "${live##*-}" = "$sha" ]; then
    log "$SALON is already on $sha. (FORCE=1 to rebuild it anyway.)"
    return
  fi
  dir="$RELEASES/$(date +%Y%m%d-%H%M%S)-$sha"
  mv "$INCOMING" "$dir"
  INCOMING="$dir" # removed on failure until it goes live
  ln -s "$SHARED_ENV" "$dir/.env.production.local"

  log "Installing $sha for $SALON (the live site keeps running)"
  # --include=dev: the build needs Tailwind and TypeScript even if the shell sets NODE_ENV.
  (cd "$dir" && npm ci --include=dev --no-audit --no-fund) || die "Install failed. Nothing changed. $still"

  migrate "$dir"

  log "Building"
  (cd "$dir" && SALON="$SALON" npm run build) || die "Build failed. The site wasn't switched. $still"

  log "Trying the new build on port $CHECK_PORT"
  (cd "$dir" && SALON="$SALON" exec node node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$CHECK_PORT") >"$dir/.check.log" 2>&1 &
  CHECK_PID=$!
  if ! check_site "$CHECK_PORT"; then
    tail -n 20 "$dir/.check.log" >&2 || true
    die "The new build didn't serve its pages. The site wasn't switched. $still"
  fi
  kill "$CHECK_PID" 2>/dev/null || true
  wait "$CHECK_PID" 2>/dev/null || true
  CHECK_PID=""

  log "Switching to $(basename "$dir")"
  INCOMING=""
  point_current_to "$dir"
  restart_app
  if ! check_site "$LIVE_PORT"; then
    if [ -z "$live" ]; then
      pm2 logs "$APP" --lines 20 --nostream >&2 || true
      pm2 delete "$APP" >/dev/null 2>&1 || true
      rm -rf "$CURRENT" "$dir"
      die "$SALON's first release didn't answer on port $LIVE_PORT, so it was taken down again."
    fi
    log "The restarted app isn't serving its pages: switching back to $(basename "$live")"
    point_current_to "$live"
    restart_app
    rm -rf "$dir" # so a later rollback can't land on it
    check_site "$LIVE_PORT" || die "$(basename "$live") isn't answering either. See: pm2 logs $APP"
    die "Rolled back to $(basename "$live"), which is serving again. See: pm2 logs $APP"
  fi

  prune "$dir" "$live"
  log "$SALON is live on $(basename "$dir")"
}

rollback() {
  command -v pm2 >/dev/null || die "pm2 not found."
  take_lock
  [ -L "$CURRENT" ] || die "$SALON has no releases yet: deploy it once first."
  local live prev
  live=$(live_release)
  prev=$(release_before "$live")
  [ -n "$prev" ] || die "There's no older release to go back to."

  log "Switching back from $(basename "$live") to $(basename "$prev")"
  point_current_to "$prev"
  restart_app
  if ! check_site "$LIVE_PORT"; then
    log "$(basename "$prev") isn't serving its pages: switching back to $(basename "$live")"
    point_current_to "$live"
    restart_app
    check_site "$LIVE_PORT" || die "$(basename "$live") isn't answering either. See: pm2 logs $APP"
    die "Rollback undone: $(basename "$live") is serving again. See: pm2 logs $APP"
  fi
  log "$SALON is live on $(basename "$prev")"
}

case "$ACTION" in
  deploy) deploy ;;
  rollback) rollback ;;
  *) die "Usage: deploy.sh <salon> [rollback]" ;;
esac
