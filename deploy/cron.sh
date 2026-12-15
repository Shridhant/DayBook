#!/usr/bin/env bash
# Every minute from crontab: sends each salon's queued emails and reminders. One crontab line covers
# all salons, new ones included. (The demo has its own line, DEPLOY.md §7.)
set -uo pipefail
. "$(cd "$(dirname "$0")" && pwd -P)/lib.sh"
for salon in $(salons); do
  env="$SALONS_DIR/$salon/.env.production.local"
  curl -fsS --max-time 50 -H "Authorization: Bearer $(env_value CRON_SECRET "$env")" \
    "http://127.0.0.1:$(env_value PORT "$env")/api/cron/email" >/dev/null || echo "$salon: the email job failed" >&2
done
