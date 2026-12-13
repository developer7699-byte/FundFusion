# Changelog — FundFusion

All notable project changes are recorded here.

## [0.5.0] — 2026-12-13

Game top-ups — store slice 2. The same purchase path carries a player ID, and
settles an order that has no code to seal, because a top-up is delivered into
a player's game account rather than handed back as a voucher. Phase 2; gift
cards and top-ups were never a v1 goal (PRD §3). Design:
[`docs/superpowers/specs/2026-12-13-game-topups-design.md`](docs/superpowers/specs/2026-12-13-game-topups-design.md);
rounds `store-slice2-topups-r1..r4-2026-12-13`.

### Added

- `gift_card_order.gaming_uid` — the player ID a top-up was delivered to,
  frozen at purchase, plain text by decision (it identifies a game account; it
  cannot be spent). **Null means a voucher**, and that null is what settlement,
  the reveal route and the held-order resolve all read to decide whether this
  order owes a code. Nothing re-derives it from the catalogue, which is
  re-synced every half hour.
- `giftcard.topupsEnabled` (INTEGER, 0 or 1, default **0**) — one switch for
  visibility and buying together. At 0 the catalogue hides `requires_uid`
  products *and* the purchase route refuses one by pack id, so no tile can
  appear that no screen can complete. Off until a real player ID has verified
  a real top-up (`DEPENDENCIES.md` §5.4.2).
- Three refusals on the purchase path, each with a machine-readable code
  beside its message, in the same shape as `PRICE_CHANGED`: `TOPUPS_DISABLED`,
  `UID_REQUIRED` (naming the game's own label — "Free Fire Player UID", "BGMI
  Character ID") and `UID_NOT_ACCEPTED` for an ID sent against a voucher.
- `lastGamingUid` on each `requires_uid` product in the catalogue — the ID this
  customer last used for that game, from their own **completed** orders only,
  merged per request and never into the process-wide catalogue cache. An ID
  that came back `INVALID_UID` is a known-bad value and is not offered back.
- The player ID field and the confirm-twice step on the customer gift card
  screen, labelled from the catalogue's own `uid_label`. The first tap shows
  the ID back on its own with one line — a top-up sent to the wrong ID cannot
  be refunded — and paying is the second tap. Nothing else on that screen
  changed.
- `api/scripts/rooter-e2e.sh` takes an optional player id, buys a top-up with
  it, and asserts the order completes carrying that ID with no code and that
  the reveal route answers 409.

### Fixed

- A delivered top-up would have **held forever with the customer's money
  locked.** The guard added earlier today refuses to settle a `COMPLETED`
  order with no voucher code — correct for a voucher, fatal for a top-up,
  which the engine completes with `delivery_type: DIRECT_TOPUP` and
  `code: None` (`rooter_client.py:1941`). The refusal now applies only to
  orders that owe a code, decided from the frozen row. A top-up seals nothing:
  all four `secret_*` columns stay null rather than holding a ciphertext that
  decrypts to `{"code":null}`.
- A held **top-up** could not be resolved as delivered at all: `ResolveHeldOrderDto`
  required a code for any `COMPLETED` resolution, and a top-up has none to
  type. The requirement moved to `StoreController.resolveHeldOrder`, which has
  loaded the row and can tell a voucher from a top-up; a code sent for a
  top-up is now refused rather than sealed. The audit row carries the player
  ID, so an operator's judgement about a delivery names what was delivered to.
- `GET /v1/store/orders/:id/code` answered "that gift card has not finished
  settling yet" for a top-up — a lie about an order that had finished. It now
  answers 409 naming the account the top-up went to.
- `MockFulfilmentAdapter` handed back a voucher code for *every* completed
  order, including its `requires_uid` product. With `ROOTER_BASE_URL` unset —
  every developer by default — that made settlement's codeless path
  unreachable in local runs.

### Operations

- `STRICT_TOPUP_MANUAL_REVIEW` stays **false**. It does not hold only the
  uncertain top-ups: ambiguity already holds unconditionally, and turning it
  on makes *every* top-up wait for an admin (`rooter_client.py:1940`). Round 4
  reversed round 1 Q1 on this, which was answered on a wrong description of
  the switch — see `docs/decisions/grilling.md`.
- `RUNBOOK.md` §3 gains "A game top-up is held for review": the three outcomes,
  how to establish whether the currency landed, and the rule that resolving
  `COMPLETED` recognises the money while `FAILED` refunds it, with no undo
  but a compensating journal.

## [0.4.0] — 2026-12-13

The gift card fulfilment engine comes in-house. It was a third party's
deployment reached over HTTP; it is now a second service in this repository,
deployed with it. Phase 2 — gift cards were never a v1 goal (PRD §3). Decision:
[`docs/decisions/2026-12-13-the-engine-comes-in-house.md`](docs/decisions/2026-12-13-the-engine-comes-in-house.md);
round `rooter-selfhost-r1-2026-12-13`.

### Added

- `engine/` — the fulfilment engine vendored from its own repository: Python
  3.12, FastAPI, SQLAlchemy and a headless Chromium that buys from the
  provider's shop. Its own CI job, its own compose service on port 8001, its
  own store on its own volume. **No shared database with the ledger** — the
  only thing crossing between them is HTTP, through the `FulfilmentProvider`
  port that already existed.
- A second settlement entry point: `POST /api/internal/fulfillment/order-callback`,
  guarded by HMAC-SHA256 over `timestamp.rawBody` against
  `ROOTER_WEBHOOK_SECRET`, with a 300-second replay window compared as an
  absolute difference. `settleFrom` applies the engine's view instead of
  polling for it, so an order settles in about a second rather than up to
  sixty. Both paths converge on one function that refuses to re-settle a
  terminal order; a callback for an order we hold no row for answers 200 and
  does nothing.
- An admin proxy for the engine's operational endpoints — held-order resolve,
  pause and resume, alerts and acknowledge, catalogue sync, stock report,
  per-product enable, margin — each behind `SUPER_ADMIN`, each writing its
  audit row **before** the request is forwarded. The engine's admin secret
  never leaves the server.
- The admin gift card screen gained the engine's live state (mode, healthy
  accounts, catalogue freshness, fulfilment paused), a working resolve on the
  held queue, an engine alerts tab, and the catalogue and margin controls.
