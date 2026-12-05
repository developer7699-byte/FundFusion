# Decision — Gift cards and recharge re-enter in phase 2, on client APIs

Date: 2026-12-05
Status: accepted (client)
Amends: [`2026-11-28-keep-out-of-prd-ui-on-mock.md`](2026-11-28-keep-out-of-prd-ui-on-mock.md)
Context: grilling round `giftcard-recharge-r1-2026-12-05` in `questions/data.js`;
PRD §3 (non-goals), §18 (deferred, with the door left open).

## Decision

The client's fulfilment APIs arrived, so gift cards, game top-ups and recharge
become **one ordinary feature built in phase 2**. Nothing is built in phase 1.

PRD **§3 stays exactly as written** — gift cards and utilities are not v1
goals, and they never were. This doc records what walked through the §18
re-entry door, not a rewrite of history.

The 2026-11-28 mock-only limit is **unchanged for the whole of phase 1**: no
backend route, table or migration behind an out-of-PRD screen until phase 2
starts. What this doc amends is the word *never* — those screens have a
scheduled destination now.

## Ground rules carried into phase 2

**The confirmed UI screen is the source of truth, from day one.** The backend
is built to the screens the client approved, not the screens to the backend.
Where the provider's model and a screen disagree, the disagreement is raised,
not silently resolved in the backend's favour.

| # | Decision |
|---|---|
| 1 | Two providers, two adapters, **one `FulfilmentProvider` port**. Gift cards are Rooter; recharge is A1Topup. The UI never knows which is behind it. |
| 2 | A **mock adapter** sits behind the same port, selected by env, not by build — it serves a frozen catalog and fakes every order state including `MANUAL_REVIEW`, so that path is testable. Demos, tests and offline development run the production path. |
| 3 | The customer is charged **exactly the provider's `customer_price`**. Cost and margin fields (`rooter_payable_price`, `rooter_discount_percent`, `margin_percent`) are stripped in the backend and never reach the browser. One margin, owned by the provider's admin API. |
| 4 | The invented per-brand cashback badges (5%, 8%) in `GiftCardsModal` are **deleted**. Nothing funds them. |
| 5 | The wallet is **debited in USDT** at a rate locked on the order row; INR is display metadata. A ₹100 gift card at ₹102.34/USDT debits `0.97149` USDT. No INR wallet balance. |
| 6 | The journal **mirrors `withdrawal.service.ts`**: `AVAILABLE → LOCKED` on submit; `LOCKED → EXTERNAL + REVENUE` on `COMPLETED`; `LOCKED → AVAILABLE` on `FAILED`, reversing the exact USDT debited rather than re-quoting. On `MANUAL_REVIEW` the money **stays in `LOCKED`** — shown to the customer as held, **never auto-refunded** — until an admin resolves it through the provider's resolve endpoint. |
| 7 | The catalog is a **cached backend proxy (~60s), with no catalog tables**. The provider owns its own sync and reports `sync_status.is_stale`. The ordered pack is snapshotted onto our order row for audit. |
| 8 | Provider money arrives as JSON **numbers**. The adapter converts via `Decimal(String(n))`, validates against `NUMERIC(20,2)` with the existing `inr()` helper, and **refuses anything that does not round-trip**. This is the only place in the system where money enters as a number (PRD §5 rule 3). |
| 9 | **Webhook *and* polling.** `callback_url` is wired once the client supplies the signing secret and signature scheme; `JobsService` polls `GET /orders/{id}` as the safety net beside `expireOrders`. An unverified public endpoint that can mark an order `COMPLETED` is never shipped. |
| 10 | The admin gift-card screen becomes **provider-facing** — margin, pause/resume, trigger sync, `MANUAL_REVIEW` resolution. Its own-inventory and merchant-forward Simulator halves **stay Demo-flagged**: own inventory is a second fulfilment source nobody has asked for. |
| 11 | Website integration uses the provider's **non-admin endpoints only**. `/api/v1/admin/*` belongs to the client's own control plane; calling it with the website key returns `403 Invalid admin API secret`. |

