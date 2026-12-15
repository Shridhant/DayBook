#!/usr/bin/env bash
# Restarts one salon's site, after changing its settings: bash ~/daybook/deploy/restart.sh <salon>
set -euo pipefail
. "$(cd "$(dirname "$0")" && pwd -P)/lib.sh"
use_salon "${1:?Usage: restart.sh <salon>}"
pm2 restart "$APP"
