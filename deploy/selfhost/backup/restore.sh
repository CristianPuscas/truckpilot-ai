#!/usr/bin/env bash
# TruckPilot AI — restore a backup made by backup.sh. docs/SELF_HOSTING.md §"Restaurare".
#
#   ######################################################################################
#   #  WARNING: a restore REPLACES data in the target database. Never point it at the   #
#   #  live project unless you mean to roll it back to the backup. Take a fresh backup  #
#   #  first (backup.sh) and stop the app (docker compose stop app) while restoring.    #
#   ######################################################################################
#
#   RESTORE_DB_URL='postgresql://...' restore.sh --dump FILE.dump [--mode data|full]
#                                                [--storage [--dry-run]] [--force] [--yes]
#
# The target connection string is read from RESTORE_DB_URL or asked for (hidden input);
# it is never taken from /etc/truckpilot/ops.env, so a restore cannot hit production by
# accident.
#
# --mode data (default) — disaster recovery into a NEW Supabase project:
#     1. new project + `supabase db push --remote=...` (creates schema, bucket, policies)
#        from the SAME app version as the backup (latest_migration in the .meta file);
#     2. this script: in ONE transaction, empties and reloads every table of the schemas
#        public, app, auth (users, identities, ...) — triggers off during the load
#        (session_replication_role = replica) — then sets the sequences;
#     3. --storage uploads the documents again (below).
#     Not restored: storage.* rows (rebuilt by the uploads), migration history tables
#     (written by db push).
# --mode full — inspection / partial recovery: restores schema AND data of the dump into
#     an EMPTY database on a Supabase Postgres (e.g. a scratch database on the local
#     `npx supabase start` stack), from where single rows can be copied back by hand.
# --storage — uploads the files of the backup's object list (.storage-<bucket>.tsv) from
#     the local mirror to RESTORE_SUPABASE_URL with RESTORE_SUPABASE_SECRET_KEY (env or
#     hidden prompt). Existing objects are never overwritten (counted as "present").
#     --dry-run only lists what would be uploaded.
# After loading, row counts are compared with the .counts.tsv written at backup time.
set -Eeuo pipefail
umask 077

SCRIPT_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

DUMP="" MODE=data STORAGE=0 DRY_RUN=0 FORCE=0 YES=0 DB=1
while (( $# )); do
  case "$1" in
    --dump) DUMP=${2-}; shift 2 ;;
    --mode) MODE=${2-}; shift 2 ;;
    --storage) STORAGE=1; shift ;;
    --storage-only) STORAGE=1; DB=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --force) FORCE=1; shift ;;
    --yes) YES=1; shift ;;
    -h|--help) sed -n '2,40p' "$0"; exit 0 ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
done
[[ -n "$DUMP" && -f "$DUMP" ]] || die "--dump FILE.dump is required (a file from BACKUP_DIR/db/daily or weekly)"
[[ "$MODE" == data || "$MODE" == full ]] || die "--mode must be data or full"
DUMP=$(readlink -f "$DUMP")
BASE=${DUMP%.dump}
COUNTS="$BASE.counts.tsv"
[[ -f "$COUNTS" ]] || die "missing $COUNTS (made by backup.sh next to the dump)"
need jq jq
need curl curl
[[ -n "${PG_BIN_DIR-}" ]] || need docker docker.io

ask_secret() { # ask_secret VAR "prompt"
  local __v=$1
  if [[ -z "${!__v-}" ]]; then
    [[ -t 0 ]] || die "$__v is not set"
    read -rsp "$2: " "${__v?}"; echo >&2
  fi
}

confirm() { # confirm "what"  -> the user must type the word RESTORE
  (( YES )) && return 0
  [[ -t 0 ]] || die "not a terminal: add --yes to confirm"
  local answer
  read -rp "Type RESTORE to continue ($1): " answer
  [[ "$answer" == RESTORE ]] || die "aborted"
}

meta() { sed -n "s/^$1=//p" "$BASE.meta" 2>/dev/null | tail -n 1; }

