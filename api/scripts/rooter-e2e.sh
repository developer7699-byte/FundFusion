#!/usr/bin/env bash
#
# One real gift card purchase, end to end, against the vendored engine.
#
#   Run: api/scripts/rooter-e2e.sh [product-keyword] [player-id]
#
# The player id is for a game top-up, which is delivered into a player's
# account rather than handed back as a code. On DRY_RUN the engine returns
# before the Pay click and never contacts the game, so any made-up id
# exercises the path; a real one proves nothing here and belongs in the
# manual testing notes, never in this repository.
#
# Walks the path a shopper walks — sign up, enrol an authenticator, read the
# catalogue, buy a pack, wait for the engine, reveal the code — using only
# curl, jq and node. Nothing here is a test double: the catalogue comes from
# the engine's live scrape of shop.rooter.gg, and the engine drives a real
# Chromium against a real logged-in Rooter account.
#
# What it never does is spend money. `DRY_RUN=true` on the engine returns at
# rooter_client.py:1641, one step before the Pay click, so the account's real
# wallet is untouched. Keep it that way: with DRY_RUN=false this script buys
# a gift card with real funds.
#
# Local databases only. It creates an account with a published password.
set -euo pipefail

API="${API:-http://localhost:3001/api}"
ENGINE="${ENGINE:-http://localhost:8001}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WANT_KEYWORD="${1:-}"
# A game top-up is delivered into a player's account, so it needs that
# account's id. Invented for a dry run; a real one belongs in the manual
# testing notes and never in this repository (DEPENDENCIES.md 5.4.2).
PLAYER_ID="${2:-}"

RED=$'\033[31m'; GRN=$'\033[32m'; YEL=$'\033[33m'; DIM=$'\033[2m'; OFF=$'\033[0m'
say()  { printf '\n%s==>%s %s\n' "$GRN" "$OFF" "$*"; }
note() { printf '%s    %s%s\n' "$DIM" "$*" "$OFF"; }
die()  { printf '\n%sxx%s %s\n' "$RED" "$OFF" "$*" >&2; exit 1; }
warn() { printf '%s !!%s %s\n' "$YEL" "$OFF" "$*" >&2; }

for tool in curl jq node; do
  command -v "$tool" >/dev/null || die "$tool is not installed."
done

envval() { # envval <file> <key>
  grep -E "^$2=" "$1" 2>/dev/null | head -1 | cut -d= -f2- || true
}

# ---------------------------------------------------------------- preflight

say "Preflight"

HEALTH="$(curl -sf -m 5 "$ENGINE/api/v1/health")" \
  || die "The engine is not answering on $ENGINE. Start it: docker compose up -d engine"

MODE="$(jq -r .mode <<<"$HEALTH")"
HEALTHY_ACCOUNTS="$(jq -r .accounts_healthy <<<"$HEALTH")"
PAUSED="$(jq -r .purchases_paused <<<"$HEALTH")"
STALE="$(jq -r .catalog_sync_stale <<<"$HEALTH")"

note "engine     mode=$MODE accounts_healthy=$HEALTHY_ACCOUNTS paused=$PAUSED stale=$STALE"

[ "$MODE" = "DRY_RUN" ] || warn "DRY_RUN is OFF. This script will spend real money."
[ "$PAUSED" = "false" ] || die "Purchases are paused on the engine. Resume before testing."
[ "$HEALTHY_ACCOUNTS" -ge 1 ] 2>/dev/null \
  || die "No Rooter account is logged in, so every order parks at QUEUED_PAUSED.
    Import a session cookie first — see the header of this script's sibling notes."

# An account must also be *funded* in the engine's own books: allocation tests
# available_balance >= rooter_payable_price (account_manager.py:314). That
# figure is notional — the engine cannot read the live Rooter wallet with the
# current session — and each completed order decrements it by the pack price.
ADMIN_SECRET="$(envval "$ROOT/engine/.env" ADMIN_API_SECRET)"
[ -n "$ADMIN_SECRET" ] || die "ADMIN_API_SECRET is not set in engine/.env."

ACCOUNTS="$(curl -sf -m 10 -H "X-Admin-Secret: $ADMIN_SECRET" \
  "$ENGINE/api/v1/admin/accounts")" || die "The engine refused the admin secret."
BUDGET="$(jq -r '[.accounts[] | select(.is_active and .is_healthy)
                 | .available_balance] | max // 0' <<<"$ACCOUNTS")"
note "engine     largest funded healthy account: ₹$BUDGET of notional budget"

API_CODE="$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$API/v1/store/catalogue" || true)"
case "$API_CODE" in
  401) note "api        up on $API" ;;
  000) die "The API is not answering on $API. Start it: npm run dev:api" ;;
  *)   die "GET /v1/store/catalogue answered $API_CODE unauthenticated; expected 401." ;;
