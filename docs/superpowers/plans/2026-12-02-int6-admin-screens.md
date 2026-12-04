# INT-6 — Admin screens on the v1 engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Wire the admin screens to the real v1 admin reads — overview, users, orders, ledger, audit — so an operator sees live ledger-derived figures in the UI, with no curl. Mirror the INT-4/INT-5 pattern: a thin `api()` adapter, then point the frozen admin screens at TanStack Query v5 reads.

**Decision carried in (2026-12-02, client):** the superseded prototype controllers removed in commit `cbabc60` **stay removed and are not restored**; INT-6 does **not** delete or add further prototype surface. Out-of-PRD admin screens (gift cards, settlements, wallets-as-mock, …) stay client-side demo mock, no backend. See [`docs/decisions/2026-11-28-keep-out-of-prd-ui-on-mock.md`](../../decisions/2026-11-28-keep-out-of-prd-ui-on-mock.md) and memory `fundfusion-phasing`.

**Architecture:** One `admin-adapter.ts` of `api()` calls against the existing `api/src/v1/v1.controller.ts` admin routes (`GET admin/overview|users|orders|ledger|audit`, backed by `AdminReadService`). Admin screens are currently 100% static mock (no `api()`/`useQuery`) — INT-6 replaces that mock data with live reads. No new backend route, table or migration.

**Tech Stack:** React + TypeScript, TanStack Query v5 (object form), Vitest + Testing Library, shared `api()` client, `dp2`/`grp2` string money formatters.

## Global Constraints

