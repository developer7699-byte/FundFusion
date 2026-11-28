# Design — Integrate the v1 engine into the confirmed `main` UI (main as home)

Date: 2026-11-28
Integration branch: `feat/v1-integration` (cut from `main`)
Engine source branch: **`feat/v1-rebuild`** (latest; contains `feat/v1-ui-customer` + running docs)
Status: **approved** 2026-11-28 (open decisions resolved — `questions/data.js` round `int-r1`)
Supersedes: `docs/superpowers/specs/2026-11-22-ui-rebuild-on-v1-design.md`
(direction reversed — see Approaches)

## Intent and why

The client has **confirmed the `main` branch UI** as the finished product
design — customer, merchant and admin surfaces, plus features beyond PRD v1
scope (gift cards, utilities, scan-pay, virtual cards, copy-trade, launchpad,
leaderboard, rewards/referral, markets, earn). `main`'s screens are driven by a
**NestJS + Prisma prototype backend that returns demo data**, and by client-side
`localStorage` stores (`admin-store`, `merchant-store`, `payment-methods`,
`notifications`). The real product lives on `feat/v1-rebuild`: a ledger-true v1
**NestJS + Drizzle** engine (auth, wallet on BSC testnet, P2P engine, disputes,
reconciliation) with tests.

We make `main` the **home** and bring the real engine to it, so any future UI
change the designer pushes to `main` reaches us by a `git pull` — never another
hand-copy. On an integration branch cut from `main` we merge the engine in
(replacing the Prisma prototype), bring our guardrail docs and CI across, then
wire `main`'s UI to the real engine **one screen at a time**, deleting the
matching mock as each screen goes live.

Out-of-PRD screens stay **usable on their existing client-side mock**, clearly
flagged, with **no backend** behind them. The client wants the app to behave as
it does on the mock; this gives that while keeping the real backend to PRD scope.

**Not a shipping step.** Testnet-only, internal. That framing is what makes the
out-of-PRD decision acceptable.

## Goals

- An integration branch `feat/v1-integration` cut from `main`, where our Drizzle
  engine replaces `main`'s Prisma prototype `api/`; our guardrails come across
  (`docs/` incl. PRD, `CLAUDE.md`, `AGENTS.md`, `docker/`, `.github/` CI,
  `questions/`); root identity is reconciled to ours; build is green.
- The core loop runs on `main`'s **exact** design against v1 on testnet: sign in
  (email + password → email OTP → TOTP money gate), see wallet balance and
  activity, deposit (receive), withdraw, buy, sell, read an order's detail incl.
  the frozen payee instruction, raise a dispute; merchant order desk; admin
  consoles (overview / users / orders / disputes / ledger / settings).
- Every money figure comes from the ledger via v1. Money is a **string** end to
  end; a JS `number` never holds money. Money POSTs carry an `Idempotency-Key`.
  Display rounds to **2 dp** only (per `fundfusion-ui-alignment-decisions`).
- `main`'s `web/` is edited as little as the engine allows (see the seam rule) so
  the designer's future pushes to `main` pull in with least conflict.
- Out-of-PRD screens remain usable on flagged client mock; **zero backend routes
  or tables** exist for them (CLAUDE.md scope line held at the backend).

## Non-goals

- Building real backends for any PRD §3 out-of-scope feature (gift cards, game
  top-ups, utilities, UPI QR scan-and-pay, virtual cards, copy-trade, launchpad,
  leaderboard, rewards/referral, markets/trading, staking/earn). Re-entry path is
  PRD §9.3 / §18 — a capability against a client-supplied API, later.
- Mainnet. Native apps (PRD §16).
- Notification/PWA hardening beyond what `main` already draws (PRD M6/M7).

## Anti-goals (failure even if it "works")

- A money figure that passed through a float, or a balance read from anything
  but the ledger.
- A backend route, table or migration for an out-of-PRD feature.
- Edits to `main`'s screen files so broad that routine designer pushes conflict
  on every pull.
- A screen that cannot be told apart in its three states — engine-live,
  client-mock, and testnet-simulated. It must read as deliberate, never a bug.

## Constraints