esac

# ------------------------------------------------------------------ sign up

say "A shopper signs up"

EMAIL="rooter-e2e-$(date +%s)@demo.test"
PASSWORD='Demo-Passw0rd!'
EMAIL_CODE="$(envval "$ROOT/api/.env" OTP_STATIC_DEV)"
[ -n "$EMAIL_CODE" ] || die "OTP_STATIC_DEV is not set in api/.env; sign-up cannot complete."

# `emailSenderFrom` picks the real provider the moment RESEND_API_KEY is set,
# and without MAIL_FROM it sends as the shared onboarding@resend.dev, which
# Resend accepts only for the address owning the key. A @demo.test recipient
# comes back 403, becomes a PermanentEmailError inside otp.request, and
# surfaces as a bare 500 on register. OTP_STATIC_DEV already fixes the code,
# so the mail is dead weight here anyway.
# Reads the file, not the running process, so it can only warn about the
# common case. MAIL_OK=1 says the API you are pointing at was started without
# the key regardless of what the file says.
if [ -z "${MAIL_OK:-}" ] && [ -n "$(envval "$ROOT/api/.env" RESEND_API_KEY)" ]; then
  die "RESEND_API_KEY is set in api/.env, so register will 500 on a @demo.test
    address. Comment it out and restart the API — OTP_STATIC_DEV=$EMAIL_CODE
    makes the code fixed regardless, so no mail needs to go out.
    (Set MAIL_OK=1 if the API you are testing already runs without the key.)"
fi

post() { # post <path> <json> [token] [idempotency-key]
  local path="$1" body="$2" token="${3:-}" key="${4:-}"
  local -a h=(-H 'Content-Type: application/json')
  [ -n "$token" ] && h+=(-H "Authorization: Bearer $token")
  [ -n "$key" ] && h+=(-H "Idempotency-Key: $key")
  curl -s -m 60 -X POST "${h[@]}" -d "$body" "$API$path"
}

get() { # get <path> <token>
  curl -s -m 30 -H "Authorization: Bearer $2" "$API$1"
}

unwrap() { # unwrap <json> <label>
  local body="$1" label="$2"
  if [ "$(jq -r '.success // false' <<<"$body")" != "true" ]; then
    die "$label failed: $(jq -c '.error // .message // .' <<<"$body")"
  fi
  jq -c .data <<<"$body"
}

unwrap "$(post /v1/auth/register \
  "$(jq -nc --arg e "$EMAIL" --arg p "$PASSWORD" \
       '{email:$e,password:$p,displayName:"rooter-e2e"}')")" register >/dev/null

TOKEN="$(unwrap "$(post /v1/auth/register/verify \
  "$(jq -nc --arg e "$EMAIL" --arg c "$EMAIL_CODE" '{email:$e,code:$c}')")" \
  "email verification" | jq -r .accessToken)"
[ "$TOKEN" != "null" ] || die "No accessToken came back from register/verify."
note "signed in  $EMAIL"

# The money gate (money-gate.guard.ts) refuses a buy until the authenticator
# is enrolled. It checks enrolment only — no per-request code — so this is the
# one and only place a TOTP is needed. RFC 6238 over the base32 secret,
# matching api/src/auth/v1/totp.ts.
MFA_SECRET="$(unwrap "$(post /v1/auth/mfa/begin '{}' "$TOKEN")" "mfa/begin" | jq -r .secret)"
TOTP="$(node -e '
  const { createHmac } = require("crypto");
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const s = process.argv[1].toUpperCase().replace(/=+$/, "");
  let bits = "";
  for (const c of s) bits += A.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(
    (bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)),
  );
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
  const d = createHmac("sha1", key).update(msg).digest();
  const o = d[d.length - 1] & 0x0f;
  const bin =
    ((d[o] & 0x7f) << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3];
  process.stdout.write(String(bin % 1e6).padStart(6, "0"));
' "$MFA_SECRET")"
unwrap "$(post /v1/auth/mfa/confirm "$(jq -nc --arg c "$TOTP" '{code:$c}')" "$TOKEN")" \
  "mfa/confirm" >/dev/null
note "enrolled   authenticator secret $MFA_SECRET"

# ---------------------------------------------------------------- catalogue

say "The catalogue, live from the engine"

CAT="$(unwrap "$(get /v1/store/catalogue "$TOKEN")" "store/catalogue")"
PRODUCTS="$(jq '.products | length' <<<"$CAT")"
note "products   $PRODUCTS  (stale=$(jq -r .isStale <<<"$CAT"))"

# The in-memory mock ships four products; the engine scrapes thirty-odd. A
# low count here means store.module.ts fell back to MockFulfilmentAdapter
# because ROOTER_BASE_URL is unset, and the rest of this run would prove
# nothing about the engine.
if [ "$PRODUCTS" -le 6 ]; then
  die "Only $PRODUCTS products — the API is on MockFulfilmentAdapter, not the engine.
    Set ROOTER_BASE_URL and ROOTER_WEBSITE_SECRET in api/.env and restart it."
