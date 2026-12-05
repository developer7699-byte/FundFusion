# Phase 1 completion — the merchant surfaces and the M7 pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close what v1 still owes — the three merchant screens still reading a localStorage mock (M6 "three roles usable end to end"), and the M7 hardening pass: rate limiting actually enforced, requests traceable end to end, no API documentation served in production, and a runbook.

**Architecture:** Part A is UI wiring plus one new read. The merchant's settled volume and the platform fees they paid are **summed by PostgreSQL over their own completed orders** and cross the boundary as strings — a browser may not add money (PRD §5.1). Notices become the M6 notification centre, and the profile reads the live desk. Part B touches the composition root: `ThrottlerGuard` is registered as an `APP_GUARD` (the module is imported today and enforces nothing), a Nest middleware stamps a request id and echoes the `Idempotency-Key` into every log line, and Swagger is mounted only outside production.

**Tech Stack:** NestJS 11, Drizzle, `@nestjs/throttler` 6, React 19, TanStack Query v5, jest + supertest, Vitest + Testing Library.

**Spec:** [`docs/PRD.md`](../../PRD.md) §5 (money rules), §6.3–6.4 (who earns what), §10 (notifications), §13.3 (observability), §13.4 (testing), §13.5 (security baseline), §14 M6/M7, §15 (definition of done).

## Global Constraints

- **The ledger is the only truth, and a JavaScript `number` never holds money** (PRD §5). Every figure these screens show is a server string. A sum is computed by the database, never by the browser.
- **A read returns only the caller's own rows** (PRD §13.5, object-level IDOR). The merchant stats read is scoped to the caller's own assignments; no desk id is accepted from the client.
- **The merchant's rupee margin is outside the system** (PRD §6.4). The platform cannot report a merchant "commission earned" — on a buy the merchant *pays* the platform a fee. Screens claiming otherwise are corrected or flagged, never backed with invented numbers.
- **No new dependency.** `@nestjs/throttler` is already installed and imported.
- **UI visual freeze** (CLAUDE.md 2026-11-28): wire what exists; a figure the engine cannot produce is raised as a deviation question, not invented.
- Commits: one line, conventional-commit shaped, no attribution trailer.

## Review Focus

1. **A merchant reading another desk's volume** — a stats read scoped by anything the client sends. Owned by Task 1.
2. **A sum that drifts** — totals computed in JavaScript, or `NUMERIC` coming back through `Number()`. Owned by Tasks 1 and 2.
3. **Rate limiting that is configured but not enforced** — the state this repo is in today: `ThrottlerModule.forRoot` with no guard, so the OTP endpoint takes unlimited attempts (PRD §13.5). Owned by Task 5.
4. **A request that cannot be traced** — a duplicate-payment investigation with no request id and no `Idempotency-Key` in the logs (PRD §13.3). Owned by Task 6.
5. **Production serving its own API documentation** — `api/docs` mounted unconditionally, enumerating every admin route for an unauthenticated reader. Owned by Task 7.

---

## Part A — the merchant surfaces (M6)

### Task 1: The merchant stats read

**Files:**
- Create: `api/src/p2p/merchant-stats.service.ts`, `api/src/p2p/merchant-stats.service.spec.ts`
- Modify: `api/src/p2p/p2p.controller.ts`, `api/src/p2p/p2p.module.ts`

**Interfaces:**
- Produces:

```ts
export interface MerchantStats {
  completedTrades: number
  settledUsdt: string        // NUMERIC(38,18) as a string
  settledInr: string         // NUMERIC(20,2) as a string
  platformFeesPaidUsdt: string
  todaySettledUsdt: string
  todaySettledInr: string
}
class MerchantStatsService { async forUser(userId: string): Promise<MerchantStats> }
```

Route: `GET v1/p2p/merchant/stats`, behind `V1AuthGuard`, scoped by `merchantAssignment.userId = caller`, counting orders in `COMPLETED` only. Sums come from `sum(...)` in SQL and are returned exactly as the driver gives them (`'0'` when there are no rows).

