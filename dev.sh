#!/usr/bin/env bash
#
# Start the API and the web app together, in one terminal.
#
#   Run: ./dev.sh   (or: npm run dev)
#
# Both logs stream here, prefixed [api] and [web]; Ctrl-C stops both. If one
# side dies the other is stopped too, so you never debug half a stack.
#
# PostgreSQL and Redis are started first when they are not already up — the
# API will not boot without them. Nothing else is touched: no migrations, no
# seeding, no engine build. Those stay explicit (see docs/RUNNING.md).
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT" || exit 1

API_PORT=3001
WEB_PORT=5173

BLU=$'\033[34m'; MAG=$'\033[35m'; RED=$'\033[31m'; YEL=$'\033[33m'
DIM=$'\033[2m'; BLD=$'\033[1m'; OFF=$'\033[0m'
die()  { printf '%serror%s  %s\n' "$RED" "$OFF" "$*" >&2; exit 1; }
warn() { printf '%swarn%s   %s\n' "$YEL" "$OFF" "$*" >&2; }
note() { printf '%s%s%s\n' "$DIM" "$*" "$OFF"; }

# --- preflight -------------------------------------------------------------

[ -f api/.env ]   || die "api/.env is missing — cp .env.example api/.env"
[ -d node_modules ] || die "dependencies are not installed — npm install"

port_busy() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }
port_busy "$API_PORT" && die "port $API_PORT is in use — an API is already running"
port_busy "$WEB_PORT" && die "port $WEB_PORT is in use — a web dev server is already running"

docker info >/dev/null 2>&1 || die "Docker is not running — start Docker Desktop"

running() { [ -n "$(docker compose ps -q --status running "$1" 2>/dev/null)" ]; }
for svc in postgres redis; do
  if ! running "$svc"; then
    note "starting $svc …"
    docker compose up -d --wait "$svc" >/dev/null 2>&1 || die "docker compose up $svc failed"
  fi
done

# A configured-but-absent engine fails silently: orders sit PENDING with the
# customer's USDT locked. Worth one line here rather than a puzzled hour.
if grep -qE '^ROOTER_BASE_URL=.' api/.env && ! running engine; then
  warn "api/.env points at the fulfilment engine, but it is not running"
  warn "store orders will hang — docker compose up -d --wait engine"
fi

# --- run -------------------------------------------------------------------

set -m   # each child leads its own process group, so Ctrl-C can take its tree

PGIDS=""

# stdin is /dev/null on purpose: a backgrounded process group that reads the
# terminal gets SIGTTIN and stops dead. It also keeps Vite from binding its
# keyboard shortcuts, which would be unreachable from here anyway.
run() {
  local name="$1" color="$2"; shift 2
  FORCE_COLOR=1 "$@" </dev/null 2>&1 \
    | awk -v p="${color}[${name}]${OFF} " '{ print p $0; fflush() }' &
  PGIDS="$PGIDS $(ps -o pgid= -p $! | tr -d ' ')"
}

cleanup() {
  trap - INT TERM EXIT
  for g in $PGIDS; do kill -TERM "-$g" 2>/dev/null; done
  wait 2>/dev/null

  # A pgid captured at launch can be stale by the time it is used: `nest
  # --watch` respawns its server on each rebuild, and the replacement is not
  # always in the group we recorded. What survives is an orphan that the next
  # run's preflight refuses to start around, so sweep by port as well.
  #
  # Safe to kill unconditionally: preflight already died if either port was
  # busy before we started, so anything listening now is ours.
  local left
  left="$(lsof -ti "tcp:$API_PORT" -i "tcp:$WEB_PORT" -sTCP:LISTEN 2>/dev/null)"
  [ -n "$left" ] && kill -TERM $left 2>/dev/null
  return 0
}

# Ctrl-C has to exit from the handler: a bash trap returns to where it was
# interrupted, and the watch loop below would then report the stop as a crash.
on_signal() { cleanup; printf '\n%sboth stopped%s\n' "$DIM" "$OFF"; exit 130; }
trap on_signal INT TERM
trap cleanup EXIT

run api "$BLU" npm run dev:api
run web "$MAG" npm run dev:web

# Job control has done its job — both children lead their own groups now.
# Left on, it also hands the terminal's foreground to every later command,
# including the watch loop's `sleep`. Ctrl-C would then reach that sleep and
# never this script, so the trap below would not fire and the loop would just
# start another one.
set +m

printf '\n  %sweb%s  http://localhost:%s   %s← open this one%s\n' "$BLD" "$OFF" "$WEB_PORT" "$DIM" "$OFF"
printf '  %sapi%s  http://localhost:%s   %sswagger at /api/docs%s\n\n' "$BLD" "$OFF" "$API_PORT" "$DIM" "$OFF"

while :; do
  for g in $PGIDS; do
    # The EXIT trap stops whatever is left standing.
    kill -0 "-$g" 2>/dev/null || die "one side exited — stopping the other"
  done
  sleep 1
done