- `api/scripts/rooter-e2e.sh` — one real purchase end to end against the
  vendored engine, on `DRY_RUN=true`, using only curl, jq and node.
- `api/scripts/rooter-demo-preflight.sh` — the green-light check before a live
  purchase is shown to a client: engine mode, pause flag and catalogue
  freshness, one active+healthy+idle+logged-in Rooter account, the product's
  active flag and UI-drift strike count, the cheapest in-stock pack with the
  ceiling the price guard actually allows, and whether `shop.rooter.gg` itself
  is answering. It reads and reports; it buys nothing.
- `gift_card_order.product_keyword`: the engine answers 422 on a create
  without it.

### Changed

- **The engine owns the gift card margin**, global and per product.
  `giftcard.markupBps` now defaults to **zero** so the two cannot compound. A
  deployment that set that key non-zero before this release has two margins
  and must be set back by hand — a default is not a migration.
- The adapter speaks the engine's real schema. Two of the nine wire-shape
  assumptions recorded for slice 1 were wrong: the create-order body field
  names, and the status strings, which include `QUEUED_PAUSED` and `ALLOCATED`
  and are not 1:1 with our own state names.
- A provider **refusal** refunds the customer; a provider **fault** retries on
  the next sweep. `401`, `403`, `408` and `429` are faults, not refusals — a
  rotated website secret must not refund every in-flight order.
- The admin screen's copy is two tiers, not three (decision
  `2026-12-10-own-inventory-enters-the-store.md` rule 12). The merchant-forward
  tab is labelled a demo rather than "Tier 3".

### Fixed

- An order that reached **COMPLETED at the engine with no voucher code** was
  sealed as a delivered order with nothing to deliver: the customer debited,
  the money booked as revenue, and the reveal route answering `{code: null}`
  terminally. Two paths reached it — an idempotency replay of a create, which
  is serialised with `include_secrets=False`, and an admin resolving a held
  order as delivered without typing a code, which the engine accepts because
  it only stores one `if code`. Settlement now refuses such an observation,
  writes no journal and leaves the funds LOCKED and the order non-terminal, so
  the sweep reads the order back from the route that does carry secrets and
  settles it properly. `advance` likewise re-reads rather than settling from a
  create reply that already says COMPLETED. The pin is not checked — plenty of
  brands issue none. See `RUNBOOK.md` §3.
- `POST /v1/admin/store/orders/:id/resolve` now refuses a `COMPLETED`
  resolution whose code is missing or blank, and trims it before validating
  and forwarding. The screen already refused it, but a guard that lives only
  in the browser is not a guard.
- The engine reported an **expired** Rooter session as healthy: it read a
  `user_auth` key that survives expiry without checking the HTTP status or
  whether the page was an error page. Catalogue sync then reused the bad
  session and every read returned HTTP 500. A session check now fails on a
  4xx/5xx or an error page, the sync never falls back to an unhealthy session,
  and it retries unauthenticated — public catalogue pages load fine without
  cookies.

### Security

- Rule 23 is superseded: we hold the engine's admin secret. It stays
  server-side, reachable only through our own guarded proxy. A Rooter
  **account** credential — the cookie/token import that can spend real money —
  is deliberately **not** in this release and gets its own design pass.