- **Money rules (PRD §5, CLAUDE.md):** ledger is the only truth; money is a
  string computed with a decimal library; USDT `NUMERIC(38,18)`, INR
  `NUMERIC(20,2)`; money mutations carry an `Idempotency-Key`.
- **Scope (PRD §3, CLAUDE.md):** no backend routes or tables for out-of-scope
  features. A **client-side** `localStorage` mock of a deferred feature is UI,
  not backend surface, and is permitted here (recorded below).
- **Commit rules (CLAUDE.md):** one-line conventional-commit messages; **never** a
  `Co-Authored-By` or any attribution trailer.
- **Asking (AGENTS.md):** grouped design questions go through
  `questions/questions.html` + `questions/data.js` (append-only, heredoc).
- **Drizzle, not Prisma** (PRD §16): row locking is the product's crux.

## Security finding — fix in INT-0, before the engine lands on shared `main`

`POST /api/v1/admin/seed` (`api/src/v1/v1.controller.ts:45`) has **no
`@UseGuards`**, unlike every other `admin/*` route (all `AdminGuard`). On a
shared branch an open seed endpoint is a live risk. Gate it by environment
(testnet/dev only) and/or `AdminGuard` as part of INT-0. The client's
"keep backend safe" makes this non-optional.

## Approaches considered

1. **Bring `main`'s UI into our feature branch** (the superseded 2026-11-22
   plan). — Rejected: makes the feature branch the home, so every future UI
   update from the designer on `main` becomes a hand re-copy / painful merge. It
   inverts the pull direction the client asked for.
2. **`main` as home: integration branch off `main`, merge the engine in, replace
   the prototype, wire in place (CHOSEN).** Designer UI updates arrive by pulling
   `main`. One real backend. UI delinks mock screen-by-screen; out-of-PRD stays
   flagged client mock.
3. **Thin BFF** matching the prototype's contract, real engine behind it. —
   Rejected: doubles the public route surface we must secure; a second source of
   truth to keep in step with the engine.

Chosen: **2** (client-selected). It honors "pull directly," keeps one ledger-true
backend, and lets the mock fall away incrementally.

## The how, as decided

### Stage INT-0 — branch, engine merge, green build

- Engine source is **`feat/v1-rebuild`**. Tag its tip as a **donor** (`ui-donor`)
  so these survive as copy-references for INT-1+: the MFA/OTP pages, our v1
  client (`web/src/lib/api.ts`), `web/src/spine/*`, the vitest harness and the
  integration tests.
- `git switch -c feat/v1-integration main`, then **merge** `feat/v1-rebuild`. A
  merge (not copy-by-path) keeps the engine's commit history. `git merge-tree`
  shows conflicts fall in `web/` **only**; `api/`, root `package.json`,
  `docker/`, `docs/`, `.github/`, `questions/` land automatically.
- Resolve the `web/` conflicts to **`main`'s** version (the confirmed UI wins).
  Then `git rm` the web files that exist only on our side (spine, our tests) —
  the donor tag preserves them.
- Reconcile root identity to ours (`fundfusion`, Drizzle scripts) where the merge
  surfaces it. Archive `main`'s prototype top-level docs
  (`BLUEPRINT/ARCHITECTURE/SECURITY/DATABASE/TESTING/API/PROJECT_STATE.md`) under
  `docs/archive/nexora-prototype/`.
- Gate `admin/seed` (security finding above).
- Done-check: `git diff --stat main HEAD -- web/` shows only intended additions;
  build green (`lint/typecheck/test/build`; api jest `--watchman=false`).

### The seam — adapters for reads, new files for engine-required steps

