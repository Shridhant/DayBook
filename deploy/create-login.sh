#!/usr/bin/env bash
# Creates an admin login for one salon. Asks for the password twice, hidden.
#   bash ~/daybook/deploy/create-login.sh <salon> --role owner --name "Priya Sharma" --email priya@example.com
set -euo pipefail
. "$(cd "$(dirname "$0")" && pwd -P)/lib.sh"
use_salon "${1:?Usage: create-login.sh <salon> --role owner --name \"Name\" --email you@example.com}"
shift
[ -e "$CURRENT" ] || die "Deploy $SALON first."
cd "$CURRENT"
exec node --env-file="$SHARED_ENV" --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/create-user.mts "$@"
