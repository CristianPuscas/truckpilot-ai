# shellcheck shell=bash
# TruckPilot AI — helpers shared by backup.sh and restore.sh (sourced, not executed).
# Secrets are read from a root-only KEY=value file (parsed, never sourced) and handed to
# child processes through environment variables or stdin, never on a command line.

TP_OPS_ENV="${TRUCKPILOT_OPS_ENV:-/etc/truckpilot/ops.env}"
PG_IMAGE="${PG_IMAGE:-postgres:17-alpine}"

log()  { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
warn() { log "WARN: $*"; }
die()  { log "ERROR: $*"; exit 1; }

# ops_var NAME [DEFAULT]: environment wins, then the ops file, then DEFAULT.
ops_var() {
  local name=$1 default=${2-} value=""
  if [[ -n "${!name-}" ]]; then printf '%s' "${!name}"; return; fi
  if [[ -r "$TP_OPS_ENV" ]]; then
    value=$(sed -n "s/^[[:space:]]*$name[[:space:]]*=[[:space:]]*//p" "$TP_OPS_ENV" | tail -n 1 \
      | sed -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/")
  fi
  printf '%s' "${value:-$default}"
}

check_ops_file_mode() {
  [[ -e "$TP_OPS_ENV" ]] || return 0
  local perms
  perms=$(stat -c '%a' "$TP_OPS_ENV" 2>/dev/null || stat -f '%Lp' "$TP_OPS_ENV")
  [[ "$perms" == *00 ]] || die "$TP_OPS_ENV is readable by other users (mode $perms): chmod 600 $TP_OPS_ENV"
}

urldecode() { local s=${1//%/\\x}; printf '%b' "$s"; }

# parse_db_url URL -> exports PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE.
# Accepts postgresql://user:password@host:port/db?sslmode=... (the password may be
# URL-encoded; a raw "@" in it also works because the LAST "@" separates the host).
parse_db_url() {
  local url=$1
  local re='^postgres(ql)?://([^:@/]+)(:(.*))?@(\[[0-9a-fA-F:]+\]|[^@:/?]+)(:([0-9]+))?(/([^?]*))?(\?(.*))?$'
  [[ "$url" =~ $re ]] || die "database URL is not of the form postgresql://user:password@host:port/database"
  PGUSER=$(urldecode "${BASH_REMATCH[2]}")
  PGPASSWORD=$(urldecode "${BASH_REMATCH[4]}")
  PGHOST=${BASH_REMATCH[5]}; PGHOST=${PGHOST#[}; PGHOST=${PGHOST%]}
  PGPORT=${BASH_REMATCH[7]:-5432}
  PGDATABASE=$(urldecode "${BASH_REMATCH[9]:-postgres}"); PGDATABASE=${PGDATABASE:-postgres}
  local query=${BASH_REMATCH[11]-} sslmode=""
  if [[ "$query" =~ (^|&)sslmode=([a-z-]+) ]]; then sslmode=${BASH_REMATCH[2]}; fi
  case "$PGHOST" in
    localhost|127.0.0.1|::1|host.docker.internal) PGSSLMODE=${sslmode:-prefer} ;;
    *) PGSSLMODE=${sslmode:-require} ;;
  esac
  export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE
  export PGAPPNAME=truckpilot-backup PGCONNECT_TIMEOUT=20
}

describe_db() { printf '%s@%s:%s/%s' "$PGUSER" "$PGHOST" "$PGPORT" "$PGDATABASE"; }

# pg TOOL ARGS... — runs a PostgreSQL client tool. Default: the official postgres image
# (matching major version, works on arm64/amd64, nothing to install). PG_BIN_DIR=/usr/lib/
# postgresql/17/bin uses local binaries instead. Connection settings travel as PG*
# environment variables (names only on the docker command line). PG_MOUNT (host dir) is
# mounted read-only at /work for tools that read a dump file.
pg() {
  local tool=$1; shift
  if [[ -n "${PG_BIN_DIR-}" ]]; then
    "$PG_BIN_DIR/$tool" "$@"
    return
  fi
  local mount=()
  [[ -n "${PG_MOUNT-}" ]] && mount=(-v "$PG_MOUNT:/work:ro")
  docker run --rm -i --network host --log-driver none \
    -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE -e PGAPPNAME -e PGCONNECT_TIMEOUT \
    "${mount[@]}" "$PG_IMAGE" "$tool" "$@"
}

# Path inside the pg() environment for a host file under PG_MOUNT.
pg_path() {
  if [[ -n "${PG_BIN_DIR-}" ]]; then printf '%s' "$1"; else printf '/work/%s' "${1#"$PG_MOUNT"/}"; fi
}

# storage_curl ARGS... — curl with the Supabase secret key in headers, passed as a curl
# config on stdin (printf is a shell builtin: the key never shows up in ps).
# New keys (sb_secret_...) go in "apikey" only; legacy JWT keys also as Bearer token.
storage_curl() {
  local key=$STORAGE_KEY
  [[ "$key" == *'"'* || "$key" == *'\'* ]] && die "Supabase secret key contains quotes/backslashes"
  {
    printf 'header = "apikey: %s"\n' "$key"
    [[ "$key" == sb_* ]] || printf 'header = "Authorization: Bearer %s"\n' "$key"
  } | curl --config - --silent --show-error --connect-timeout 20 --max-time 600 "$@"
}

# Percent-encode each segment of an object path.
encode_path() { jq -rn --arg p "$1" '$p | split("/") | map(@uri) | join("/")'; }

# Object names come from the database: refuse anything that could escape the target dir.
safe_object_name() {
  local n=$1
  [[ -n "$n" && "$n" != /* && "$n" != *$'\n'* && "$n" != *$'\r'* ]] || return 1
  [[ "/$n/" != *"/../"* && "/$n/" != *"/./"* && "$n" != *"//"* ]] || return 1
}

need() { command -v "$1" >/dev/null 2>&1 || die "missing command: $1 (sudo apt-get install -y $2)"; }
