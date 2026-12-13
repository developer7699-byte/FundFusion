# Rooter Fulfillment Engine V3 — curl cookbook

All 29 endpoints. Verified against the running instance on 2026-12-12.

Interactive alternative: **http://127.0.0.1:8000/docs** (Swagger) or `/redoc`.

## Setup — load secrets once per terminal

```bash
cd ~/Dev/on-going/Rooter-app/rooter-giftcard-bot-2-fulfillment
set -a && . ./.env && set +a
```

Three auth levels:

| Level | Header |
|---|---|
| none | — (health, catalog, prices) |
| storefront | `X-Api-Secret: $WEBSITE_API_SECRET` (or `X-Website-Secret`) |
| admin | `X-Admin-Secret: $ADMIN_API_SECRET` |

Pipe any response through `| python3 -m json.tool` to pretty-print.

---

## 1. Public / no auth

```bash
# Service health — mode, healthy accounts, sync freshness, unacked alerts
curl -s localhost:8000/api/v1/health | python3 -m json.tool

# Full catalog (active products only)
curl -s localhost:8000/api/v1/catalog | python3 -m json.tool

# One product — accepts keyword OR numeric product_id
curl -s localhost:8000/api/v1/catalog/zomato-gift-cards | python3 -m json.tool

# Live prices + stock + pack_id + customer_price (what NestJS caches for 60-90s)
curl -s localhost:8000/api/v1/prices | python3 -m json.tool
```

Pull just one product's packs out of `/prices`:

```bash
curl -s localhost:8000/api/v1/prices | python3 -c "
import json,sys
d=json.load(sys.stdin)
p=[x for x in d['prices'] if x['keyword']=='zomato-gift-cards'][0]
print(p['name'], p['stock_status'])
for pk in p['packs']:
    print(' ', pk['pack_id'], pk['denomination'], 'pay', pk['rooter_payable_price'],
          '-> charge', pk['customer_price'], 'instock' if pk['in_stock'] else 'OOS')"
```

## 2. Storefront — what NestJS calls

```bash
# Place an order. amount = rooter_payable_price of the chosen pack.
# pack_id removes all ambiguity; Idempotency-Key makes retries safe.
curl -s -X POST localhost:8000/api/v1/orders \
  -H "X-Api-Secret: $WEBSITE_API_SECRET" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: IDEM_TEST_001" \
  -d '{
    "external_order_id": "TEST_001",
    "product_keyword": "zomato-gift-cards",
    "pack_id": 453,
    "amount": "735",
    "is_custom": false,
    "payment_verified": true,
    "callback_url": "http://localhost:3000/internal/fulfillment/order-callback"
  }' | python3 -m json.tool
```

Top-up products need `gaming_uid`:

```bash
curl -s -X POST localhost:8000/api/v1/orders \
  -H "X-Api-Secret: $WEBSITE_API_SECRET" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: IDEM_TEST_002" \
  -d '{
    "external_order_id": "TEST_002",
    "product_keyword": "bgmi-uc-purchase",
    "amount": "75",
    "gaming_uid": "5123456789",
    "payment_verified": true
  }' | python3 -m json.tool
```

```bash
# Poll status — accepts internal order_id OR external_order_id.
# Returns decrypted code/pin once COMPLETED.
curl -s -H "X-Api-Secret: $WEBSITE_API_SECRET" \
  localhost:8000/api/v1/orders/TEST_001 | python3 -m json.tool
```

> This route flags the order as "secrets handed over". For admin inspection use
> `/api/v1/admin/orders/{id}` instead, which does not set that flag.

## 3. Admin — accounts

```bash
# All 5 accounts: balance, reserved, busy, cooldown, session health
curl -s -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  localhost:8000/api/v1/admin/accounts | python3 -m json.tool

# Import a Rooter login. Accepts a raw user_auth token, Playwright
# storage_state JSON, or an EditThisCookie export array.
curl -s -X POST localhost:8000/api/v1/admin/accounts/1/cookie \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"cookie_or_token":"PASTE_USER_AUTH_TOKEN_HERE"}' | python3 -m json.tool

# From a file (cookie JSON export)
curl -s -X POST localhost:8000/api/v1/admin/accounts/1/cookie \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d "$(python3 -c "import json,sys; print(json.dumps({'cookie_or_token': open('cookies.json').read()}))")"

# Drop a session (logout)
curl -s -X POST localhost:8000/api/v1/admin/accounts/1/logout \
  -H "X-Admin-Secret: $ADMIN_API_SECRET"

# Enable / disable an account
curl -s -X PATCH localhost:8000/api/v1/admin/accounts/1 \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"is_active": false}'

# Reconcile the MIRRORED wallet number (does NOT add real money to Rooter)
curl -s -X POST localhost:8000/api/v1/admin/accounts/1/balance \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"balance": 5000.00, "note": "Manual reconcile after UPI top-up"}'

# Re-scrape one account's live session + wallet balance
curl -s -X POST localhost:8000/api/v1/admin/accounts/1/health-check \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" | python3 -m json.tool

# Re-scrape all 5 (slow — launches Chromium per account)
curl -s -X POST localhost:8000/api/v1/admin/accounts/health-check-all \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" | python3 -m json.tool

# Live screenshot of what that account's browser sees -> PNG
curl -s -X POST localhost:8000/api/v1/admin/accounts/1/screenshot \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" -o acc1.png && open acc1.png
```