# ---------------------------------------------------------------------------------------
restore_db() {
  ask_secret RESTORE_DB_URL "Target database URL (postgresql://...)"
  parse_db_url "$RESTORE_DB_URL"
  export PGAPPNAME=truckpilot-restore
  PG_MOUNT=$(dirname "$DUMP")
  local in_dump; in_dump=$(pg_path "$DUMP")

  cat >&2 <<EOF

  ================================  RESTORE  ================================
   backup : $(basename "$DUMP")  (created $(meta created_utc), latest migration $(meta latest_migration))
   target : $(describe_db)
   mode   : $MODE  $( [[ $MODE == data ]] && echo "(EMPTIES and reloads public, app, auth tables)" || echo "(schema + data into an EMPTY database)")
  ===========================================================================
EOF
  pg psql -X -q -At -c 'select 1' >/dev/null || die "cannot connect to the target database"
  confirm "$(describe_db)"

  local list; list=$(mktemp); trap 'rm -f "$list"' RETURN
  local tables=() t

  if [[ "$MODE" == full ]]; then
    local existing
    existing=$(pg psql -X -At -c "select count(*) from pg_tables where schemaname in ('app') or (schemaname = 'public' and tablename not like 'pg_%')")
    [[ "$existing" == 0 ]] || die "target is not empty (has tables in public/app); --mode full needs an empty database"
    log "full: creating extensions used by the schema"
    pg psql -X -q -v ON_ERROR_STOP=1 -c "set client_min_messages = warning;
      create schema if not exists extensions;
      create extension if not exists citext with schema extensions;
      create extension if not exists btree_gist with schema extensions;
      create extension if not exists pg_trgm with schema extensions;
      create extension if not exists pgcrypto with schema extensions;
      create extension if not exists \"uuid-ossp\" with schema extensions;" \
      || die "could not create extensions (the target must be a Supabase Postgres)"
    log "full: restoring schema + data (single transaction)"
    # The existing public schema is kept (it is not re-created); owners -> connecting role.
    # Skipped: the public schema itself (exists) and DEFAULT ACL entries of Supabase's
    # internal roles (only a superuser may set them; not needed to read the data).
    pg pg_restore --list "$in_dump" \
      | grep -v -E '^[0-9]+; [0-9]+ [0-9]+ (SCHEMA - public |DEFAULT ACL )' >"$list"
    PG_MOUNT=$(dirname "$DUMP") pg_restore_with_list "$list" "$in_dump" \
      || die "restore failed; nothing was committed"
    mapfile -t tables < <(cut -f1 "$COUNTS")
  else
    # TABLE DATA + SEQUENCE SET entries of public, app and auth (minus auth's own
    # migration table). storage.* and supabase_migrations.* are rebuilt by db push/uploads.
    pg pg_restore --list "$in_dump" | awk '
      /^[0-9]+; / {
        kind = $4 " " $5; schema = $6; name = $7
        if (kind != "TABLE DATA" && kind != "SEQUENCE SET") next
        if (schema != "public" && schema != "app" && schema != "auth") next
        if (schema == "auth" && name == "schema_migrations") next
        print
      }' >"$list"
    mapfile -t tables < <(awk '$4" "$5 == "TABLE DATA" { print $6 "." $7 }' "$list")
    (( ${#tables[@]} )) || die "no tables to restore found in the dump"

    # Same schema version? (columns must match for the data to load)
    local want have
    want=$(meta latest_migration)
    have=$(pg psql -X -At -c "select coalesce(max(version), 'none') from supabase_migrations.schema_migrations" 2>/dev/null || echo none)
    if [[ -n "$want" && "$want" != "$have" ]]; then
      (( FORCE )) || die "backup was made at migration $want but the target is at $have. Push the migrations of the app version that made the backup (git checkout <that commit>; supabase db push), or add --force"
      warn "migration mismatch (backup $want, target $have) — continuing because of --force"
    fi
    for t in "${tables[@]}"; do
      [[ "$(pg psql -X -At -c "select to_regclass('$t') is not null")" == t ]] || die "table $t does not exist in the target; run supabase db push first"
    done

    log "data: emptying ${#tables[@]} tables and loading the backup (single transaction)"
    local truncate; truncate=$(printf '%s, ' "${tables[@]}"); truncate=${truncate%, }
    {
      printf '\\set ON_ERROR_STOP on\nBEGIN;\nSET LOCAL session_replication_role = replica;\nSET LOCAL statement_timeout = 0;\n'
      printf 'TRUNCATE TABLE %s;\n' "$truncate"
      pg pg_restore --data-only --use-list=/dev/stdin --file=- "$in_dump" <"$list" \
        || echo "SELECT 1/0; -- pg_restore failed, abort"
      printf 'COMMIT;\n'
    } | pg psql -X -q -v ON_ERROR_STOP=1 >/dev/null || die "restore failed; the transaction was rolled back (target unchanged)"
  fi

  verify_counts "${tables[@]}"
}

pg_restore_with_list() { # list-file in-dump  (full mode)
  pg pg_restore --no-owner --single-transaction --exit-on-error --use-list=/dev/stdin \
    --dbname="$PGDATABASE" "$2" <"$1"
}

verify_counts() {
  local bad=0 checked=0 t expected actual
  for t in "$@"; do
    expected=$(awk -F'\t' -v t="$t" '$1 == t { print $2 }' "$COUNTS")
    [[ -n "$expected" ]] || continue
    actual=$(pg psql -X -At -c "select count(*) from $t") || actual="?"
    checked=$((checked + 1))
    if [[ "$actual" != "$expected" ]]; then warn "rows differ: $t backup=$expected restored=$actual"; bad=$((bad + 1)); fi
  done
  (( bad == 0 )) || die "$bad of $checked tables have different row counts"
  log "verify: row counts match the backup for all $checked tables"
}

# ---------------------------------------------------------------------------------------
content_type() {
  case "${1,,}" in
    *.pdf) echo application/pdf ;;
    *.jpg|*.jpeg) echo image/jpeg ;;
    *.png) echo image/png ;;
    *.webp) echo image/webp ;;
    *) echo application/octet-stream ;;
  esac
}