## [0.3.2] — 2026-11-22

Payment methods and the INR payee instruction (PRD §6.3/§6.4) — the first of
the gap endpoints the approved UI needs. Lets the manual bank-to-bank leg
actually be paid: the payer can now see where to send the rupees.

### Added

- `payment_method` (a user's bank/UPI payee destinations) and
  `order_payment_instruction` (the payee frozen onto an order, immutable like
  the quote). Reference data — no ledger, no money.
- `PaymentMethodService` and `GET/POST/DELETE/PATCH /v1/wallet/payment-methods`,
  behind the money gate. Validated IFSC/account/VPA, soft delete, one default
  per user, object-level scoping.
- The engine binds a payee at the money-leg boundary: the customer's method on
  a sell (at confirm), the merchant's on a buy (at accept). A party reads the
  full instruction on the order's detail; a trade with no payee method is
  refused with `422 NO_PAYMENT_METHOD` before anything locks.

## [0.3.1] — 2026-11-22

Finish M0 repo hygiene: the prototype surface is gone (PRD §14 M0, "dead
surface gone").

### Removed

- The in-memory prototype store and everything that rode it: the mock wallet
  (`wallet/wallet.service`), mock providers (`providers/mock-*`), the prototype
  ledger, the old prototype `AuthModule` and its guards, and the `ops` bridge
  (notifications + support). The ops routes ran on the prototype store and
  already 401'd under v1 auth — `JWT_ACCESS_SECRET` is not even set — so nothing
  real depended on them. Notifications and support return in M6 on the
  ledger-backed database.
- `money/decimal.ts` (the prototype's global Decimal setup); v1 money uses
  `money/money.ts`.

### Changed

- `GET /health` no longer advertises `mode: mock-prototype`; it reports the
  service name and `status: ok`.
- `removed-routes` e2e now asserts the six ops routes return 404.

## [0.3.0] — 2026-11-18

v1 rebuild begins. See `docs/PRD.md`; milestone M0 of §14.

### Changed

- Scope stripped to the v1 PRD. Gift cards, game top-ups, utilities, UPI QR
  scan-and-pay, referrals, rewards and the leaderboard are removed from both
  the web surface and the API (PRD §3).
- Prisma replaced by Drizzle. The schema is translated with five corrections
  the PRD pins: USDT is `NUMERIC(38,18)` and INR `NUMERIC(20,2)` (§5.1);
  `wallet_account` no longer carries `available`/`locked` balance columns,
  because the ledger is the only truth (§5 rule 1); `ledger_account_type`
  gains `BONDED`, `PENDING`, `ROUNDING` and `REVENUE` (§5.1, §5.2); and the
  gift-card and utility tables are dropped (§3).
- The displayed product name is now the `PLATFORM_NAME` config key. The
  package and repository stay `fundfusion` (§11).
- The workspace lockfile was regenerated. The previous one carried a single
  `resolved` URL across 10,171 lines and keyed every package under
  `api/node_modules/`, so `npm ci` could not work.

### Added

- GitHub Actions CI: lint, typecheck, test, end-to-end and build, against a
  real PostgreSQL service (§13.4).
- Vitest in `web`, with a route test asserting removed routes render 404.

### Fixed

- `MerchantOrdersPage.tsx` had unbalanced JSX and did not parse.
- Nine `react-hooks/rules-of-hooks` violations where hooks ran after an early
  return.
- A duplicated ternary in `CustomerProfilePage.tsx` that was always truthy.

## [0.2.0] — 2026-10-04

### Added

- In-memory mock prototype store (auth, wallets, activity)
- Decimal double-entry ledger with idempotency
- Mock deposit / send / withdraw / timed quotes
- Customer wallet screens bound to those APIs

### Notes

- No live chain, bank, or UPI calls. Process restart clears mock balances.

## [0.1.0] — 2026-10-04

### Added

- Project contract: `BLUEPRINT.md`, `PROJECT_STATE.md`, `ARCHITECTURE.md`, `DATABASE.md`, `SECURITY.md`, `API.md`, `TESTING.md`, `README.md`
- Monorepo layout: `apps/web` (Vite + React + TypeScript) and `apps/api` (NestJS + Prisma)
- Docker Compose for PostgreSQL and Redis
- Prisma schema foundation for identity, wallets, ledger, orders, and catalog entities
- Design system tokens and public marketing site
- Authentication screens (login, register, forgot password, OTP)
- Customer application shell with routed workspace pages
- Health and authentication APIs (prototype JWT + mock OTP)
- Simulated demo seed users (customer / merchant / admin)


### Notes

- All balances, quotes, and payments remain simulated.
- Gift cards, utilities, escrow engine, and admin console are scheduled for later phases.