- [x] **Step 1: Write the failing tests** (real PostgreSQL, like every other p2p spec)

```ts
it('counts only this merchant\'s completed orders', ...)                 // Review Focus #1
it('sums the USDT and INR the engine settled, as strings', ...)          // Review Focus #2
it('sums the platform fee the merchant paid', ...)
it('returns zeros for a desk that has settled nothing', ...)
it('ignores orders that are open, cancelled or refunded', ...)
```

- [x] **Step 2: Run them and watch them fail.**
- [x] **Step 3: Implement the service and the route.**
- [x] **Step 4: Run them and watch them pass.**
- [x] **Step 5: Commit** — `feat(p2p): the merchant's own settled totals`

### Task 2: The earnings screen on the engine

**Files:** Modify `web/src/features/merchant/merchant-orders-adapter.ts`, `web/src/features/merchant/MerchantEarningsPage.tsx`; test `web/src/features/merchant/merchant-earnings.test.tsx`.

The screen today multiplies a USDT figure by a hardcoded `91.5` in JavaScript, advertises a "1.50% commission per trade" the platform never pays, and awards a "VIP Gold" tier nothing computes. It is rebuilt on what the engine holds: settled volume, trades, and the platform fee the merchant paid. The tier and commission blocks are removed — the deviation is recorded in `questions/data.js` round `phase1-close-2026-12-06`.

- [x] **Step 1: Write the failing tests**

```ts
it('renders the settled totals the engine returned, not a seeded number', ...)
it('shows no figure the browser computed', ...)                          // Review Focus #2
it('shows the platform fee as paid by the desk, not earned', ...)
it('shows zeros honestly for a desk that has settled nothing', ...)
```

- [x] **Step 2–4: RED, implement `fetchMerchantStats` + the screen, GREEN.**
- [x] **Step 5: Commit** — `feat(web): merchant earnings on the engine's settled totals`

### Task 3: Merchant notices on the notification centre

**Files:** Modify `web/src/features/merchant/MerchantNoticesPage.tsx`; test `web/src/features/merchant/merchant-notices.test.tsx`.

`useNotifications()` (M6) already returns `{ notifications, unreadCount, markAsRead, markAllAsRead }` against `GET v1/notifications`. The page's four mock-store bindings map onto it one for one; `MerchantNotice.type`/`link` have no engine equivalent and go.

- [x] **Step 1: Write the failing tests**

```ts
it('lists the engine\'s notifications, not the seeded notices', ...)
it('shows the server unread count', ...)
it('marks one read through the engine', ...)
it('marks all read through the engine', ...)
```

- [x] **Step 2–4: RED, implement, GREEN.**
- [x] **Step 5: Commit** — `feat(web): merchant notices on the notification centre`

### Task 4: The desk profile on the live desk

**Files:** Modify `web/src/features/merchant/MerchantProfilePage.tsx`; test `web/src/features/merchant/merchant-profile.test.tsx`.

`fetchDesk()` returns `{ id, deskName, status, buyEnabled, sellEnabled }` and `fetchMerchantStats()` (Task 1) returns the trade count. Rating, completion rate, tier and commission have no engine source: they are removed or `<DemoBadge />`-flagged, not computed.

- [x] **Step 1: Write the failing tests**

```ts
it('shows the desk name and status the engine returned', ...)
it('shows the engine\'s completed trade count', ...)
it('flags the figures the engine does not hold', ...)
```

- [x] **Step 2–4: RED, implement, GREEN.**
- [x] **Step 5: Commit** — `feat(web): the merchant desk profile on v1`

---

## Part B — the M7 pass

### Task 5: Rate limiting that is actually enforced

**Files:** Modify `api/src/app.module.ts`, `api/src/v1/v1.controller.ts`; create `api/test/throttle.e2e-spec.ts`.

`ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }])` is imported and **no guard consumes it**, so today every route — including `POST auth/login`, which mails a sign-in code — is unlimited (PRD §13.5 requires OTP *and* API rate limiting). Register `ThrottlerGuard` as an `APP_GUARD`, and give the three credential routes (`auth/register`, `auth/login`, `auth/mfa/begin`) their own named, much tighter limit with `@Throttle`.

- [x] **Step 1: Write the failing test**

```ts
it('refuses the eleventh sign-in attempt in a minute with 429', ...)     // Review Focus #3
it('leaves an ordinary read on the general limit', ...)
```

- [x] **Step 2–4: RED, implement, GREEN.**
- [x] **Step 5: Commit** — `fix(api): enforce the rate limit the module only configured`

### Task 6: A request you can trace

**Files:** Create `api/src/common/request-context.middleware.ts` + spec; modify `api/src/app.module.ts`, `api/src/main.ts`.

PRD §13.3: "structured JSON logs carry a request id and the `Idempotency-Key` end to end — this is what turns a duplicate-request investigation from an afternoon into minutes." Middleware assigns `x-request-id` (honouring an inbound one), echoes it on the response, and logs one structured line per request carrying method, path, status, duration, the request id and the `Idempotency-Key` when the request had one. No body, no token, no money figure is logged.

- [x] **Step 1: Write the failing tests**

```ts
it('assigns a request id when the caller sent none', ...)
it('keeps the caller\'s request id when they sent one', ...)
it('logs the Idempotency-Key of a money request', ...)                   // Review Focus #4
it('never logs an Authorization header or a request body', ...)
```

- [x] **Step 2–4: RED, implement, GREEN.**
- [x] **Step 5: Commit** — `feat(api): a request id and the idempotency key through the logs`

### Task 7: Production posture and the runbook

**Files:** Modify `api/src/main.ts`; create `docs/RUNBOOK.md`; modify `docs/DEMO.md`.

