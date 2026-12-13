#!/usr/bin/env bash
#
# Green-light check before demonstrating a live purchase to a client.
#
#   Run: api/scripts/rooter-demo-preflight.sh [product-keyword]
#
# Every RED below is something that fails *in front of the client*, so run
# this twice: once an hour before (time to fix), once five minutes before
# (Rooter's 500s are transient and the catalogue goes stale).
#
# It reads and reports. It buys nothing and changes nothing.
set -uo pipefail

ENGINE="${ENGINE:-http://localhost:8001}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
KEYWORD="${1:-flipkart-gift-cards}"

RED=$'\033[31m'; GRN=$'\033[32m'; YEL=$'\033[33m'; DIM=$'\033[2m'; BLD=$'\033[1m'; OFF=$'\033[0m'
FAILED=0
pass() { printf '  %sGREEN%s  %s\n' "$GRN" "$OFF" "$*"; }
fail() { printf '  %sRED%s    %s\n' "$RED" "$OFF" "$*"; FAILED=$((FAILED+1)); }
warn() { printf '  %sAMBER%s  %s\n' "$YEL" "$OFF" "$*"; }
head_() { printf '\n%s%s%s\n' "$BLD" "$*" "$OFF"; }

envval() { grep -E "^$2=" "$1" 2>/dev/null | head -1 | cut -d= -f2- || true; }

WS="$(envval "$ROOT/engine/.env" WEBSITE_API_SECRET)"
AS="$(envval "$ROOT/engine/.env" ADMIN_API_SECRET)"
TOL="$(envval "$ROOT/engine/.env" PRICE_TOLERANCE_INR)"
THRESH="$(envval "$ROOT/engine/.env" UI_DRIFT_ALERT_THRESHOLD)"

head_ "1. Engine"

HEALTH="$(curl -s -m 8 "$ENGINE/api/v1/health" 2>/dev/null)"
if [ -z "$HEALTH" ]; then
  fail "not answering on $ENGINE — docker compose up -d engine"
  echo; exit 1
fi

MODE="$(jq -r .mode <<<"$HEALTH")"
case "$MODE" in
  LIVE)    pass "mode LIVE — a purchase will spend real money" ;;
  DRY_RUN) warn "mode DRY_RUN — rehearsal only; flip before the demo" ;;
  *)       fail "unexpected mode $MODE" ;;
esac

[ "$(jq -r .purchases_paused <<<"$HEALTH")" = "false" ] \
  && pass "purchases not paused" \
  || fail "purchases PAUSED — POST /api/v1/admin/resume"

[ "$(jq -r .catalog_sync_stale <<<"$HEALTH")" = "false" ] \
  && pass "catalogue fresh (synced $(jq -r .last_sync_at <<<"$HEALTH"))" \
  || fail "catalogue STALE — POST /api/v1/admin/sync"

head_ "2. Rooter account"

ACC="$(curl -s -m 10 -H "X-Admin-Secret: $AS" "$ENGINE/api/v1/admin/accounts" 2>/dev/null)"
if ! jq -e .accounts >/dev/null 2>&1 <<<"$ACC"; then
  fail "admin secret refused"
else
  ROW="$(jq -c '[.accounts[] | select(.is_active and .is_healthy and (.is_busy|not)
                 and (.is_in_cooldown|not) and .has_session_file)] | first // empty' <<<"$ACC")"
  if [ -z "$ROW" ]; then
    fail "no account is active+healthy+idle+logged-in — re-import the cookie"
    jq -c '.accounts[] | {id,is_healthy,is_busy,is_in_cooldown,has_session_file,health_note}' <<<"$ACC" \
      | sed 's/^/         /'
  else
    pass "account #$(jq -r .id <<<"$ROW") ready — $(jq -r .health_note <<<"$ROW")"
    BUDGET="$(jq -r .available_balance <<<"$ROW")"
    printf '  %sNOTE%s   engine thinks it holds ₹%s. This is a number somebody typed,\n' "$DIM" "$OFF" "$BUDGET"
    printf '         not a reading — the engine cannot see the real wallet.\n'
    printf '         %sConfirm the real balance on shop.rooter.gg yourself.%s\n' "$BLD" "$OFF"
  fi
