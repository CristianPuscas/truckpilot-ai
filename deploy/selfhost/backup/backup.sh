#!/usr/bin/env bash
# TruckPilot AI — backup for Supabase Free (no automatic backups there).
# docs/SELF_HOSTING.md §"Backup". Run as root from cron (deploy/selfhost/cron/truckpilot-cron).
#
#   backup.sh                 database + documents
#   backup.sh --db-only       database only
#   backup.sh --storage-only  documents only
#
# Settings: /etc/truckpilot/ops.env (root:root, chmod 600; TRUCKPILOT_OPS_ENV overrides).
# Environment variables of the same name win over the file.
#   SUPABASE_DB_URL      Session pooler connection string (Dashboard -> Connect ->
#                        "Session pooler", port 5432), with the database password.
#   SUPABASE_URL         https://<project-ref>.supabase.co   (documents export)
#   SUPABASE_SECRET_KEY  secret / service_role key            (documents export)
#   BACKUP_DIR           default /var/backups/truckpilot
#   KEEP_DAILY=14  KEEP_WEEKLY=8
#   RCLONE_REMOTE        optional, e.g. gdrive:truckpilot-backup (configured with `rclone config`)
#   BACKUP_SCHEMAS       default "public app auth storage supabase_migrations"
#   STORAGE_BUCKETS      default "documents"
#   PG_IMAGE             default postgres:17-alpine (client >= server major version)
#
# Output (BACKUP_DIR):
#   db/daily/truckpilot-db-<UTC>.dump           pg_dump custom format (gzip-compressed inside;
#                                               restore whole or per table with pg_restore)
#   db/daily/truckpilot-db-<UTC>.counts.tsv     rows per table, read back FROM the dump (verifies it)
#   db/daily/truckpilot-db-<UTC>.meta           source, versions, latest migration
#   db/daily/truckpilot-db-<UTC>.storage-<bucket>.tsv   object list at backup time
#   db/weekly/...                               Sunday copies (hard links), KEEP_WEEKLY kept
#   storage/<bucket>/<object path>              incremental mirror of the files (new files are
#                                               downloaded; files deleted in the app are kept)
set -Eeuo pipefail
umask 077

SCRIPT_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

DO_DB=1 DO_STORAGE=1
case "${1-}" in
  "") ;;
  --db-only) DO_STORAGE=0 ;;
  --storage-only) DO_DB=0 ;;
  -h|--help) sed -n '2,32p' "$0"; exit 0 ;;
  *) die "unknown option: $1 (use --db-only or --storage-only)" ;;
esac

check_ops_file_mode
need curl curl
need jq jq
need flock util-linux
[[ -n "${PG_BIN_DIR-}" ]] || need docker docker.io

BACKUP_DIR=$(ops_var BACKUP_DIR /var/backups/truckpilot)
KEEP_DAILY=$(ops_var KEEP_DAILY 14)
KEEP_WEEKLY=$(ops_var KEEP_WEEKLY 8)
RCLONE_REMOTE=$(ops_var RCLONE_REMOTE "")
BACKUP_SCHEMAS=$(ops_var BACKUP_SCHEMAS "public app auth storage supabase_migrations")
STORAGE_BUCKETS=$(ops_var STORAGE_BUCKETS documents)
DB_URL=$(ops_var SUPABASE_DB_URL "")
STORAGE_URL=$(ops_var SUPABASE_URL "$(ops_var NEXT_PUBLIC_SUPABASE_URL "")")
STORAGE_KEY=$(ops_var SUPABASE_SECRET_KEY "$(ops_var SUPABASE_SERVICE_ROLE_KEY "")")
STORAGE_URL=${STORAGE_URL%/}

[[ "$KEEP_DAILY" =~ ^[1-9][0-9]*$ && "$KEEP_WEEKLY" =~ ^[0-9]+$ ]] || die "KEEP_DAILY / KEEP_WEEKLY must be numbers"
[[ -n "$DB_URL" ]] || die "SUPABASE_DB_URL is not set (in $TP_OPS_ENV)"
parse_db_url "$DB_URL"
unset DB_URL

DAILY="$BACKUP_DIR/db/daily" WEEKLY="$BACKUP_DIR/db/weekly" MIRROR="$BACKUP_DIR/storage"
mkdir -p "$DAILY" "$WEEKLY" "$MIRROR"
chmod 700 "$BACKUP_DIR"

exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || die "another backup is running"