restore_storage() {
  local mirror
  mirror=$(readlink -f "$(dirname "$DUMP")/../../storage")
  [[ -d "$mirror" ]] || die "storage mirror not found at $mirror"
  if (( ! DRY_RUN )); then
    ask_secret RESTORE_SUPABASE_URL "Target Supabase URL (https://<ref>.supabase.co)"
    ask_secret RESTORE_SUPABASE_SECRET_KEY "Target Supabase SECRET key (hidden)"
    STORAGE_KEY=$RESTORE_SUPABASE_SECRET_KEY
    log "storage: uploading to $RESTORE_SUPABASE_URL (existing files are never overwritten)"
    confirm "$RESTORE_SUPABASE_URL"
  fi
  local manifest bucket rc=0
  for manifest in "$BASE".storage-*.tsv; do
    [[ -f "$manifest" ]] || { warn "no object list next to the dump; nothing to upload"; return 0; }
    bucket=${manifest##*.storage-}; bucket=${bucket%.tsv}
    local total=0 up=0 present=0 missing=0 failed=0 name size file code resp
    resp=$(mktemp)
    while IFS=$'\t' read -r name size; do
      [[ -n "$name" ]] || continue
      total=$((total + 1))
      safe_object_name "$name" || { failed=$((failed + 1)); continue; }
      file="$mirror/$bucket/$name"
      [[ -f "$file" ]] || { warn "storage: file missing from the mirror: $bucket/$name"; missing=$((missing + 1)); continue; }
      if (( DRY_RUN )); then echo "would upload: $bucket/$name ($size bytes)"; continue; fi
      code=$(storage_curl -X POST \
        -H "Content-Type: $(content_type "$name")" -H "x-upsert: false" -H "cache-control: max-age=3600" \
        --data-binary @"$file" --output "$resp" --write-out '%{http_code}' \
        "${RESTORE_SUPABASE_URL%/}/storage/v1/object/$bucket/$(encode_path "$name")") || code=000
      if [[ "$code" == 200 ]]; then up=$((up + 1))
      elif grep -q -i -E 'duplicate|already exists' "$resp"; then present=$((present + 1))
      else warn "storage: upload failed (HTTP $code) for $bucket/$name"; failed=$((failed + 1))
      fi
    done <"$manifest"
    rm -f "$resp"
    log "storage: bucket $bucket: $total objects, $up uploaded, $present already present, $missing missing locally, $failed failed$( (( DRY_RUN )) && echo ' (dry run)')"
    (( failed == 0 && missing == 0 )) || rc=1
  done
  return $rc
}

# ---------------------------------------------------------------------------------------
if (( DB )); then restore_db; fi
if (( STORAGE )); then restore_storage || die "storage restore finished with errors"; fi
log "restore finished"
