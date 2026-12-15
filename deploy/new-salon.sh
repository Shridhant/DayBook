#!/usr/bin/env bash
# Sets up a new salon on this server: its own database, settings, port and photo folder.
#
#   bash ~/daybook/deploy/new-salon.sh <salon> "Salon Name" [domain]     (default <salon>.cembers.in)
#
# Doesn't touch Nginx, the demo or any other salon: it ends with the commands left to run. If it
# fails partway, it removes what it made, so it can simply be run again.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/lib.sh"

SALON="${1:-}"
NAME="${2:-}"
[ -n "$SALON" ] && [ -n "$NAME" ] || die 'Usage: new-salon.sh <salon> "Salon Name" [domain]'
check_salon_name "$SALON"
[ "$SALON" != demo ] || die "The demo is already set up."
DOMAIN="${3:-$SALON.cembers.in}"
[[ "$DOMAIN" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || die "\"$DOMAIN\" isn't a domain name."
[[ "$NAME" != *[\"\<\>\\\$\`]* ]] || die "Leave quotes, brackets, \\, \$ and \` out of the name."
DIR="$SALONS_DIR/$SALON"
[ ! -e "$DIR" ] || die "$DIR already exists."
command -v dbmate >/dev/null || die "dbmate not found (DEPLOY.md, \"Once per server\")."

# Postgres as its superuser. ADMIN_PSQL is only for trying this script somewhere else.
admin_psql() { (cd / && ${ADMIN_PSQL:-sudo -u postgres psql} -v ON_ERROR_STOP=1 -qtA "$@"); }
DB_PORT=$(admin_psql -d postgres -c "show port") || die "Can't reach Postgres on this server (DEPLOY.md, \"Once per server\")."

DB="daybook_${SALON//-/_}"
[ -z "$(admin_psql -d postgres -c "select 1 from pg_database where datname = '$DB' union select 1 from pg_roles where rolname in ('${DB}_owner', '${DB}_app')")" ] ||
  die "A database or login called $DB already exists."

in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
PORT=3101
while in_use "$PORT" || [ "$PORT" = 3199 ] || grep -qsx "PORT=$PORT" "$SALONS_DIR"/*/.env.production.local; do PORT=$((PORT + 1)); done

# Until everything is in place, a failure undoes this run (nothing above existed before it).
undo() {
  log "Removing the half-made $SALON"
  admin_psql -d postgres -c "drop database if exists $DB" -c "drop role if exists ${DB}_app" -c "drop role if exists ${DB}_owner" || true
  rm -rf "$DIR"
}
trap undo EXIT

umask 077
mkdir -p "$DIR/uploads" "$DIR/releases" "$DIR/backups"
OWNER_PW=$(openssl rand -hex 24)
APP_PW=$(openssl rand -hex 24)

log "Creating the database $DB"
# Two logins: the owner changes tables (migrations, backups); the app can only read and write rows.
# On stdin, so the passwords never show in the process list.
admin_psql -d postgres <<SQL
create role ${DB}_owner login password '$OWNER_PW';
create role ${DB}_app login password '$APP_PW';
create database $DB owner ${DB}_owner;
revoke all on database $DB from public;
grant connect on database $DB to ${DB}_app;
\connect $DB
alter schema public owner to ${DB}_owner;
revoke create on schema public from public;
grant usage on schema public to ${DB}_app;
alter default privileges for role ${DB}_owner in schema public grant select, insert, update, delete on tables to ${DB}_app;
alter default privileges for role ${DB}_owner in schema public grant usage, select on sequences to ${DB}_app;
alter default privileges for role ${DB}_owner in schema public grant execute on functions to ${DB}_app;
SQL

cat >"$DIR/owner.env" <<ENV
# $NAME: the database owner, for migrations and backups only.
PGHOST=127.0.0.1
PGPORT=$DB_PORT
PGDATABASE=$DB
PGUSER=${DB}_owner
PGPASSWORD=$OWNER_PW
DATABASE_URL=postgres://${DB}_owner:$OWNER_PW@127.0.0.1:$DB_PORT/$DB?sslmode=disable
ENV

# Email goes through the same account as the demo, under the salon's name.
MAIL_ENV="$HOME/daybook-shared/.env.production.local"
MAIL_FROM=$(env_value EMAIL_FROM "$MAIL_ENV" | sed -E 's/.*<(.*)>.*/\1/')
cat >"$DIR/.env.production.local" <<ENV
# $NAME ($DOMAIN). After a change: bash ~/daybook/deploy/restart.sh $SALON
SALON=$SALON
PORT=$PORT
SITE_URL=https://$DOMAIN
DATABASE_URL=postgres://${DB}_app:$APP_PW@127.0.0.1:$DB_PORT/$DB?sslmode=disable
UPLOAD_DIR=$DIR/uploads
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
CRON_SECRET=$(openssl rand -hex 24)

# The salon's OWN Razorpay account (DEPLOY.md, "Adding a salon"). Empty = online payments are off.
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=

# Booking alerts go to these addresses (comma-separated).
OWNER_NOTIFY_EMAILS=
EMAIL_FROM="$NAME <${MAIL_FROM:-bookings@cembers.in}>"
SMTP_HOST=$(env_value SMTP_HOST "$MAIL_ENV")
SMTP_PORT=$(env_value SMTP_PORT "$MAIL_ENV")
SMTP_USER=$(env_value SMTP_USER "$MAIL_ENV")
SMTP_PASS=$(env_value SMTP_PASS "$MAIL_ENV")
ENV

log "Creating its tables"
(
  set -a
  . "$DIR/owner.env"
  set +a
  psql -v ON_ERROR_STOP=1 -qX -f "$HERE/../db/supabase-setup.sql" # uuidv7() on Postgres before 18
  dbmate --migrations-dir "$HERE/../db/migrations" --no-dump-schema up
  psql -v ON_ERROR_STOP=1 -qX -1 -f "$HERE/../db/starter.sql"
)

sed -e "s/__DOMAIN__/$DOMAIN/; s/__PORT__/$PORT/" "$HERE/nginx/salon.conf.template" >"$DIR/nginx.conf"
trap - EXIT

cat <<NEXT

✓ $NAME is set up in $DIR (port $PORT, database $DB).

What's left:
  1. Settings: add the Razorpay keys and alert emails
       nano $DIR/.env.production.local
  2. Build and start it
       bash ~/daybook/deploy/deploy.sh $SALON
  3. The owner's login (asks for a password)
       bash ~/daybook/deploy/create-login.sh $SALON --role owner --name "Owner Name" --email owner@example.com
  4. Its web address (DNS: an A record for $DOMAIN to this server first)
       sudo cp $DIR/nginx.conf /etc/nginx/sites-available/$DOMAIN.conf
       sudo ln -s /etc/nginx/sites-available/$DOMAIN.conf /etc/nginx/sites-enabled/
       sudo nginx -t && sudo systemctl reload nginx
       sudo certbot --nginx -d $DOMAIN
NEXT