## Capabilities

`GIFT_CARD` and `UTILITY` both enter the `capability_key` enum in the **phase-2**
migration, so recharge needs no second migration. `GIFT_CARD` is granted to
`CUSTOMER` and `MERCHANT`; `UTILITY` is granted to nobody until recharge exists.
Staff (`SUPPORT`, `SUPER_ADMIN`) get neither — staff do not buy. Per-user `DENY`
overrides already work in `CapabilityService`, so a risk hold needs no new
machinery.

> Not yet confirmed — carried to the next round: whether the default grant is
> `CUSTOMER` + `MERCHANT` or `CUSTOMER` only.

## Verified against the live APIs, 2026-12-06

Both contracts are now first-hand, not second-hand.

**Rooter** — `Rooter Gift Card Fulfillment API 2.0.0`, Railway, `mode: DRY_RUN`,
19 products, sync fresh, **1 of 5 accounts healthy**. Auth is a single
`x-api-secret` header; the server decides website-versus-admin by the value.

| Probe | Result |
|---|---|
| `POST /orders` → `GET /orders/{id}` (Flipkart ₹10 voucher) | `PENDING → PROCESSING → COMPLETED` in 25s, returning `code` and `pin` |
| `POST /orders` with a `gaming_uid` (BGMI 60 UC) | `FAILED` after 30s, `INVALID_UID` — **the UID is verified against the live game even under `DRY_RUN`** |
| Replayed `external_order_id` + `Idempotency-Key` | `duplicate: true`, same `order_id`, no second order |
| `POST /orders` with no secret / a wrong secret | `403 Invalid website API secret` |
| Website secret against `/admin/*` | `403 Invalid admin API secret` |
| `payment_verified: false` | `400`, refused |
| `GET /catalog`, `/catalog/{id}`, `/prices`, `/health` with **no** header | **`200`** — reads are unauthenticated |

Two findings change how rule 3 is implemented:

1. **Stripping the cost fields is not enough.** The provider's own display
   strings carry the cost: a Flipkart pack's `label` *and* `denomination` are
   both `"10 ₹9.75 ₹10 -2.5%"`. The adapter must build its own label from
   `face_value` and `customer_price`; no provider display string reaches the
   browser. The order response repeats `rooter_payable_price`,
   `margin_percent` and `net_profit`, so the order read path needs the same
   treatment as the catalog.
2. **The catalog is public.** Anyone holding the Railway URL reads the cost
   book without a secret. Our stripping protects our surface, not their data —
   reported to the client.

**A1Topup** — `https://business.a1topup.com/recharge/` live and
`/sandbox/` for testing, token in the query string, IP whitelist on live only.
Six endpoints: `api`, `balance`, `status`, `complain`, `api_dispute/raise`,
`api_dispute/status`. Operator and circle code tables are published; the status
vocabulary is `Success | Failure | Pending`, with named failures for invalid
token, missing parameter, invalid IP, low balance and operator down. A callback
exists (`?txid=&status=&opid=`). **The sandbox runs from any IP and the last
digit of the test number selects the outcome** — so the recharge adapter can be
built and tested without spending a rupee. The documentation gap that held
recharge back is closed.

**Still needed from the client:** a real Player UID to verify the top-up leg —
the client asked for one voucher and one top-up test before switching
`DRY_RUN` off, and the voucher half is done.

## Security note

Both provider secrets — the A1Topup token and the Rooter `web_live_…` key —
arrived through a chat window. A secret that has been pasted into a
conversation is **compromised and must be rotated** (`docs/DEPENDENCIES.md`,
preamble).

**Deferred by the client on 2026-12-06: rotation happens at production
cut-over, not now.** That is workable because Rooter is `DRY_RUN=true` and
A1Topup development runs against the sandbox, so neither key can move real
money in the meantime. It becomes a **release gate**: Rooter must not be
switched to `DRY_RUN=false`, and A1Topup must not be pointed at its live base
URL, until both keys have been rotated into the hosting secret manager and the
server IP is whitelisted. No provider secret is committed to this repository.