- Keep `main`'s existing `api()` wrapper as the single HTTP client, folding in our
  discipline: base `/api/v1`, `Idempotency-Key` on money POSTs, string money,
  auto-refresh. (Token-key naming `nx.*` vs `ff.*` — builder's call; pick one.)
- Add **one adapter module per domain** (auth, wallet, orders/P2P, merchant,
  admin) in new files, each exposing the signatures the screens already use and
  translating `main`'s contract to the engine's `/api/v1` paths and shapes.
- **A screen's data reads flip mock→live by swapping one import to the adapter.**
  But where the engine needs a step `main` never draws, that is **not** a simple
  swap — new UI goes in **new files + routes in `App.tsx`**, and the affected
  screen files take limited edits. These are:
  - **MFA enrolment** — `MoneyGateGuard` 403s every wallet/deposit/P2P route until
    TOTP is enrolled; `main` has no such screen.
  - **Quote→order two-step** for buy/sell, and **dropping the dealer offer-book**
    (`P2PRatesSection`) for the one-price auto-match ruling.
  - **Withdrawal** allowlist + per-request TOTP `code`; sell/accept `paymentMethodId`.
  - **Pre-enrolment state** for `/customer/overview`.
  "Minimal edits" is the goal, not an absolute — see open decision (b).
- A single **data-source flag** gates out-of-PRD screens to their existing client
  stores (mock), with a visible Demo marker; default **on** in dev/testnet so the
  app behaves like the mock.

### Data provenance vs testnet simulation (my call)

Three states must stay distinguishable: engine-live, client-mock, testnet-sim.
The engine's envelope **always** sets `meta.simulated=true` on testnet
(`api/src/common/http.ts`), and `main` already renders a site-wide "Prototype
mode … simulated" banner keyed off it. Decision: **provenance comes from which
adapter served the data (live vs mock), not from the envelope flag.** Keep the
testnet banner (it is true — no real money on testnet). Give out-of-PRD **mock**
screens a distinct Demo marker so the states never blur.

### UI → engine contract gap map

The confirmed UI's **only** real backend calls are 19 paths, all core (auth,
`/customer/overview`, `/wallet*`, `/orders*`). The entire merchant and admin
consoles and every out-of-PRD feature are client-store / inline mock today.

| `main` UI call | Engine target (`/api/v1`) | Work |
|---|---|---|
| `POST /auth/login` | `auth/login` | shape-adapt |
| `POST /auth/otp/request`, `/auth/otp/verify` | `auth/login/verify` (email OTP, PRD §9.1; fixed-OTP env exists for testnet) | map |
| `POST /auth/register` | `auth/register` → `auth/register/verify` | map two-step |
| `GET /auth/me`, `POST /auth/refresh` | `auth/me`, `auth/refresh` | ✓ |
| `POST /auth/logout` | — | client token clear, or add endpoint (builder) |
| (MFA / TOTP money gate) | `auth/mfa/begin` → `auth/mfa/confirm` | **new screen** in `main`'s style (donor ref) |
| `GET /customer/overview` | — | **build** read-only aggregation + a pre-enrol state (int-r1 Q2) |
| `GET /wallet` | `wallet/summary` / `wallet/balances` | shape-adapt; INR estimate already server-side (see below) |
| `POST /wallet/deposits` | engine deposit flow (testnet, PRD M3) | real address + poll; drop simulate buttons (int-r1 Q6) |
| `POST /wallet/send` | — (SEND parked) | parked / flagged (int-r1 Q4) |
| `POST /wallet/withdrawals` | `wallet/withdrawals` + `allowlist`, TOTP `code` | new fields |
| `GET /wallet/activity/:id` | `wallet/activity` (+ detail) | build detail if missing |
| `GET/POST /orders`, `/orders/:id`, `/cancel`, `/dispute` | `p2p` `orders`, `orders/:id`, cancel (verify/build), `p2p/orders/:id/dispute` | map; state×side action matrix from prior spec applies |
| payment methods (`CustomerProfilePage`, merchant payout) | `v1/wallet/payment-methods` GET/POST/PATCH `:id/default`/DELETE | ✓ exists — wire (may also cover the payee/payment-method data premise) |
| merchant console (store today) | `p2p/merchant/desk`, `merchant/feed`, `orders/:id/accept|confirm|utr` | switch off `merchant-store` |
| admin console (store today) | `admin/overview|users|orders|disputes|ledger|audit|settings`, capability grant/deny | switch off `admin-store`; out-of-PRD admin pages (gift cards) stay mock |