- Swagger mounts only when `NODE_ENV !== 'production'` (Review Focus #5), and its description no longer says every operation is simulated — that text predates the engine.
- `docs/RUNBOOK.md` (PRD §14 M7) covers: the jobs and what each stops if `JOBS_ENABLED` is off; the five §13.3 alerts (hot wallet ceiling, gas wallet floor, reconciliation drift, watcher lag, stuck orders) with what to do about each; a reorg; a stuck order; a dispute that cannot be resolved; the key rotation gate from the phase-2 decision; and the restore drill (§13.2).

- [x] **Step 1: Gate Swagger behind the environment, with a test asserting `api/docs` 404s under `NODE_ENV=production`.**
- [x] **Step 2: Write `docs/RUNBOOK.md`.**
- [x] **Step 3: Commit** — `feat(api): no api documentation in production` and `docs(runbook): the M7 operations runbook`

### Task 8: The security pass and the definition-of-done record

**Files:** `docs/DEMO.md`, this plan's close-out; whatever the pass turns up.

- [x] **Step 1: Run `/security-review` over the branch; fix what it confirms, record what it rejects.**
- [x] **Step 2: Walk PRD §15 item by item and record where each is proven** — which test, which spec file — and state plainly that §15.7 (seven clean reconciliation days on staging) is a calendar gate no commit can close.
- [x] **Step 3: Full gate** — `npm run lint && npm run typecheck && npm test && npm run bundle --workspace web`.
- [x] **Step 4: Commit** — `docs(demo): what v1 proves, and what only a soak can`

---

## Out of scope

The `SPLIT` / `REFUND_WITH_PENALTY` arbitration screen (round 13 Q2 — the client's to confirm), the admin settings model reconciliation (grilling round 11 — stays mock), the arbitration card-heading copy pass (round 13 Q4), everything phase 2, and PRD §15.7's seven-day staging soak, which is a calendar gate rather than a task.

## Done when

The three merchant screens read the engine; no browser adds money; the rate limit refuses a flood of sign-in attempts; every request carries a traceable id and its `Idempotency-Key`; production serves no API documentation; `docs/RUNBOOK.md` exists and covers the five alerts; the security pass is run and its confirmed findings are fixed; and `docs/DEMO.md` records, honestly, which parts of §15 are proven and which wait on a soak.

---

## Close-out (2026-12-06)

Round `phase1-close-2026-12-06` answered mid-build. **Q1 went against the
recommendation:** the merchant earnings screen stays a client-side demo mock
and is integrated later, while Q2 kept the engine read — *"right just build
the api we integrate it later."* Task 2 was therefore built, reverted
(`ff0c5f6`) and the screen left on its mock with a badge; the read it will
bind to is live and tested. Q3, Q4 and Q5 were taken on the recommendation.

| Task | Commit |
|---|---|
| 1 Merchant stats read | `1a6162d` |
| 2 Earnings screen (built, then reverted per Q1) | `8be7b1f`, `ff0c5f6` |
| 3 Merchant notices on the centre | `dde855f` |
| 4 Desk profile on the live desk read | `abfa21d` |
| — Tests stop reaching the live mail provider | `6fb8f67` |
| 5 Rate limiting enforced | `8784ae3` |
| 6 Request id + idempotency key in the logs | `5c7dd83` |
| 7 No API docs in production; the runbook | `8142bf4`, `b304309` |
| 8 Security pass fix: bucket by the real client IP | `a0a2fdf` |
| 8 Definition-of-done record | `72fb1bb` |

### What the security pass found

| Severity | Finding | Outcome |
|---|---|---|
| High | **Rate limiting configured and unenforced.** `ThrottlerModule` was imported with no guard, so `POST auth/login` — which mails a sign-in code — took unlimited requests (PRD §13.5). | Fixed, `8784ae3` |
| High | **The test suite posted to the live mail provider.** `api/.env` carries a real `RESEND_API_KEY` and `emailSenderFrom()` binds the real sender whenever one is present, so every e2e registration mailed through Resend — which refused it and turned sign-up into a 500. A suite that can mail a real address is a data-exposure path, not a flake. | Fixed, `6fb8f67` |
| Medium | **The new limit would have bucketed by the proxy.** With no `trust proxy`, every request behind a balancer shares one IP, so ten bad sign-in attempts would have locked out the whole platform. Trusting the header outright is the opposite failure. | Fixed with a bounded hop count, `a0a2fdf` |
| Medium | **Production served its own API documentation**, enumerating every admin route to an unauthenticated reader. | Fixed, `8142bf4` |
| Low | Sessions live in `localStorage`, exposed to XSS. Moving to httpOnly cookies touches every call site and is a decision nobody has been asked for. | Recorded in `DEMO.md` §11 |
| Low | No alert transport, no hot-wallet ceiling threshold, no restore drill. | Recorded as release gates |

Checked and clean: no `sql.raw` or string-interpolated SQL, no `eval` or
`child_process`, no secret-shaped string tracked by git, object-level scoping
on every read this slice touched (the stats read takes no desk id at all),
and the request log carries no body, token or amount.

### Gate

api `lint` and `typecheck` exit 0; api **690 unit tests / 68 suites**; api
**95 e2e tests / 8 suites**; web **232 tests / 32 files**; `vite build`
builds. Web `tsc -b` keeps the 22 inherited-mock errors recorded as the
baseline since INT-6 — none in a file this slice touched.

**Found while gating:** running the unit suite and the e2e suite against the
same PostgreSQL at the same time makes both fail on foreign-key and unique
constraints. They are not isolated from each other; run them one after the
other, as CI does.

### What phase 1 does not close

PRD §15.7 — seven clean reconciliation days on staging — is a calendar gate,
not a task, and it is recorded in `RUNBOOK.md` §4 beside the provider key
rotation. Everything else in §15 is proven by a named test; `DEMO.md` §11
lists which.
