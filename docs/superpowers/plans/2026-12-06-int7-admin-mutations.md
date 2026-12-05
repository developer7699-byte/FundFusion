# INT-7 — Dispute resolution on the v1 engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A SUPER_ADMIN ends a dispute from the admin screen — the engine posts the resolution journal, the queue and the dashboard reflect it, and a refusal is shown rather than a success toast.

**Architecture:** One mutation added to `admin-adapter.ts` (`resolveDispute`), called from the existing arbitration modal in `AdminDisputesPage.tsx` through a TanStack `useMutation`. No new backend route, table or migration: `POST v1/admin/disputes/:id/resolve` exists, is `SUPER_ADMIN`-only and already demands an `Idempotency-Key`. The dead `fetchSettings` / `fetchDispute` exports that INT-6 left behind are pruned in the same slice.

**Tech Stack:** React 19, TanStack Query v5 (object form), Vitest + Testing Library, the shared `api()` client, `newIdempotencyKey()`, `dp2`/`grp2` string money formatters.

**Spec:** [`docs/PRD.md`](../../PRD.md) §6.10 (disputes), §9.2 (role split), §9.4 (typed reason, attributed), §5 (money rules). Carried in from [`2026-12-02-int6-admin-screens.md`](2026-12-02-int6-admin-screens.md) close-out: *"Left to INT-7: `fetchSettings` and `fetchDispute` are exported and tested but wired to no screen."*

## Global Constraints

- **The ledger is the only truth** (PRD §5 rule 1). The screen sends an outcome and a reason; every figure it shows is a server string. No screen-side arithmetic on money.
- **Resolving moves money, so it carries an `Idempotency-Key`** (PRD §5 rule 2). One key per opened ruling, stable across a retry of that same ruling.
- **`SUPER_ADMIN` alone resolves** (PRD §9.2). SUPPORT reads the queue and must not be shown a control that can only 403 — the server's `AdminGuard` is mirrored, not duplicated as a guess.
- **A privileged action carries a typed reason** (PRD §9.4). The note field is required and is sent as `reason`; an empty one never reaches the engine.
- **UI visual freeze** (CLAUDE.md 2026-11-28): wire the controls that exist. A label that would state the wrong party is corrected from server data, not re-designed; anything beyond that is raised as a deviation question, not invented.
- **No new backend route, table or migration.**
- Commits: one line, conventional-commit shaped, no attribution trailer.

## The engine's vocabulary, and where the screen disagrees

`ResolveDisputeDto` takes `outcome: RELEASE | REFUND | SPLIT | REFUND_WITH_PENALTY`, `reason`, and `counterpartyAmount` for a split. `ResolutionService.plan()` fixes what each means:

| Outcome | Journal | Who receives the escrow |
|---|---|---|
| `RELEASE` | the settlement legs that would have run | the **counterparty**: the merchant on a SELL, the customer on a BUY |
| `REFUND` | escrow back where it came from | the **escrower**: the customer on a SELL, the merchant on a BUY |

The screen's two buttons are hardcoded "Force Release … to Buyer" and "Refund Escrow to Merchant". **That is true on a BUY and backwards on a SELL**, where the customer escrowed the USDT and a release pays the merchant. The party in both labels is therefore derived from `dispute.side`; the control count, placement and styling do not change. Recorded as a deviation in `questions/data.js` round `int7-dispute-resolution-2026-12-06`.

`SPLIT` and `REFUND_WITH_PENALTY` have no control on the frozen screen and none is invented here — out of scope, and asked in the same round.

## Review Focus

1. **A SELL dispute ruled with a BUY's label** — the operator reads "release to buyer", clicks, and the merchant is paid. Owned by Task 2.
2. **One ruling posting two journals** — a double-clicked or retried submit that sends a fresh key each time. Owned by Tasks 1 and 2.
3. **A control that can only be refused** — SUPPORT shown the ruling buttons. Owned by Task 2.
4. **A refusal dressed as a success** — a 403/409/400 that closes the modal with a confirmation toast, the failure mode the demo gate was hiding. Owned by Task 2.
5. **A stale queue after a ruling** — the resolved dispute still listed as active, and the dashboard's open-dispute count unchanged. Owned by Task 2.

