#!/usr/bin/env bash
# Probe the A1Topup sandbox. Read-only by default; the recharge leg is opt-in.
#
#   export A1TOPUP_TOKEN=...          # never commit this
#   ./docs/vendor/a1topup/probe.sh            # reads only
#   ./docs/vendor/a1topup/probe.sh --recharge # also places sandbox recharges
#
# Sandbox only. It needs no IP whitelist, its balance is always 10000.00, and
# it spends nothing. Never point BASE at /recharge from a dev machine: that is
# live money and an un-whitelisted IP.
set -uo pipefail

BASE="${A1TOPUP_BASE_URL:-https://business.a1topup.com/sandbox}"
TOKEN="${A1TOPUP_TOKEN:-}"

if [[ -z "$TOKEN" ]]; then
  echo "A1TOPUP_TOKEN is not set." >&2
  exit 2
fi
case "$BASE" in
  */recharge|*/recharge/)
    echo "Refusing: $BASE is the LIVE prefix. This script is for the sandbox." >&2
    exit 2 ;;
esac

hit() { # hit <label> <path> <query...>
  local label="$1" path="$2"; shift 2
  local url="$BASE$path?token=$TOKEN"
  for kv in "$@"; do url="$url&$kv"; done
  printf '\n=== %s ===\n' "$label"
  # Token redacted from the echoed URL; it would otherwise land in scrollback.
  printf 'GET %s\n' "${url//$TOKEN/\$A1TOPUP_TOKEN}"
  curl -sS -m 60 "$url"; printf '\n'
}

echo "Base: $BASE"

# 1. The unblock test. A working token answers 10000.00; a dead one answers
#    'Authentication fail! Invalid token'.
hit "balance" "/balance"

# 2. Control: no token at all should answer 'Paramenter is missing'. If this
#    says 'Invalid token' instead, the host is not reading the parameter.
printf '\n=== no-token control ===\n'
curl -sS -m 30 "$BASE/balance"; printf '\n'

if [[ "${1:-}" != "--recharge" ]]; then
  echo
  echo "Reads done. Re-run with --recharge to exercise the four outcome digits."
  exit 0
fi

# 3. The sandbox keys its outcome off the LAST DIGIT of the number:
#      0-6 immediate Success | 7 Pending then Failure
#      9   immediate Failure | 8 Pending then Success
#    Each orderid is usable once, so they carry a timestamp.
STAMP="$(date +%s)"
for digit in 1 7 8 9; do
  hit "recharge last-digit $digit" "/api" \
    "circlecode=0" "operatorcode=A" "number=98765432$digit" \
    "amount=10" "orderid=probe-$STAMP-$digit" "format=json" "commission=1"
done

echo
echo "Digits 7 and 8 reply Pending and settle in about a minute."
echo "Read them back with:"
echo "  curl -s \"\$A1TOPUP_BASE_URL/status?token=\$A1TOPUP_TOKEN&orderid=probe-$STAMP-8&format=json&commission=1\""