**Third bucket — in-PRD but the engine lacks the endpoint** (open decision c):
admin balance-adjust (**only** as a compensating journal, money-rule 1),
settlement approve/reject with UTR, merchant pause (ACTIVE/PAUSED) + settlement/
withdrawal queues, password reset (`main` draws forgot-password; PRD §9.1 is
email+password). Google OAuth is a PRD §9.1 seam, not primary. **Resolved (int-r1 Q3):** build
password reset + settlement approve/reject now; defer merchant pause/queues +
balance-adjust (only ever a compensating journal when built) and flag those
screens.

### Money handling

- Strings from API to DOM; display via `main`'s formatters at 2 dp only; never
  parse a money string to a `number`; the UI never re-derives money.
- INR estimate is **server-computed and already live** (commit `77a15a8`: CoinDCX
  feed → indicative INR on wallet reads). Display only; no UI multiply.

### Decisions carried forward (defaults, correctable)

- MFA enrolment screen drawn in `main`'s visual language (prior spec ui-r2 Q2).
- One platform price; drop the dealer offer-book `P2PRatesSection` (memory;
  confirmed int-r1 Q2).
- Deposit = real address + pending→confirmed poll (int-r1 Q6; no simulate).
- Client-blocked items render as flagged mock (follows the out-of-PRD choice).
- Internal Send stays parked (int-r1 Q4).

### Migration order (milestone-aligned)

INT-0 branch + engine merge (+ gate `admin/seed`) + green build → INT-1 auth
(login / email OTP / TOTP gate / **password reset**) → INT-2 wallet reads
(overview incl. pre-enrol state, wallet, activity; INR already live) → INT-3
deposit (real + poll) / withdraw (allowlist + TOTP) → INT-4 P2P buy / sell
(one-price) + order detail / dispute → INT-5 merchant desk (pause/queues
deferred-flagged) → INT-6 admin consoles + **settlement approve/reject**
(balance-adjust deferred-flagged) → INT-7 out-of-PRD flag pass + record the
override + prune/polish. **The integration branch merges back to `main` at each
milestone** (int-r1 Q1). One commit per step; real-Postgres tests on ledger
paths.

### PRD / CLAUDE.md override — recorded, not silently applied

Keeping out-of-PRD screens (flagged client mock) deviates from PRD §3 non-goals,
PRD M0 "delete out-of-scope screens", and the prior spec's inert-face rule.
Applied as: a `docs/decisions/` note (override + limit: **UI mock only; no
backend routes/tables**); a pointer from PRD §3 / M0 to it; a CLAUDE.md scope
clarification (client-side demo mock permitted; backend routes/tables not), kept
in sync across global `CLAUDE.md`, repo `AGENTS.md`, repo `CLAUDE.md`. I draft the
text for approval; I do not edit the rule files silently.

## What's left to the builder

- Adapter module shapes; the token-key choice; the Nest error-envelope →
  `{success,error:{code}}` mapping; the `orders/:id/cancel` build; dispute-enum
  match; email-OTP delivery on testnet (fixed-OTP env exists).
- The data-source flag's name and per-environment default.
- Port order within a milestone; reconcile per-field shape mismatches (prefer the
  engine shape; raise a missing endpoint, don't invent one).
- Which admin/merchant **sub-pages** are in-PRD (wire) vs out (flagged mock).
- Keep CI green.

## Resolved decisions — round `int-r1`

- **(a) Merge-back at each milestone.** The integration branch merges back to
  `main` per milestone; from then on the designer runs the full stack
  (Postgres + docker) to run the UI. This is what makes "one home, pull to sync"
  hold.
- **(b) We draw the engine-required flows** in `main`'s visual language, in new
  files, with minimal edits to existing screens (ui-r2 Q2 precedent). The
  one-price auto-match ruling still binds now `main` is home.
- **(c) Build now:** password reset, and settlement approve/reject (with UTR).
  **Defer and flag:** merchant pause/queues, and admin balance-adjust (the latter
  only ever as a compensating journal if/when built).
- **(d) Send stays parked** (flagged) — standing decision.
- **(e) Default milestone order**, wired step by step.
- **(f) Deposit = real address + pending→confirmed poll.** No simulate buttons.

## Out of scope for this design

The out-of-PRD backends, mainnet, native apps, and the M7 reconciliation soak
remain PRD-tracked, separate work.