---

### Task 1: The resolve mutation in the adapter

**Files:**
- Modify: `web/src/features/admin/admin-adapter.ts`
- Test: `web/src/features/admin/admin-adapter.test.ts`

**Interfaces:**
- Consumes: `api()` from `@/lib/api`.
- Produces:

```ts
export type DisputeOutcome = 'RELEASE' | 'REFUND' | 'SPLIT' | 'REFUND_WITH_PENALTY'

/** Money mutation: the server requires an Idempotency-Key (400 without). */
export async function resolveDispute(
  id: string,
  input: { outcome: DisputeOutcome; reason: string; counterpartyAmount?: string },
  idempotencyKey: string,
): Promise<AdminDispute>
```

- [x] **Step 1: Write the failing tests**

```ts
it('POSTs /admin/disputes/:id/resolve with the outcome and reason', ...)
it('sends the Idempotency-Key it was given', ...)                         // Review Focus #2
it('omits counterpartyAmount unless a split asks for one', ...)
```

- [x] **Step 2: Run them and watch them fail** — `npm test --workspace web -- admin-adapter`. Expected: `resolveDispute is not a function`.
- [x] **Step 3: Implement `resolveDispute`** in `admin-adapter.ts`, mirroring `acceptOrder` in `web/src/features/merchant/merchant-orders-adapter.ts` (header set in `init.headers`, body `JSON.stringify`).
- [x] **Step 4: Run them and watch them pass.**
- [x] **Step 5: Commit** — `feat(web): admin dispute resolve adapter`

---

### Task 2: The ruling modal on the engine

**Files:**
- Modify: `web/src/features/admin/AdminDisputesPage.tsx`
- Test: `web/src/features/admin/AdminDisputesPage.test.tsx`

**Interfaces:**
- Consumes: `resolveDispute`, `DisputeOutcome` (Task 1); `newIdempotencyKey` from `@/lib/idempotency`; `useAuth` from `@/lib/auth`; `ApiError` from `@/lib/api`.
- Produces: nothing further imports this screen.

What changes, and nothing else:

- `rulingAction` state becomes the engine's `'RELEASE' | 'REFUND'` instead of `'RELEASE_TO_BUYER' | 'REFUND_TO_MERCHANT'`.
- The party named in each button and in the modal summary comes from the dispute: on `side === 'BUY'` a `RELEASE` pays `buyerName ?? customerId` and a `REFUND` returns to `merchantName ?? merchantUserId`; on `side === 'SELL'` the two swap.
- A `useMutation` calls `resolveDispute(dispute.id, { outcome, reason: rulingNote.trim() }, keyRef.current)`. `keyRef` is regenerated when a ruling modal opens, not per submit.
- On success: `invalidateQueries` for `['admin','disputes']` and `['admin','overview']`, close the modal, toast the outcome.
- On error: keep the modal open, render `ApiError.message` inside it, toast nothing.
- The ruling buttons and the modal render only when `user.roles.includes('SUPER_ADMIN')`. SUPPORT sees the queue with a line reading that resolution is SUPER_ADMIN only.
- The `<DemoBadge />` beside the ruling buttons and the "resolution is not wired on this build" line go. Every other `DemoBadge` on the screen (paid-via, chat transcript) stays — nothing behind those is real.

- [x] **Step 1: Write the failing tests**

```ts
it('names the merchant as the recipient when a SELL dispute is released', ...)   // Review Focus #1
it('names the customer as the recipient when a BUY dispute is released', ...)    // Review Focus #1
it('POSTs RELEASE with the typed note as the reason', ...)
it('sends the same Idempotency-Key when a failed ruling is submitted again', ...)// Review Focus #2
it('hides the ruling controls from a SUPPORT account', ...)                      // Review Focus #3
it('keeps the modal open and shows the message when the engine refuses', ...)    // Review Focus #4
it('refetches the queue after a resolution', ...)                                // Review Focus #5
```