## 4. Admin — catalog & pricing

```bash
# Full catalog INCLUDING UI-drift paused / inactive products
curl -s -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  localhost:8000/api/v1/admin/catalog | python3 -m json.tool

# Grouped in-stock / out-of-stock report
curl -s -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  localhost:8000/api/v1/admin/stock | python3 -m json.tool

# Full 34-product live sync (several minutes, drives Chromium)
curl -s -X POST -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  localhost:8000/api/v1/admin/sync | python3 -m json.tool

# Sync one product only (fast)
curl -s -X POST -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  "localhost:8000/api/v1/admin/sync?keyword=zomato-gift-cards" | python3 -m json.tool

# Enable/disable a product — also clears a UI-drift auto-pause
curl -s -X PATCH localhost:8000/api/v1/admin/products/zomato-gift-cards \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"is_active": true}'

# Read global margin
curl -s -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  localhost:8000/api/v1/admin/margin

# Set global margin (0-50%)
curl -s -X POST localhost:8000/api/v1/admin/margin \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"margin_percent": 2.5}'

# Per-product override
curl -s -X POST localhost:8000/api/v1/admin/margin \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"product_keyword": "zomato-gift-cards", "margin_percent": 3.0}'

# Clear the override (fall back to global)
curl -s -X POST localhost:8000/api/v1/admin/margin \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"product_keyword": "zomato-gift-cards", "margin_percent": null}'
```

## 5. Admin — orders

```bash
# Recent orders (limit 1-200, offset for paging)
curl -s -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  "localhost:8000/api/v1/admin/orders?limit=25&offset=0" | python3 -m json.tool

# Filter by status: PENDING | PROCESSING | COMPLETED | FAILED | MANUAL_REVIEW
curl -s -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  "localhost:8000/api/v1/admin/orders?status=MANUAL_REVIEW&limit=50" | python3 -m json.tool

# One order, full detail
curl -s -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  localhost:8000/api/v1/admin/orders/TEST_001 | python3 -m json.tool

# The screenshot proof captured at the decisive moment -> PNG
curl -s -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  localhost:8000/api/v1/admin/orders/TEST_001/screenshot -o order.png && open order.png

# Resolve a MANUAL_REVIEW order as delivered (paste the code you found manually)
curl -s -X POST localhost:8000/api/v1/admin/orders/TEST_001/resolve \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"status":"COMPLETED","code":"ABCD-1234-EFGH","pin":"4821","note":"Verified in Rooter order history"}'

# Resolve as failed -> refunds the held Rooter account balance and
# pushes a signed FAILED webhook so NestJS refunds the customer
curl -s -X POST localhost:8000/api/v1/admin/orders/TEST_001/resolve \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"status":"FAILED","note":"Never delivered","refund_account_balance":true}'

# Re-fire the signed webhook to NestJS (if it was down)
curl -s -X POST localhost:8000/api/v1/admin/orders/TEST_001/retry-webhook \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" | python3 -m json.tool
```

## 6. Admin — ops

```bash
# Emergency stop — new orders stop being fulfilled
curl -s -X POST localhost:8000/api/v1/admin/pause \
  -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"reason":"Investigating price mismatch"}'

# Resume + requeue everything that was paused
curl -s -X POST -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  localhost:8000/api/v1/admin/resume | python3 -m json.tool

# Profit time-series for the admin dashboard (days 1-90)
curl -s -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  "localhost:8000/api/v1/admin/stats?days=14" | python3 -m json.tool

# System alerts (low balance, UI drift, auto-pause)
curl -s -H "X-Admin-Secret: $ADMIN_API_SECRET" \
  "localhost:8000/api/v1/admin/alerts?unacknowledged_only=true&limit=50" | python3 -m json.tool

# Acknowledge one
curl -s -X POST localhost:8000/api/v1/admin/alerts/1/ack \
  -H "X-Admin-Secret: $ADMIN_API_SECRET"
```

## 7. Gotchas

- **`POST /orders` fails today.** Zero accounts are logged in, so allocation
  returns `ALL_ACCOUNTS_EXHAUSTED_PAUSED` and the queue **auto-pauses**.
  Un-stick it with `POST /api/v1/admin/resume`.
- **`/accounts/{id}/balance` moves no real money.** It only corrects the
  mirrored number so the allocator's maths matches reality. Real funds are
  added by a human topping up the Rooter wallet on shop.rooter.gg.
- **Screenshot routes return PNG, not JSON** — always use `-o file.png`.
- **Always quote header values** (`-H "X-Admin-Secret: $ADMIN_API_SECRET"`).
  Unquoted in a shell loop they silently produce 400s.
- **`amount` is the Rooter payable price**, not the face value and not what you
  charge the customer. From `/prices`: pay `rooter_payable_price`, charge
  `customer_price`.
- **Generate TypeScript types** straight from the live schema:
  `npx openapi-typescript http://127.0.0.1:8000/openapi.json -o fulfillment.types.ts`
