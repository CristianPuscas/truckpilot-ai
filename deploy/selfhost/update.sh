#!/usr/bin/env bash
# TruckPilot AI — update a self-hosted install (docs/SELF_HOSTING.md §"Actualizări").
#
#   deploy/selfhost/update.sh            git pull -> (new migrations? backup + db push) -> rebuild -> restart
#   deploy/selfhost/update.sh --no-pull  rebuild/restart the current checkout (e.g. after editing .env.production)
#
# New database migrations are applied BEFORE the new app version starts (the new code
# expects the new schema; migrations are additive, so the running old version keeps working
# meanwhile). The Supabase CLI runs in a throwaway node container: nothing to install.
# The database connection string (Supabase -> Connect -> "Session pooler") is asked for
# with hidden input, or taken from SUPABASE_DB_URL in the environment.
set -Eeuo pipefail

ROOT=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)
SELF="$ROOT/deploy/selfhost"
NODE_IMAGE=${NODE_IMAGE:-node:22-slim}
PULL=1 YES=0
for a in "$@"; do
  case "$a" in
    --no-pull) PULL=0 ;;
    --yes) YES=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "unknown option: $a" >&2; exit 64 ;;
  esac
done

say() { printf '\n==> %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

cd "$ROOT"
[[ -f "$SELF/.env.production" ]] || die "missing $SELF/.env.production (copy .env.production.example)"
command -v docker >/dev/null || die "docker is not installed"

migrations=""
if (( PULL )); then
  git diff --quiet && git diff --cached --quiet || die "the checkout has local changes (git status); commit/stash them first"
  old=$(git rev-parse HEAD)
  say "git pull"
  git pull --ff-only
  new=$(git rev-parse HEAD)
  if [[ "$old" == "$new" ]]; then
    echo "Already up to date ($(git log -1 --format='%h %s'))."
  else
    git log --oneline "$old..$new" | head -20
    migrations=$(git diff --name-only --diff-filter=A "$old" "$new" -- supabase/migrations)
  fi
fi

if [[ -n "$migrations" ]]; then
  say "New database migrations:"
  printf '  %s\n' $migrations

  if [[ -x /usr/local/lib/truckpilot/backup.sh ]]; then
    say "Backup before migrating"
    sudo /usr/local/lib/truckpilot/backup.sh --db-only || die "backup failed; not migrating"
  else
    echo "(backup script not installed; skipping the pre-migration backup)"
  fi

  if [[ -z "${SUPABASE_DB_URL-}" ]]; then
    read -rsp "Supabase database URL (Session pooler, with password; hidden): " SUPABASE_DB_URL; echo
  fi
  export SUPABASE_DB_URL SUPABASE_TELEMETRY_DISABLED=1
  cli_version=$(sed -n '/"node_modules\/supabase": {/,/}/s/.*"version": "\([^"]*\)".*/\1/p' package-lock.json | head -n 1)
  supabase_cli() {
    docker run --rm -i -v "$ROOT/supabase:/work/supabase" -w /work \
      -e SUPABASE_DB_URL -e SUPABASE_TELEMETRY_DISABLED -e npm_config_update_notifier=false "$NODE_IMAGE" \
      sh -c "npx --yes supabase@${cli_version:-latest} $* --remote=\"\$SUPABASE_DB_URL\""
  }
  say "Migrations that would be applied (dry run)"
  supabase_cli db push --dry-run
  if (( ! YES )); then
    read -rp "Apply them now? [y/N] " ok
    [[ "$ok" == y || "$ok" == Y ]] || die "stopped before migrating; nothing changed"
  fi
  say "supabase db push"
  supabase_cli db push --yes
fi

say "Build the new image and restart (the site is down only for a few seconds)"
cd "$SELF"
docker compose --env-file .env.production up -d --build --remove-orphans

say "Waiting for the app to become healthy"
for _ in $(seq 1 40); do
  status=$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose --env-file .env.production ps -q app)" 2>/dev/null || true)
  [[ "$status" == healthy ]] && break
  sleep 3
done
[[ "$status" == healthy ]] || die "the app is not healthy: docker compose --env-file .env.production logs --tail 100 app"
docker image prune -f >/dev/null
docker compose --env-file .env.production ps
say "Update finished: $(git -C "$ROOT" log -1 --format='%h %s')"
