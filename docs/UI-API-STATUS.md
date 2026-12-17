# UI and API status — what is live, what is still mock

Date: 2026-12-17
Branch: `feat/v1-integration`

This document is a handoff. It says which screens a browser can reach, which
of them read a real API, and which API routes exist to read.

A screen is **live** when its data comes from an API route. A screen is
**mock** when its data comes from inline values or a `localStorage` store
(`admin-store`, `merchant-store`, `payment-methods`, `notifications`).

Mock screens are not unfinished work by default. Most are mock on purpose,
under [`decisions/2026-11-28-keep-out-of-prd-ui-on-mock.md`](decisions/2026-11-28-keep-out-of-prd-ui-on-mock.md):
the client confirmed the `main` UI as the finished design, and that design
holds screens PRD §3 keeps out of v1. They stay as UI, with a **Demo** badge,
and no backend behind them. Read the "Why it is mock" column before you build
anything.

## Counts

| Surface | Routes | Live | Partial | Mock |
|---|---|---|---|---|
| Public / marketing | 17 | static copy | — | — |
| Auth | 5 | 4 | — | 1 |
| Customer | 37 | 20 | 3 | 14 |
| Merchant | 15 | 13 | 1 | 2 |
| Admin | 35 | 25 | 6 | 4 |

112 `<Route path=` entries in total, the three surface parents
(`/customer`, `/merchant`, `/admin`) included. The index redirects use
`<Route index` and are not counted.

**14 customer routes are mock** — 11 distinct screens, because
`pay/request` and `request` are the same page, and `support` carries a detail
route. **Partial** means the page is live but one field or tile is Demo, or it
renders from `auth/me` because no route of its own exists.

Five more admin routes are **aliases**: they render another surface's page.
They are counted as live because the page they render is live.

**Only two mock screens are in v1 scope.** Everything else is deliberate.
See "Real gaps" at the end.

The route table is `web/src/App.tsx`. Mount a URL in a `MemoryRouter` to see
what it renders — a screen only ships if a route reaches it.

## API routes that exist

All paths are under `/api`.

| Group | Controller | Routes |
|---|---|---|
| Auth | `v1/v1.controller.ts` | `POST auth/register`, `auth/register/verify`, `auth/login`, `auth/login/verify`, `auth/mfa/begin`, `auth/mfa/confirm`, `auth/google`, `auth/refresh`; `GET auth/google/config`, `auth/me` |
| Wallet | `wallet/v1/wallet-v1.controller.ts` | `GET v1/wallet/summary`, `activity`, `address`, `allowlist`; `POST v1/wallet/allowlist`, `v1/wallet/withdrawals` |
| Payment methods | `payment/payment.controller.ts` | `GET/POST v1/wallet/payment-methods`, `POST .../validate-upi`, `PATCH .../:id/default`, `DELETE .../:id` |
| P2P engine | `p2p/p2p.controller.ts` | `POST/GET v1/p2p/merchant/desk`, `GET merchant/stats`, `merchant/feed`, `POST quotes`, `POST/GET orders`, `GET orders/:id`, `POST orders/:id/accept`, `.../utr`, `.../confirm` |
| Disputes | `disputes/dispute.controller.ts` | `POST v1/p2p/orders/:id/dispute`, `GET v1/admin/disputes`, `GET .../:id`, `POST .../:id/resolve` |
| Notifications | `notifications/notification.controller.ts` | `GET v1/notifications`, `POST :id/read`, `POST read-all` |
| Gift card store | `store/store.controller.ts` | `GET v1/store/catalogue`, `recommendations`, `orders`, `orders/:id/code`; `POST v1/store/orders`, `orders/:id/complaint`; merchant feed / accept / deliver / cancel; 20 admin routes for vault, held orders, engine health, alerts, sync, stock, margin |
| Recharge | `recharge/recharge.controller.ts` | `GET v1/recharge/operators`, `quote`, `orders`, `orders/:id`; `POST v1/recharge/orders`; `GET v1/admin/recharge/balance` |
| Admin | `v1/v1.controller.ts` | `GET admin/overview`, `users`, `orders`, `ledger`, `audit`, `settings`; `PUT admin/settings/:key`; `POST admin/capabilities/grant`, `deny`, `admin/seed` |
| Admin withdrawals | `wallet/v1/admin-withdrawal.controller.ts` | `GET v1/admin/withdrawals`, `POST :id/approve`, `:id/reject` |
| Internal callbacks | `internal/internal.controller.ts`, `internal/recharge-callback.controller.ts` | `POST internal/fulfillment/order-callback`, `admin-alert` |

## Mock screens — customer