free_kb=$(df -Pk "$BACKUP_DIR" | awk 'NR==2 {print $4}')
(( free_kb > 1048576 )) || warn "less than 1 GB free in $BACKUP_DIR"

TS=$(date -u +%Y%m%dT%H%M%SZ)
BASE="$DAILY/truckpilot-db-$TS"
FAILED=0

# ---------------------------------------------------------------------------------------
backup_database() {
  local schema_args=() s
  for s in $BACKUP_SCHEMAS; do
    [[ "$s" =~ ^[a-z_][a-z0-9_]*$ ]] || die "invalid schema name in BACKUP_SCHEMAS: $s"
    schema_args+=(--schema="$s")
  done

  log "database: dumping $(describe_db) [schemas: $BACKUP_SCHEMAS]"
  # Functions called as `f || ...` run without errexit: every step checks its own result.
  if ! pg pg_dump --format=custom --compress=6 --lock-wait-timeout=120s --no-comments \
      "${schema_args[@]}" >"$BASE.dump.partial"; then
    rm -f "$BASE.dump.partial"; warn "database: pg_dump FAILED"; return 1
  fi
  mv "$BASE.dump.partial" "$BASE.dump" || return 1

  # Verify: read the whole archive back and count the rows of every table in it.
  PG_MOUNT=$DAILY
  local in_dump; in_dump=$(pg_path "$BASE.dump")
  pg pg_restore --data-only --file=- "$in_dump" | awk -v OFS='\t' '
    /^COPY / { table = $2; n = 0; incopy = 1; next }
    incopy && $0 == "\\." { print table, n; incopy = 0; next }
    incopy { n++ }
    END { if (incopy) exit 3 }' >"$BASE.counts.tsv" \
    || { FAILED=1; warn "database: the dump could not be read back completely"; return 1; }

  local header latest rows tables
  header=$(pg pg_restore --list "$in_dump" | sed -n 's/^;[[:space:]]*\(Dumped from database version\|Dumped by pg_dump version\):[[:space:]]*/\1=/p')
  latest=$(pg pg_restore --data-only --table=schema_migrations --schema=supabase_migrations --file=- "$in_dump" 2>/dev/null \
    | awk '/^COPY /{c=1;next} c && $0=="\\."{c=0} c {print $1}' | sort | tail -n 1)
  rows=$(awk -F'\t' '{s+=$2} END {print s+0}' "$BASE.counts.tsv")
  tables=$(wc -l <"$BASE.counts.tsv" | tr -d ' ')
  {
    echo "created_utc=$TS"
    echo "source=$(describe_db)"
    echo "schemas=$BACKUP_SCHEMAS"
    printf '%s\n' "$header" | sed 's/^Dumped from database version=/server_version=/; s/^Dumped by pg_dump version=/pg_dump_version=/'
    echo "latest_migration=${latest:-unknown}"
    echo "tables=$tables"
    echo "rows=$rows"
    echo "size_bytes=$(stat -c %s "$BASE.dump" 2>/dev/null || stat -f %z "$BASE.dump")"
  } >"$BASE.meta"
  log "database: OK $(basename "$BASE.dump") ($(du -h "$BASE.dump" | cut -f1), $tables tables, $rows rows, latest migration ${latest:-unknown})"
}