fi

# Cheapest in-stock pack, so a run costs the least of the engine's budget and
# a drifted price has the least room to drift. shownPriceInr must match what
# this response carries exactly: PurchaseService re-reads the pack and refuses
# a price that moved under the customer.
PICK="$(jq -c --arg want "$WANT_KEYWORD" '
  [ .products[]
    | select($want == "" or .keyword == $want)
    | . as $p
    | .packs[]
    | select(.inStock)
    | { keyword: $p.keyword, name: $p.name, requiresUid: $p.requiresUid,
        packId, label, faceValueInr, priceInr, usdtAmount } ]
  | sort_by(.priceInr | tonumber) | first // empty
' <<<"$CAT")"

[ -n "$PICK" ] || die "No in-stock pack${WANT_KEYWORD:+ for '$WANT_KEYWORD'}.
    A game top-up never appears here while giftcard.topupsEnabled is 0: the
    catalogue hides those products and the purchase route refuses them, by one
    switch, so no tile can appear that no screen can complete. Turn it on for
    this run through the admin settings route as a SUPER_ADMIN, or set it in
    system_setting directly on a local database."

KEYWORD="$(jq -r .keyword <<<"$PICK")"
PACK_ID="$(jq -r .packId <<<"$PICK")"
PRICE_INR="$(jq -r .priceInr <<<"$PICK")"
SHOWN_USDT="$(jq -r .usdtAmount <<<"$PICK")"

# A top-up needs a player id, and its absence is the operator's mistake rather
# than the code's: the route would answer 400 UID_REQUIRED after the sign-up
# and the funding check had already run.
IS_TOPUP="$(jq -r .requiresUid <<<"$PICK")"
if [ "$IS_TOPUP" = "true" ] && [ -z "$PLAYER_ID" ]; then
  die "$KEYWORD is a game top-up: it is delivered into a player's account, so
    it needs that account's id.

      api/scripts/rooter-e2e.sh $KEYWORD <player-id>

    On DRY_RUN the engine returns before the Pay click and never contacts the
    game, so any made-up id exercises the path. A real id proves nothing here
    and belongs in the manual testing notes, never in this repository."
fi
if [ "$IS_TOPUP" != "true" ] && [ -n "$PLAYER_ID" ]; then
  die "$KEYWORD is a gift card, not a top-up: it is delivered as a code, to
    nobody's account. The route refuses a player id for one (UID_NOT_ACCEPTED)."
fi

note "buying     $(jq -r .name <<<"$PICK") $(jq -r .label <<<"$PICK")"
note "           pack $PACK_ID · ₹$PRICE_INR · $SHOWN_USDT USDT · keyword $KEYWORD"

# ------------------------------------------------------------------ funding

say "The shopper's wallet"

# balances() answers one string per bucket: AVAILABLE, LOCKED, BONDED, PENDING
# (ledger.types.ts). A buy debits AVAILABLE and credits LOCKED, and settlement
# either releases the LOCKED USDT to the platform or returns it to AVAILABLE.
BAL="$(unwrap "$(get /v1/wallet/balances "$TOKEN")" "wallet/balances")"
AVAIL="$(jq -r '.AVAILABLE // "0"' <<<"$BAL")"
note "available  $AVAIL USDT  (locked $(jq -r '.LOCKED // "0"' <<<"$BAL"))"
note "needed     $SHOWN_USDT USDT for this pack"