| Route | Screen | Why it is mock |
|---|---|---|
| `/customer/convert` | Convert USDT ↔ USDT | No convert route. Not in PRD v1. |
| `/customer/pay` | Scan & Pay UPI home | UPI scan-and-pay is PRD §3 non-goal. |
| `/customer/pay/scan` | QR scanner | Same. |
| `/customer/pay/confirm` | UPI confirm | Same. |
| `/customer/pay/request`, `/customer/request` | Request money | Same. One page, two routes. |
| `/customer/utilities` | Bills & Recharges hub | Hub itself is a preview. Its mobile and DTH tiles link to live screens. |
| `/customer/utilities/electricity` | Electricity bill | A1Topup has ~120 untranscribed operator codes, 88 of them electricity boards. No catalogue endpoint checks a code, and a wrong code pays the wrong board with no vendor error. See the comment at `web/src/App.tsx:185`. |
| `/customer/utilities/bill-payment` | BBPS bill payment | Same reason. |
| `/customer/support`, `/customer/support/:ticketId` | Ticket desk | No support backend. Not in PRD v1. |
| `/customer/referrals`, `/customer/rewards` | Refer & earn, rewards | Not in PRD v1. |
| `/customer/verification` | KYC tiers | Verification tiers are a PRD §3 non-goal. |

`/customer/sessions` is **partial**: it renders from `GET auth/me`, and no
session-list route exists. `/customer/settings` and `/customer/security` read
the same source and are otherwise local preferences.

Live customer screens: dashboard, wallet home, deposit, withdraw, send,
receive, addresses, buy, sell, orders, order detail, transactions,
transaction detail, gift cards, gift card orders, mobile recharge, DTH,
recharge history, notifications, profile.

## Mock screens — merchant

| Route | What is mock |
|---|---|
| `/merchant/profile`, `/merchant/settings` | The desk pause switch and the rate control write to `merchant-store`. The engine has no route that pauses a desk. The rest of the page is live. |

Every other merchant screen reads the P2P, wallet, payment-method and
notification routes.

## Mock screens — admin

| Route | What is mock |
|---|---|
| `/admin/settlements` | The whole page. Fiat payout queue served by `admin-store`. |
| `/admin/support` | The whole page. No support backend. |
| `/admin/merchants`, `/admin/merchants/:id` | Desk liquidity, volume and pending-applications tiles. |
| `/admin/utilities` | Not a screen. It renders a scope note. |
| `/admin/dashboard` | Some tiles carry a Demo badge. The rest reads `admin/overview`. |
| `/admin/wallets` | Vault-backing tiles are sample values. Withdrawal queue is live. |
| `/admin/orders/:orderId` | The channel field is Demo. |
| `/admin/disputes` | The channel field and one panel are Demo. |
| `/admin/users` | The KYC / Vault column is Demo. |
| `/admin/gift-cards/*` | One tab is marked `isMock`. The vault, router, forwarded and orders tabs are live. |

Five admin routes render another page rather than one of their own:
`escrow` → orders, `reports` → dashboard, `analytics` → dashboard,
`financials` → wallets, `fraud-monitoring` → users. They are aliases, not
pending work. Decide whether each deserves a page before building one.

## Real gaps — in scope, and not finished

These two are **not** covered by the 2026-11-28 exception. They are in v1
scope and need work.

### 1. `/forgot-password` posts to a route that does not exist

`web/src/features/auth/pages.tsx:483` calls
`POST /auth/otp/request`. Nothing in `api/src` serves that path. The handler
catches the failure and shows the success panel anyway:

```ts
try {
  await api('/auth/otp/request', { method: 'POST', body: JSON.stringify({ email }) })
  setDone(true)
} catch {
  setDone(true)
}
```

The page then tells the person to use a hardcoded `DEMO_OTP_CODE`. A reset
request therefore always looks like it worked and never sends anything.

Decide first whether the screen should exist at all.
[`decisions/2026-12-16-google-sign-in-replaces-the-email-code.md`](decisions/2026-12-16-google-sign-in-replaces-the-email-code.md)
made a verified Google email replace the email code, so the password-reset
path may be dead surface rather than a missing route.

### 2. `/admin/settlements` has no backend

Merchant payouts are rupee movements between a customer and a merchant. The
platform never touches rupees (PRD §1). So this queue may be an operator view
over P2P settlement records, not a payout rail. Settle what the page is before
giving it a route.

## How to check a claim in this document

```sh
grep -c '<Route path=' web/src/App.tsx            # route count
grep -rn 'DemoBadge' web/src --include='*.tsx'    # every Demo marker
grep -rnE '@(Get|Post|Put|Patch|Delete)\(' api/src --include='*.controller.ts'
```