- **The ledger is the only truth; no code writes a balance** (PRD §5.1). Admin screens only read server values.
- **Money crosses the boundary as strings; a JS `number` never holds money** (PRD §5.3). Every admin figure renders via `dp2`/`grp2` on a server string. No `toFixed`, `parseFloat`, `* rate`, `type="number"` on a live money path.
- **No new backend routes/tables/migrations.** The v1 admin reads already exist; INT-6 is UI wiring only.
- **Prototype kept.** Do not restore or remove any prototype controller. (Reverses the old plan's Task 8 delete step, which is already banked in `cbabc60`.)
- **UI visual freeze (CLAUDE.md 2026-11-28):** wire existing controls; a gap or wrong-for-v1 element is raised as a deviation Q, not invented.
- **Commit messages:** conventional-commit shaped, one line, **no `Co-Authored-By:` or any attribution trailer** (repo CLAUDE.md — overrides the session attribution reminder).
- **Role gate.** The admin reads sit behind `StaffGuard` / `AdminGuard` (`@RequiresStaff` / `@RequiresAdmin`). A non-staff user hitting an admin screen gets a 403; the screen must surface that honestly, not crash.
- **TanStack Query v5 object form.**

## Live endpoint shapes (from `AdminReadService`)

- `GET admin/overview` → `{ ordersByStatus: Record<string, number>; escrowLockedUsdt: string; bondedUsdt: string; revenueUsdt: string; openDisputes: number }`
- `GET admin/users` → `{ id; email; displayName; status; emailVerifiedAt; mfaEnrolledAt; createdAt }[]`
- `GET admin/orders` → `{ orderId; status; side; usdtAmount; inrAmount; customerRate; platformFeeUsdt; customerId; merchantUserId; broadcastAt; createdAt }[]`
- `GET admin/ledger` → `{ id; transactionId; accountId; accountType; direction; amount; assetSymbol; memo; idempotency; at }[]`
- `GET admin/audit` → `audit_log` rows: `{ id, actorId, action, entity, entityId, oldValue, newValue, ipAddress, reason, createdAt }[]`
- `GET admin/disputes` → dispute queue; `GET admin/disputes/:id` → one dispute (Staff). `POST admin/disputes/:id/resolve` **moves money and requires an `Idempotency-Key`** (Admin only) — read `dispute.controller.ts` + `ResolveDisputeDto` before wiring.
- `GET admin/settings` → platform settings; `PUT admin/settings/:key` → update one (confirm guard + body).
- `POST admin/capabilities/grant` / `deny` → capability gating. Read `v1.controller.ts:121–150` for the exact body + capability keys before mapping any button; do NOT assume it means "suspend".

## Revised task order (by how much v1 backs each screen)

**Orders → Ledger/Audit → Disputes → Settings → Users (last, thinnest backing).** Dashboard (done) first. Users is last because v1 backs only identity/status/createdAt/verification — not roles, KYC (out-of-PRD §3), per-user balance, volume/trades, or its mutating actions.

---

## Task 1: Admin adapter + types + tests

**Files:**
- Create: `web/src/features/admin/admin-adapter.ts`
- Test: `web/src/features/admin/admin-adapter.test.ts`

**Produces:**
- Types mirroring the five shapes above (`AdminOverview`, `AdminUser`, `AdminOrderRow`, `AdminLedgerEntry`, `AdminAuditEntry`).
- `fetchOverview()`, `fetchAdminUsers()`, `fetchAdminOrders()`, `fetchAdminLedger()`, `fetchAdminAudit()` → the matching `GET` paths via `api()`.

- [x] **Step 1: Write the failing tests** (mock `api`, assert URL + method).
- [x] **Step 2–4: RED, implement, GREEN.**
- [x] **Step 5: Commit** — `feat(web): admin v1 read adapter`

## Task 2: Dashboard overview on v1

**Files:** Modify `web/src/features/admin/AdminDashboardPage.tsx`; test alongside.

- [x] Wire `AdminHome` to `fetchOverview` via `useQuery`; render `escrowLockedUsdt`/`bondedUsdt`/`revenueUsdt` through `dp2`, `ordersByStatus`/`openDisputes` as counts. 403 → "staff access required", not a crash.
- [x] Commit — `feat(web): admin dashboard on the v1 overview`

## Task 3: Users on v1

**Files:** Modify `AdminUsersPage.tsx`; test.

- [x] Wire to `fetchAdminUsers`; status + verification/MFA columns from server fields; dates via existing date formatter.
- [x] Commit — `feat(web): admin users on the v1 read`

## Task 4: Orders on v1

**Files:** Modify `AdminOrdersPage.tsx`; test.

- [x] Wire to `fetchAdminOrders`; money via `dp2`/`grp2`; engine status vocabulary; no mock states.
- [x] Commit — `feat(web): admin orders on the v1 read`

## Task 5: Ledger + audit on v1

**Files:** Modify `AdminAuditPage.tsx` (and the `AdminLedger` view in `pages.tsx`); test.

- [x] Wire ledger to `fetchAdminLedger` (entries newest-first, amount via `dp2`, direction/account type as-is); audit to `fetchAdminAudit`.
- [x] Commit — `feat(web): admin ledger and audit on the v1 reads`

## Task 6: Gate + demo

- [x] Non-staff reaching an admin screen is sent away or shown the 403 honestly (reuse the enrolment/gate pattern from the customer slice).
- [x] Record what each admin screen shows live vs what stays mock, in `docs/DEMO.md`.
- [x] Run the gate: `npm run lint && npm run typecheck && npm test --workspace web && npm run build --workspace web`.
- [x] Commit any doc/test updates.

---

## Mutations — rules

- **Dispute resolve** moves escrow → adapter sends an `Idempotency-Key`. Admin-guard only.
- **Mock store actions on live rows** (Suspend, Approve KYC) must NOT silently no-op with a success toast. Keep them Demo; the toast must not claim success.
- **Adjust Balance** uses `parseFloat` and writes no journal — never goes live. Stays mock, flagged.

## Out of scope (stays mock, no backend)

Gift cards, settlements, wallets-as-mock, per-user balances, KYC/verification tiers (§3), volume/trade metrics, and every other out-of-PRD admin element. Marked with `<DemoBadge />`.

## INT-6 is done when

- An operator signs in with a staff/admin role and sees live overview, users, orders, ledger and audit on the admin screens, every figure from the ledger, no money through a JS number.
- A non-staff user is refused honestly.
- No prototype surface was restored or removed.
- `lint`, `typecheck` (no new errors vs the INT-6 baseline), web `test` and web `build` pass.

---

## Close-out (2026-12-05)

Done. The five reads, disputes and the role gate are live; `docs/DEMO.md` §8
records screen by screen what is live and what stays mock.

**Found and fixed while closing out:** the route gate asked for a role the
engine never issues. `<RequireAuth role="ADMIN" />` tested
`user.roles.includes('ADMIN')`, but v1 issues `CUSTOMER | MERCHANT | SUPPORT
| SUPER_ADMIN` (`capability.types.ts`), so **every real operator was bounced
off `/admin`** and the escape hatch for admins never fired on any surface.
The role vocabulary now lives beside `homeFor` in `web/src/lib/auth.ts`
(`STAFF_ROLES`, `admits`), mirroring the server's `StaffGuard`, and a refused
user is sent to their own dashboard rather than the marketing page.

**Gate:** api `lint` and `typecheck` exit 0; web **210 tests / 29 files
pass**; `bundle` builds. Web `typecheck` still reports **22 errors, all in
inherited `main` mock files** untouched by any INT commit (`AdminMerchantsPage`,
`MarketsTableSection`, `DashboardHeader`, `MarketSectorGrid`,
`FullServicesMenu`, `SearchTokenModal`, `MobileSimulatorLayout`) — the
baseline this plan allows. Every error INT work introduced is gone. `oxlint`
errors are likewise confined to inherited mock modals, and web lint is not in
the root gate.

**Left to INT-7:** `fetchSettings` and `fetchDispute` are exported and tested
but wired to no screen — dead surface for the prune pass. The settings screen
stays fully mock until the engine's setting model and the screen's fields are
reconciled.
