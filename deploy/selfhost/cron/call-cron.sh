#!/bin/sh
# TruckPilot AI — call a scheduled-jobs route without Vercel Cron (docs/SELF_HOSTING.md).
#
#   call-cron.sh daily|hourly
#
# Reads APP_URL and CRON_SECRET from a root-only file (default /etc/truckpilot/ops.env,
# override with TRUCKPILOT_OPS_ENV). The file is parsed, never executed. APP_URL may be
# overridden from the environment (e.g. a local test URL); CRON_SECRET only from the file.
# The secret never appears on a command line (ps / /proc): it is handed to curl as a
# config file on stdin, written by the shell's printf builtin.
#
# Exit code: 0 = run ok or skipped (HTTP 200); non-zero = failure (HTTP error, network).
# The JSON report from the app is printed (it contains no secrets).
set -eu

SCHEDULE="${1:-}"
case "$SCHEDULE" in
  daily|hourly) ;;
  *) echo "usage: $0 daily|hourly" >&2; exit 64 ;;
esac

OPS_ENV="${TRUCKPILOT_OPS_ENV:-/etc/truckpilot/ops.env}"
if [ ! -r "$OPS_ENV" ]; then
  echo "cron: cannot read $OPS_ENV (run as root, or set TRUCKPILOT_OPS_ENV)" >&2
  exit 78
fi
# Refuse a secrets file that other users can read.
perms=$(stat -c '%a' "$OPS_ENV" 2>/dev/null || stat -f '%Lp' "$OPS_ENV")
case "$perms" in
  *00) ;;
  *) echo "cron: $OPS_ENV is readable by other users (mode $perms); run: chmod 600 $OPS_ENV" >&2; exit 78 ;;
esac

# KEY=value lookup (last match wins; surrounding quotes stripped). No sourcing.
read_var() {
  sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" "$OPS_ENV" | tail -n 1 \
    | sed -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

APP_URL="${APP_URL:-$(read_var APP_URL)}"
CRON_SECRET="$(read_var CRON_SECRET)"
APP_URL="${APP_URL%/}"

if [ -z "$APP_URL" ] || [ -z "$CRON_SECRET" ]; then
  echo "cron: APP_URL and CRON_SECRET must be set in $OPS_ENV" >&2
  exit 78
fi
case "$CRON_SECRET" in
  *'"'*|*'\'*) echo "cron: CRON_SECRET must not contain quotes or backslashes (use openssl rand -hex 32)" >&2; exit 78 ;;
esac

# No blanket curl --retry: it would also retry HTTP 500 (= a job failed), and the retry
# would be answered "skipped" (duplicate run), hiding the failure. Retried here only:
# connection errors (exit 6/7) and 502/503/504 (Caddy answering while the app restarts).
body=$(mktemp)
trap 'rm -f "$body"' EXIT
attempt=1
while :; do
  code=$(printf 'header = "Authorization: Bearer %s"\n' "$CRON_SECRET" | curl \
      --config - \
      --silent --show-error \
      --max-time 330 --connect-timeout 15 \
      --user-agent "truckpilot-selfhost-cron" \
      --output "$body" --write-out '%{http_code}' \
      "$APP_URL/api/cron/$SCHEDULE") && rc=0 || rc=$?
  case "$rc:$code" in
    6:*|7:*|0:502|0:503|0:504)
      if [ "$attempt" -lt 3 ]; then
        echo "cron: $SCHEDULE attempt $attempt failed (curl exit $rc, HTTP ${code:-none}); retrying in 30 s" >&2
        attempt=$((attempt + 1)); sleep 30; continue
      fi ;;
  esac
  break
done

cat "$body"; echo
if [ "$rc" -eq 0 ] && [ "$code" = "200" ]; then
  exit 0
fi
echo "cron: $SCHEDULE run FAILED (curl exit $rc, HTTP ${code:-none})" >&2
exit 1
