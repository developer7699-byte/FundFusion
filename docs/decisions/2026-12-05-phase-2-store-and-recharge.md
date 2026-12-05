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

## Still missing from the client

Phase 2 cannot be specified past its shape until these arrive:

- **Rooter:** base URL, the website auth header name, the `web_live_…` key, and
  the `/docs` link. Without them the response shapes in rule 3 and rule 8 are
  taken from the client's message, not from a call anyone made.
- **A1Topup:** anything beyond one URL pattern and a token. No operator or
  circle code list, no status endpoint, no balance endpoint, no failure
  vocabulary. A recharge is irreversible once it leaves, so this is not a gap
  to guess at.

## Security note

The A1Topup token arrived inside a screenshot. A secret that has been pasted
into a conversation is **compromised and must be rotated** before phase 2
begins (`docs/DEPENDENCIES.md`, preamble). No provider secret is committed to
this repository; both live in the hosting platform's secret manager.