- [x] **Step 2: Run them and watch them fail** — `npm test --workspace web -- AdminDisputesPage`.
- [x] **Step 3: Implement the changes above.** The existing markup, classes and layout stay; only the handler, the derived party names, the role condition and the error line are new.
- [x] **Step 4: Run them and watch them pass**, and the rest of the web suite with them.
- [x] **Step 5: Commit** — `feat(web): admin dispute resolution on the v1 engine`

---

### Task 3: Prune, record, gate

**Files:**
- Modify: `web/src/features/admin/admin-adapter.ts`, `web/src/features/admin/admin-adapter.test.ts`, `docs/DEMO.md`, this plan's close-out.

`fetchSettings` and `fetchDispute` are exported, tested and called from nothing. The settings screen stays mock by the client's answer in grilling round 11, and the ruling modal rules on the row the queue already returned, so neither export has a caller. Dead surface behind a live admin route is the thing INT-6 asked this slice to clear.

- [x] **Step 1: Delete `fetchSettings`, `AdminSetting`, `fetchDispute` and their tests.** Confirm with `grep -rn "fetchSettings\|fetchDispute" web/src` returning nothing.
- [x] **Step 2: Record in `docs/DEMO.md` §8** that dispute resolution is live for SUPER_ADMIN, which outcomes the screen offers, and that settings and user mutations remain mock.
- [x] **Step 3: Run the gate** — `npm run lint && npm run typecheck && npm test && npm test --workspace web && npm run build --workspace web`. Web `typecheck` keeps the 22 inherited-mock errors INT-6 recorded as the baseline; no new one.
- [x] **Step 4: Commit** — `chore(web): prune the admin adapter calls nothing wires`

---

## Out of scope

`SPLIT` and `REFUND_WITH_PENALTY` (no control on the frozen screen), the settings writes, the user status and credential actions (no engine route behind "suspend"; `admin/capabilities/grant|deny` is a different action and is not relabelled as one), balance correction, and every out-of-PRD admin screen. All stay `DemoBadge`-flagged.

## Done when

A SUPER_ADMIN resolves an open dispute from the screen; the engine posts one journal; the queue shows it resolved and the dashboard's open count drops; a second submit under the same key does not pay twice; SUPPORT sees no ruling control; a refusal is shown in the modal; no adapter export is left without a caller; the gate is green.

---

## Close-out (2026-12-06)

Built test-first, each task committed on green. Round
`int7-dispute-resolution-2026-12-06` answered all four deviations on the
recommendation while Task 3 was running, confirming what was built.

| Task | Commit |
|---|---|
| 1 The resolve mutation | `9f85398` |
| 2 The ruling modal on the engine | `218dd8f` |
| 3 Prune + `docs/DEMO.md` §8 | `9420554` |
| Round 13 recorded | `ff6cd6c` |

**Found while building.** `AdminDisputesPage.test.tsx` had
`beforeEach(() => mockApi.mockReset())`. `mockReset()` returns the mock, and
vitest runs a value returned from `beforeEach` as a cleanup hook — so the
mocked `api()` was called with no arguments after every test in the file. It
was invisible while the mock resolved, and failed the two refusal tests the
moment it rejected. Fixed in the same commit as Task 2.

**Gate.** api `lint` and `typecheck` exit 0; api **668 tests / 64 suites pass**
against a live PostgreSQL; web **223 tests / 30 files pass**;
`npm run bundle --workspace web` builds. Web `tsc -b` still reports the **22
inherited-mock errors** INT-6 recorded as the baseline (`AdminMerchantsPage`,
`MarketsTableSection`, `DashboardHeader`, `MarketSectorGrid`,
`FullServicesMenu`, `SearchTokenModal`, `MobileSimulatorLayout`) — none in any
file this slice touched, and no new one.

**Carried on.** A `SPLIT` / `REFUND_WITH_PENALTY` screen is the client's to
confirm (Q2), and the arbitration card headings wait for a copy pass across
the admin screens (Q4).