fi

head_ "3. Product: $KEYWORD"

CATALOG="$(curl -s -m 15 -H "X-Admin-Secret: $AS" "$ENGINE/api/v1/admin/catalog" 2>/dev/null)"
PROD="$(jq -c --arg k "$KEYWORD" \
  '(if type=="object" then .products else . end)[] | select(.keyword == $k)' \
  <<<"$CATALOG" 2>/dev/null)"

if [ -z "$PROD" ]; then
  fail "'$KEYWORD' is not in the engine's catalogue"
else
  if [ "$(jq -r .is_active <<<"$PROD")" = "true" ]; then
    pass "active and sellable"
  else
    fail "INACTIVE — order POST will answer 400 'Unknown or inactive product keyword'"
    printf '         reason: %s\n' "$(jq -r '.auto_paused_reason // "—"' <<<"$PROD")"
    printf '         fix:    curl -s -X PATCH %s/api/v1/admin/products/%s \\\n' "$ENGINE" "$KEYWORD"
    printf '                   -H "X-Admin-Secret: $AS" -H '"'"'Content-Type: application/json'"'"' \\\n'
    printf '                   -d '"'"'{"is_active":true}'"'"'\n'
  fi

  DRIFT="$(jq -r '.ui_drift_count // 0' <<<"$PROD")"
  if [ "$DRIFT" -eq 0 ]; then
    pass "UI-drift strikes 0 of $THRESH"
  else
    fail "UI-drift strikes $DRIFT of $THRESH — $((THRESH-DRIFT)) more failure(s) auto-pauses it mid-demo"
    printf '         clear it: curl -s -X PATCH %s/api/v1/admin/products/%s \\\n' "$ENGINE" "$KEYWORD"
    printf '                     -H "X-Admin-Secret: $AS" -H '"'"'Content-Type: application/json'"'"' \\\n'
    printf '                     -d '"'"'{"is_active":true}'"'"'   # resets the counter to 0\n'
  fi
fi

head_ "4. The pack you will buy"

PICK="$(curl -s -m 15 "$ENGINE/api/v1/prices" 2>/dev/null \
  | jq -c --arg k "$KEYWORD" '
      [ .prices[] | select(.keyword == $k) | .packs[] | select(.in_stock) ]
      | sort_by(.rooter_payable_price) | first // empty' 2>/dev/null)"

if [ -z "$PICK" ]; then
  fail "no in-stock pack for $KEYWORD"
else
  PACK_ID="$(jq -r .pack_id <<<"$PICK")"
  PAY="$(jq -r .rooter_payable_price <<<"$PICK")"
  FACE="$(jq -r .face_value <<<"$PICK")"
  CEIL="$(awk -v a="$PAY" -v b="$TOL" 'BEGIN{printf "%.2f", a+b}')"
  pass "pack $PACK_ID — ₹$FACE face, ₹$PAY expected"
  printf '  %sNOTE%s   the price guard only aborts ABOVE expected+tolerance, so this\n' "$DIM" "$OFF"
  printf '         can charge up to %s₹%s%s. Have that in the wallet.\n' "$BLD" "$CEIL" "$OFF"
fi

head_ "5. Rooter itself"

for path in "/" "/product/$KEYWORD"; do
  CODE="$(curl -s -o /dev/null -m 20 -w '%{http_code}' -A 'Mozilla/5.0' "https://shop.rooter.gg$path")"
  [ "$CODE" = "200" ] \
    && pass "shop.rooter.gg$path → 200" \
    || fail "shop.rooter.gg$path → $CODE — Rooter is wobbling, do not demo yet"
done

head_ "Verdict"
if [ "$FAILED" -eq 0 ]; then
  printf '  %sAll green.%s Rehearse once in DRY_RUN with this exact pack before going LIVE.\n\n' "$GRN" "$OFF"
else
  printf '  %s%d check(s) RED.%s Fix them before the client sits down.\n\n' "$RED" "$FAILED" "$OFF"
  exit 1
fi
