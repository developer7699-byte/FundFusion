# INT-2 — MFA enrol + wallet reads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A signed-in customer enrols an authenticator (TOTP), then sees their real ledger balance and activity on the confirmed dashboard and wallet screens — all from the v1 engine, money as strings, no JS-number math.

**Architecture:** Wallet reads are behind the engine's MFA money-gate (PRD §9.1: no balance until an authenticator is enrolled), so MFA enrolment is on the critical path. The engine already serves `/v1/wallet/summary` (per-bucket balances + server-computed indicative INR) and `/v1/wallet/activity`; the UI's `/customer/overview`, `/wallet`, and `/wallet/activity/:id` are mapped to those by a thin wallet adapter — the one new backend change is a server-computed **total** (and its INR) added to `/wallet/summary`, because summing buckets is money math and must not run in a JS number. The dashboard/wallet screens are rewired to display the engine's strings (2 dp) and their mock float/localStorage balance math is removed.

**Tech Stack:** NestJS + Drizzle (api, decimal money lib in `api/src/money`), Vite + React, `qrcode.react` (restored), main's `api()` client, vitest, Jest e2e (real Postgres).

**Spec:** `docs/superpowers/specs/2026-11-28-engine-into-main-ui-design.md` (INT-2). Money per PRD §5 and memory `fundfusion-ui-alignment-decisions` (#2 math server-side, display 2 dp; #5 USDT only, no BTC/ETH). Scope confirmed: MFA enrol + wallet reads together.

## Global Constraints

- **Commits:** one-line conventional-commit messages; **never** a `Co-Authored-By`/attribution trailer.
- **Money (PRD §5.1):** balances/totals/INR are strings computed with the decimal lib server-side; a JS `number` never holds money; the UI formats to 2 dp for display only and never multiplies or sums money.
- **USDT only** in the wallet UI this slice (memory #5); drop BTC/ETH asset rows.
- **Scope (PRD §3):** no backend for out-of-PRD features; the only backend change here is the `/wallet/summary` total.
- **Clean-pull:** edits to the designer's screens confined to removing mock money math and reading real fields; no restyling.
- **api jest:** `--watchman=false`.

## Review Focus

- **Non-enrolled user** (fresh register) hitting a wallet screen must be sent to MFA enrolment, not shown a 403 error or a blank balance. → Task 4/5 (gate on `me.mfaEnrolledAt`).
- **Indicative-rate feed down** (`usdtInrRate === null`): the UI shows USDT only, no INR, and never a `NaN`/`₹0`. → Task 1 + Task 5.
- **No JS-number money**: grep the touched screens — no `parseFloat(...money...)`, no `* rate`, no bucket summation in the client. → Task 5.
- **Enrol begin runs once**: re-POSTing `/auth/mfa/begin` after a confirmed enrol errors. The donor screen already guards this with a ref — preserve it. → Task 3.
- **Already-enrolled user** re-visiting `/enrol` should not re-begin; route them home. → Task 3/4.

---

### Task 1: Engine — server-computed total on `/wallet/summary`

**Files:**
- Modify: `api/src/wallet/v1/wallet-v1.controller.ts` (the `summary` response) or its balance service.
- Test: `api/test/wallet-v1.e2e-spec.ts` (add a case) — real Postgres.

**Interfaces:**
- Produces: `/v1/wallet/summary` additionally returns `total` (string USDT = available + locked + pending, decimal-summed) and `totalInr` (string, `approxInr(total, rate)` or null when the rate is null). Existing fields unchanged.

- [ ] **Step 1: Write the failing e2e** — seed a user with known ledger postings (follow the existing wallet-v1 e2e setup), enrol MFA (the suite already does this for money routes), GET `/api/v1/wallet/summary`, assert `data.total` equals the decimal sum of `available+locked+pending` as a string, and `data.totalInr` is a string (or null when rate null).
- [ ] **Step 2: Run, verify it fails** — `npm run test:e2e --workspace api -- --watchman=false wallet-v1` → FAIL (`total` undefined).
- [ ] **Step 3: Implement** — in `summary`, compute `total` with the decimal lib in `api/src/money` (never a JS number), and `totalInr` via the same `approxInr` already used, null when `usdtInrRate === null`. Add both to the `ok({...})` payload.
- [ ] **Step 4: Run, verify pass**; then the full api suite stays green (`npm run test --workspace api -- --watchman=false` and `test:e2e`).
- [ ] **Step 5: Commit** — `feat(wallet): server-computed total and total INR on summary`.

---

### Task 2: Web infra — brand, qrcode, MFA context, homeFor

**Files:**
- Create: `web/src/lib/brand.ts` (restore from `ui-donor`).
- Modify: `web/package.json` (add `qrcode.react`), `web/src/lib/auth.ts` (add `beginMfa`/`confirmMfa` to `AuthContextValue`, add `homeFor`), `web/src/app/providers.tsx` (implement them).
- Test: `web/src/app/auth-provider.test.tsx` (add MFA cases).

**Interfaces:**
- Consumes: engine `/auth/mfa/begin` → `{secret}`, `/auth/mfa/confirm {code}` → `{enrolled:true}` (both need the session from INT-1).
- Produces on `AuthContextValue`: `beginMfa(): Promise<string>` (returns the secret), `confirmMfa(code: string): Promise<void>` (on success reloads `me` so `mfaEnrolledAt` is fresh and sets user). Also export `homeFor(user): string` (`ADMIN`→`/admin/dashboard`, `MERCHANT`→`/merchant/dashboard`, else `/customer/dashboard`) and `PLATFORM_NAME` from `lib/brand`.

- [ ] **Step 1: Write failing tests** — `beginMfa()` posts `/auth/mfa/begin` and returns its `secret`; `confirmMfa(code)` posts `/auth/mfa/confirm` then reloads `/auth/me` and the user's `mfaEnrolledAt` becomes set; `homeFor` maps roles correctly.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement** — restore `lib/brand.ts` (`git checkout ui-donor -- web/src/lib/brand.ts`); `npm i qrcode.react` in web; add the two methods to the provider (mirror the donor `SpineAuth` enrol calls) and `homeFor` to `lib/auth.ts`; extend `AuthContextValue`. `SessionUser` gains `mfaEnrolledAt?: string | null` (from `/auth/me`).
- [ ] **Step 4: Run, verify pass**; whole web suite green.
- [ ] **Step 5: Commit** — `feat(web): mfa enrol context, brand and qrcode`.

---

### Task 3: MFA enrolment screen

**Files:**
- Create: `web/src/features/auth/MfaEnrollPage.tsx` (port from `ui-donor`).
- Modify: `web/src/App.tsx` (add the `/enrol` route).
- Test: `web/src/features/auth/mfa-enroll.test.tsx` (port/adapt the donor `auth-v1.test.tsx` MFA parts).

**Interfaces:** Consumes `beginMfa`/`confirmMfa`/`homeFor` (Task 2).

- [ ] **Step 1: Write failing tests** — on mount it calls `beginMfa` once and shows the secret; entering a code and submitting calls `confirmMfa` then navigates `homeFor(user)`; an already-enrolled user (`mfaEnrolledAt` set) does not call `beginMfa` and is routed home.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement** — `git checkout ui-donor -- web/src/features/auth/MfaEnrollPage.tsx`; reconcile imports to the current tree (`AuthLayout` from `./pages`, `PLATFORM_NAME` from `@/lib/brand`, `homeFor`/`useAuth` from `@/lib/auth`); keep the begin-once ref guard and the 6-box code input. Add `<Route path="/enrol" .../>` in `App.tsx`.
- [ ] **Step 4: Run, verify pass**; web suite green.
- [ ] **Step 5: Commit** — `feat(web): authenticator enrolment screen and route`.

---

### Task 4: The enrol gate (post-verify routing)

**Files:**
- Modify: `web/src/app/providers.tsx` (`verifyLogin`/`verifyRegister` already set the user; no change) and `web/src/features/auth/pages.tsx` `VerifyOtpPage` — route by enrolment, not only role.
- Test: `web/src/features/auth/auth-pages.test.tsx` (add cases).

**Interfaces:** Consumes `me.mfaEnrolledAt`, `homeFor`.

- [ ] **Step 1: Write failing tests** — after a successful verify where `me.mfaEnrolledAt` is null, navigation is `/enrol`; when it is set, navigation is `homeFor(user)`.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement** — in `VerifyOtpPage`'s success branch, `navigate(me.mfaEnrolledAt ? homeFor(me) : '/enrol')`. (Replace the inline role-branch with `homeFor`.) The two-step login OTP and register OTP both pass through here.
- [ ] **Step 4: Run, verify pass**; web suite green.
- [ ] **Step 5: Commit** — `feat(web): route to enrolment until the authenticator gate is passed`.

---

### Task 5: Wallet adapter + wire the dashboard and wallet

**Files:**
- Create: `web/src/features/customer/wallet-adapter.ts` (maps engine reads to the UI shapes).
- Modify: `web/src/features/customer/CustomerDashboard.tsx` (overview), `web/src/features/customer/wallet-flows.tsx` (`WalletHome`, `TransactionDetailFlow`).
- Test: `web/src/features/customer/wallet-reads.test.tsx` (new).

**Interfaces:**
- Consumes: `/v1/wallet/summary` (`{balances:{available,locked,bonded,pending}, usdtInrRate, inr, total, totalInr, address, network}`), `/v1/wallet/activity` (rows).
- Produces adapter functions returning the shapes the screens already consume: `fetchOverview(): Overview` (`{ usdtInrRate, wallet:{ totalUsdt: summary.total, inrEstimate: summary.totalInr } }`), `fetchWallet(): WalletSnap` (`wallet:{availableUsdt:balances.available, lockedUsdt:balances.locked, totalUsdt:summary.total, inrEstimate:summary.totalInr}`, `assets:[USDT only]`, `activity: from /wallet/activity`), `fetchActivity(id): <detail>` (find the row in `/wallet/activity` by id).

- [ ] **Step 1: Write failing tests** — `fetchOverview`/`fetchWallet` map summary→shape with money as the engine's strings (assert `totalUsdt === summary.total`, **no** client multiplication); when `usdtInrRate` is null, `inrEstimate` is null/absent and the UI shows USDT only; `assets` contains USDT only (no BTC/ETH).
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement** — write `wallet-adapter.ts`; point `CustomerDashboard`'s `useQuery(['overview'])` at `fetchOverview` and **delete** the `addedDepositBalance`/`localEarnedBal`/`spentBalance` localStorage math and the `netBalance * rateNum` computation — display `totalUsdt` (2 dp) and the server `inrEstimate` only. Point `WalletHome` at `fetchWallet` and `TransactionDetailFlow` at `fetchActivity`; drop the BTC/ETH rows. Use the existing `usdt`/`inr` formatters for display only.
- [ ] **Step 4: Run, verify pass**; web suite green.
- [ ] **Step 5: Commit** — `feat(web): wire dashboard and wallet to the ledger, drop mock money math`.

---

### Task 6: INT-2 gate — green + smoke

**Files:** none (verification + tiny fixes in the touched files only).

- [ ] **Step 1** — `npm run test --workspace web` green; `npm run test --workspace api -- --watchman=false` and `test:e2e` green (Task 1's backend change).
- [ ] **Step 2** — `npm run typecheck:web`: no errors in the files this milestone created/edited (`wallet-adapter.ts`, `MfaEnrollPage.tsx`, `CustomerDashboard.tsx`, `wallet-flows.tsx`, `providers.tsx`, `lib/auth.ts`, `lib/brand.ts`, `pages.tsx`). Other screens' debt stays deferred.
- [ ] **Step 3** — no-JS-money check: `grep -nE "parseFloat|\\* *rate|Number\\(" web/src/features/customer/CustomerDashboard.tsx web/src/features/customer/wallet-flows.tsx` shows no money math remains.
- [ ] **Step 4 — manual smoke:** stack up (`ALLOW_SEED=true OTP_STATIC_DEV=000000 dev:api`, db up/migrate, seed, `dev:web`); register → `000000` → **enrol** (scan the QR / type the secret into an authenticator, enter the 6-digit code) → land on the dashboard showing a real (zero) balance; a deposit/credit in the ledger reflects on refresh. Record the result.

---

## Self-review notes
- **Scope:** MFA enrol + wallet reads (user-confirmed as one unit). Deposit/withdraw (money mutations) are INT-3.
- **Backend:** only the `/wallet/summary` total (money-rule-correct server-side sum); everything else composes existing engine reads via the adapter.
- **Money:** every balance/total/INR is an engine string; the mock float/localStorage math is deleted (Task 5); Review Focus pins the no-JS-money and rate-down cases.
- **Clean-pull:** screen edits limited to data-source + removing mock math; no restyle.