# ---------------------------------------------------------------------------------------
backup_bucket() {
  local bucket=$1
  [[ "$bucket" =~ ^[a-z0-9][a-z0-9._-]*$ ]] || die "invalid bucket name: $bucket"
  local manifest dest_root="$MIRROR/$bucket"
  # Next to the dump (what existed at backup time); in --storage-only runs in the mirror.
  if (( DO_DB )); then manifest="$BASE.storage-$bucket.tsv"; else manifest="$MIRROR/$bucket.manifest.tsv"; fi
  mkdir -p "$dest_root" || return 1

  # The object list comes from the database (storage.objects): one query, no recursive
  # folder listing through the API.
  if ! pg psql -X -q -At -F $'\t' -v ON_ERROR_STOP=1 -c \
      "select name, coalesce((metadata->>'size')::bigint, -1) from storage.objects where bucket_id = '$bucket' order by name" \
      >"$manifest.partial"; then
    rm -f "$manifest.partial"; warn "storage: could not list bucket $bucket"; return 1
  fi
  mv "$manifest.partial" "$manifest" || return 1

  local total=0 fetched=0 skipped=0 failed=0 name size dest url have
  while IFS=$'\t' read -r name size; do
    [[ -n "$name" ]] || continue
    total=$((total + 1))
    if ! safe_object_name "$name"; then warn "storage: skipping unsafe object name in $bucket"; failed=$((failed + 1)); continue; fi
    dest="$dest_root/$name"
    if [[ -f "$dest" ]]; then
      have=$(stat -c %s "$dest" 2>/dev/null || stat -f %z "$dest")
      if [[ "$size" == "-1" || "$have" == "$size" ]]; then skipped=$((skipped + 1)); continue; fi
    fi
    mkdir -p "$(dirname "$dest")" || { failed=$((failed + 1)); continue; }
    url="$STORAGE_URL/storage/v1/object/authenticated/$bucket/$(encode_path "$name")"
    if storage_curl --fail --output "$dest.partial" "$url"; then
      have=$(stat -c %s "$dest.partial" 2>/dev/null || stat -f %z "$dest.partial")
      if [[ "$size" != "-1" && "$have" != "$size" ]]; then
        warn "storage: size mismatch for an object in $bucket (expected $size, got $have)"
        rm -f "$dest.partial"; failed=$((failed + 1)); continue
      fi
      mv "$dest.partial" "$dest" && fetched=$((fetched + 1)) || failed=$((failed + 1))
    else
      rm -f "$dest.partial"; failed=$((failed + 1))
    fi
  done <"$manifest"

  log "storage: bucket $bucket: $total objects, $fetched downloaded, $skipped already present, $failed failed"
  (( failed == 0 )) || return 1
}

backup_storage() {
  if [[ -z "$STORAGE_URL" || -z "$STORAGE_KEY" ]]; then
    warn "storage: SUPABASE_URL / SUPABASE_SECRET_KEY not set; documents are NOT backed up"
    return 1
  fi
  local b rc=0
  for b in $STORAGE_BUCKETS; do backup_bucket "$b" || rc=1; done
  return $rc
}

# ---------------------------------------------------------------------------------------
# prune DIR KEEP: keep the newest KEEP backups (names sort by time), with their sidecars.
prune() {
  local dir=$1 keep=$2 f
  find "$dir" -maxdepth 1 -name 'truckpilot-db-*.dump' -printf '%f\n' 2>/dev/null | sort -r | tail -n +"$((keep + 1))" |
    while read -r f; do
      rm -f -- "$dir/${f%.dump}".*
      log "retention: removed ${f%.dump} from $(basename "$dir")"
    done
}

weekly_copy() {
  [[ -f "$BASE.dump" ]] || return 0
  (( KEEP_WEEKLY > 0 )) || return 0
  local recent
  recent=$(find "$WEEKLY" -maxdepth 1 -name 'truckpilot-db-*.dump' -mtime -6 -print -quit)
  if [[ "$(date -u +%u)" == 7 || -z "$recent" ]]; then
    local f
    for f in "$BASE".*; do ln -f "$f" "$WEEKLY/" 2>/dev/null || cp -p "$f" "$WEEKLY/"; done
    log "weekly: kept $(basename "$BASE")"
  fi
}

offsite_copy() {
  [[ -n "$RCLONE_REMOTE" ]] || return 0
  command -v rclone >/dev/null || { warn "RCLONE_REMOTE is set but rclone is not installed"; return 1; }
  log "offsite: copying to $RCLONE_REMOTE"
  rclone copy --quiet "$BACKUP_DIR/db" "$RCLONE_REMOTE/db" || return 1
  rclone copy --quiet "$BACKUP_DIR/storage" "$RCLONE_REMOTE/storage" || return 1
  # Same retention on the remote, by age (never by comparing with the local folder).
  rclone delete --quiet --min-age "$((KEEP_DAILY + 1))d" "$RCLONE_REMOTE/db/daily" || true
  rclone delete --quiet --min-age "$((KEEP_WEEKLY * 7 + 1))d" "$RCLONE_REMOTE/db/weekly" || true
  log "offsite: OK"
}

# ---------------------------------------------------------------------------------------
if (( DO_DB )); then backup_database || FAILED=1; fi
if (( DO_STORAGE )); then backup_storage || FAILED=1; fi
if (( DO_DB )); then
  weekly_copy
  prune "$DAILY" "$KEEP_DAILY"
  prune "$WEEKLY" "$KEEP_WEEKLY"
fi
offsite_copy || FAILED=1

if (( FAILED )); then log "backup FINISHED WITH ERRORS"; exit 1; fi
log "backup finished OK ($BACKUP_DIR)"