if [ "$(node -e '
  process.stdout.write(String(Number(process.argv[1]) >= Number(process.argv[2])))
' "$AVAIL" "$SHOWN_USDT")" != "true" ]; then
  die "Short of USDT, and a gift card is paid for in USDT.
    Fund the account through the real deposit path, then re-run:

      npm run fund:accounts --workspace api -- $EMAIL 150

    That sends the stand-in BEP-20 from the gas wallet to this account's own
    derived deposit address. The watcher credits it at 15 confirmations, so it
    is not instant and it needs JOBS_ENABLED=true on the API. There is no
    shortcut: the ledger is the only truth, and nothing writes a balance
    column (PRD §5.1).

    Re-running this script makes a fresh account, so fund one account once and
    drive repeat buys against it by hand with the token above."
fi

# -------------------------------------------------------------------- order

say "Buy"

IDEM="rooter-e2e-$(date +%s)-$RANDOM"
# `gamingUid` only when the pack needs one: the route refuses it on a voucher.
BUY_BODY="$(jq -nc --argjson id "$PACK_ID" --arg p "$PRICE_INR" \
  --arg u "$SHOWN_USDT" --arg uid "$PLAYER_ID" \
  '{packId:$id,shownPriceInr:$p,shownUsdt:$u}
   + (if $uid == "" then {} else {gamingUid:$uid} end)')"
ORDER="$(unwrap "$(post /v1/store/orders "$BUY_BODY" "$TOKEN" "$IDEM")" \
  "store/orders")"
ORDER_ID="$(jq -r .id <<<"$ORDER")"
note "order      $ORDER_ID  state=$(jq -r .status <<<"$ORDER")"
note "idem key   $IDEM"

# Replaying the same key must return the same order and debit nothing more.
REPLAY_ID="$(unwrap "$(post /v1/store/orders "$BUY_BODY" "$TOKEN" "$IDEM")" \
  "idempotent replay" | jq -r .id)"
[ "$REPLAY_ID" = "$ORDER_ID" ] \
  && note "replay     same key returned $REPLAY_ID — no second debit" \
  || die "Replaying the idempotency key created $REPLAY_ID, a second order."

# ------------------------------------------------------------------- settle

say "Waiting for the engine"

# Two things can move this order: the signed callback the engine posts when
# STORE_CALLBACK_URL is set, or JobTargets.pollStoreOrders sweeping every
# fifteen seconds. Either way the terminal states are the same, and both
# converge on the one function that refuses to re-settle.
note "dry-run orders usually land inside a minute; a live one drives a browser"

STATE=""
for _ in $(seq 1 40); do
  sleep 6
  ROW="$(unwrap "$(get /v1/store/orders "$TOKEN")" "store/orders" \
    | jq -c --arg id "$ORDER_ID" '.[] | select(.id == $id)')"
  STATE="$(jq -r .status <<<"$ROW")"
  printf '%s    %-14s %s%s\n' "$DIM" "$STATE" "$(jq -r '.errorCode // ""' <<<"$ROW")" "$OFF"
  # gift_card_order_status: PENDING PROCESSING COMPLETED FAILED MANUAL_REVIEW
  case "$STATE" in
    COMPLETED|FAILED|MANUAL_REVIEW) break ;;
  esac
done

# ------------------------------------------------------------------- reveal

say "Result"

case "$STATE" in
  COMPLETED)
    if [ "$IS_TOPUP" = "true" ]; then
      # Nothing to reveal: the delivery was the credit to the player's
      # account, and the reveal route must say so rather than claim the order
      # is still settling.
      DELIVERED_TO="$(jq -r '.gamingUid // ""' <<<"$ROW")"
      [ "$DELIVERED_TO" = "$PLAYER_ID" ] \
        && note "delivered  to $DELIVERED_TO, with no code — DIRECT_TOPUP" \
        || die "The order completed but carries player id '$DELIVERED_TO',
    not the '$PLAYER_ID' it was bought with."
      REVEAL_CODE="$(curl -s -o /dev/null -w '%{http_code}' -m 30 \
        -H "Authorization: Bearer $TOKEN" "$API/v1/store/orders/$ORDER_ID/code")"
      [ "$REVEAL_CODE" = "409" ] \
        && note "reveal     409, as it must be: a top-up has no code" \
        || die "The reveal route answered $REVEAL_CODE for a top-up; expected 409."
    else
      CODE="$(unwrap "$(get "/v1/store/orders/$ORDER_ID/code" "$TOKEN")" "reveal")"
      printf '    code %s\n    pin  %s\n' \
        "$(jq -r '.code // "—"' <<<"$CODE")" "$(jq -r '.pin // "—"' <<<"$CODE")"
      [ "$MODE" = "DRY_RUN" ] && note "DRYRUN-* is the engine's stand-in, not a spendable voucher"
    fi
    ;;
  FAILED)
    warn "The order failed and the USDT went back to AVAILABLE."
    note "engine's own view of it:"
    curl -sf -m 10 -H "X-Admin-Secret: $ADMIN_SECRET" \
      "$ENGINE/api/v1/admin/orders?limit=3" | jq -c '.orders[0] // {}' || true
    ;;
  MANUAL_REVIEW)
    warn "Held for an admin, USDT still LOCKED — see GET /v1/admin/store/held"
    note "resolve with POST /v1/admin/store/orders/$ORDER_ID/resolve"
    ;;
  *)
    warn "Still $STATE after four minutes."
    note "If it is PENDING, check that the API has JOBS_ENABLED=true, and that"
    note "the engine has a funded healthy account (QUEUED_PAUSED maps to PENDING)."
    ;;
esac

say "Books"
note "shopper's balance after the purchase:"
get /v1/wallet/balances "$TOKEN" | jq -c .data
note "engine account budget after the purchase:"
curl -sf -m 10 -H "X-Admin-Secret: $ADMIN_SECRET" "$ENGINE/api/v1/admin/accounts" \
  | jq -c '[.accounts[] | select(.is_healthy)
            | {id, balance, available_balance, is_busy}]'
