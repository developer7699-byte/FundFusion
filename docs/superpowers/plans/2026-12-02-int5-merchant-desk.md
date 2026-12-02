# INT-5 — Merchant desk on the v1 engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire the merchant desk screens to the real v1 P2P engine — feed → accept → confirm-receipt / dispute — so a customer BUY completes end to end in the UI, with no curl on the merchant side.

**Architecture:** Mirror the INT-4 customer pattern exactly: a thin adapter of `api()` calls (`merchant-orders-adapter.ts`), a pure action matrix (`merchant-actions.ts`), then point the frozen merchant screens at TanStack Query v5 reads/mutations. No new backend — every endpoint already exists (`GET merchant/feed`, `POST orders/:id/accept`, `POST orders/:id/utr`, `POST orders/:id/confirm`, `POST orders/:id/dispute`, `GET/POST merchant/desk`). The merchant is the **receiver on BUY** (confirms receipt, releases escrow) and the **payer on SELL** (submits UTR); SELL stays parked, so the live merchant action is accept + confirm-receipt + dispute on BUY.

**Tech Stack:** React + TypeScript, TanStack Query v5 (object form), Vitest + Testing Library, the shared `api()` client and `dp2`/`grp2` string money formatters, `@/lib/idempotency` key helper (as `requestWithdrawal` / `confirmOrder` use it).

**Spec:** `docs/superpowers/specs/2026-11-28-engine-into-main-ui-design.md` (INT-5 = "merchant desk, pause/queues deferred-flagged"); gap-map row `docs/plans/2026-11-21-m46-ui-integration.md` Task 7; INT-4 plan `docs/superpowers/plans/2026-12-01-int4-p2p-orders.md` (the pattern this mirrors).

## Global Constraints

- **The ledger is the only truth; no code writes a balance** (PRD §5.1). The UI only reads server values and posts engine actions.
- **Money crosses the boundary as strings; a JS `number` never holds money** (PRD §5.3). Every figure on a live path renders via `dp2`/`grp2` on a server string. No `toFixed`, `toLocaleString`, `parseFloat`, `* rate`, `* 0.015`, `type="number"` on a live money path.
- **Money mutations require an `Idempotency-Key`** (PRD §5.2). On this surface: `POST orders/:id/accept` and `POST orders/:id/confirm` carry the key; `utr` and `dispute` do not (they match INT-4's customer adapter). A retry of the same accept/confirm reuses the same key.
- **UI visual freeze (CLAUDE.md 2026-11-28):** no new controls, copy or fields without client sign-off. Wire existing controls; a gap or wrong-for-v1 element is **raised as a deviation Q**, not invented or silently changed. Out-of-PRD surfaces stay client-side demo mock — no backend.
- **No new backend routes/tables/migrations.** A missing transition is raised, not built (as INT-4 did with cancel).
- **Commit messages:** conventional-commit shaped, one line, **no `Co-Authored-By:` or any attribution trailer** (repo CLAUDE.md — overrides the session attribution reminder).
- **TanStack Query v5 object form**; detail/feed polling via `refetchInterval: (query) => isTerminal(...) ? false : 4000`.
- **Engine status vocabulary** (not the mock's): `AWAITING_MERCHANT`, `ACCEPTED`, `PAYMENT_SUBMITTED`, `COMPLETED`, `REFUNDED`, `EXPIRED`, `DISPUTED`. Mock words (`AWAITING_PAYMENT`, `UTR_SUBMITTED`, `CANCELLED`) are not engine states.

## Review Focus

Inputs/failure modes the spec implies but no happy-path test exercises — each pinned to the task that owns it:

1. **Lost first-accept race** — two merchants accept the same order; the loser gets `409 ORDER_ALREADY_ASSIGNED`. Must refetch the feed and surface "already taken", not a generic crash. → Task 2 test.
2. **Ineligible bond** — accept returns `403` (available USDT below obligation + buffer, PRD §6.5). Must show the server's refusal honestly, not a success toast. → Task 2 test.
3. **Accept moves money** — accept posts a bond on the merchant's ledger, so `invalidateQueries(['wallet'])` must fire on accept success, not only on terminal states. → Task 2 test.
4. **Self-dealing refusal** — a merchant's own order is filtered from the feed by the engine; if one is reached anyway, accept's refusal renders in the server's words. → Task 2 test.
5. **Order leaves the feed mid-modal** — the search window expires (or another desk takes it) while the Accept modal is open; confirm then fails cleanly and the feed drops the row on refetch. → Task 2 test.

---

## Task 1: Merchant adapter + action matrix

**Files:**
- Create: `web/src/features/merchant/merchant-orders-adapter.ts`
- Create: `web/src/features/merchant/merchant-actions.ts`
- Test: `web/src/features/merchant/merchant-orders-adapter.test.ts`, `web/src/features/merchant/merchant-actions.test.ts`

**Interfaces:**
- Consumes: `api` from `@/lib/api`; `OrderDetail`, `PayeeInstruction`, `submitUtr`, `confirmReceipt`, `openDispute`, `fetchOrders`, `fetchOrder` from `../customer/orders-adapter` (shared read/mutation surface — the merchant reuses these, role-gated); `isTerminal` from `../customer/order-actions`; the idempotency-key helper from `@/lib/idempotency`.
- Produces:
  - `type FeedOrder = { orderId: string; side: 'BUY'|'SELL'; usdtAmount: string; inrAmount: string; customerRate: string; platformFeeUsdt: string; broadcastAt: string; expiresAt: string; obligationUsdt: string }` (mirrors engine `FeedOrder`, dates as ISO strings).
  - `type MerchantDesk = { id: string; deskName: string; status: string; buyEnabled: boolean; sellEnabled: boolean }` (mirrors engine `MerchantDesk`).
  - `fetchMerchantFeed(): Promise<FeedOrder[]>` → `GET /p2p/merchant/feed`.
  - `acceptOrder(id: string, idempotencyKey: string, paymentMethodId?: string): Promise<OrderDetail>` → `POST /p2p/orders/:id/accept`, `Idempotency-Key` header, body `{ paymentMethodId }` only when given.
  - `fetchDesk(): Promise<MerchantDesk | null>` → `GET /p2p/merchant/desk`.
  - `openDesk(deskName: string): Promise<MerchantDesk>` → `POST /p2p/merchant/desk`, body `{ deskName }`.
  - `type MerchantAction = 'ACCEPT' | 'CONFIRM_RECEIPT' | 'SUBMIT_UTR' | 'WAIT' | 'TERMINAL'` and `merchantAction(order: OrderDetail): MerchantAction`.
  - `canDisputeAsMerchant(order: OrderDetail): boolean`.

- [x] **Step 1: Write the failing tests**

`merchant-orders-adapter.test.ts` (mock `api`, assert URL + method + headers + body):
```tsx
it('fetchMerchantFeed GETs /p2p/merchant/feed', ...)
it('acceptOrder POSTs /p2p/orders/:id/accept with the Idempotency-Key header', ...)
it('acceptOrder omits paymentMethodId from the body when not given', ...)
it('acceptOrder includes paymentMethodId when given', ...)
it('fetchDesk GETs /p2p/merchant/desk', ...)
it('openDesk POSTs /p2p/merchant/desk with { deskName }', ...)
```
`merchant-actions.test.ts` (table test over status × side × role, derived from `settlement.service` payer/receiver + `order.state.ts`):
```tsx
// role guard: minePaged returns both roles; a CUSTOMER-role order never yields a merchant action
it('returns WAIT when role is not MERCHANT', ...)
it('BUY + ACCEPTED -> WAIT (merchant waits for the customer UTR)', ...)
it('BUY + PAYMENT_SUBMITTED -> CONFIRM_RECEIPT (merchant is the receiver)', ...)
it('SELL + ACCEPTED -> SUBMIT_UTR (merchant is the payer) [parked side, matrix still correct]', ...)
it('COMPLETED/REFUNDED/EXPIRED -> TERMINAL', ...)
it('canDisputeAsMerchant true only in ACCEPTED/PAYMENT_SUBMITTED/DISPUTED', ...)
```
Note on `ACCEPT`: it is an action over a `FeedOrder` (pre-assignment), not an `OrderDetail`; `merchantAction` covers post-accept states only. The feed page offers ACCEPT directly from a feed row — do not try to derive ACCEPT from `merchantAction`.

- [x] **Step 2: Run, verify fail.** `cd web && npx vitest run src/features/merchant/merchant-orders-adapter.test.ts src/features/merchant/merchant-actions.test.ts`
- [x] **Step 3: Implement** both modules. Each fetcher/mutation is a thin `api()` call matching `orders-adapter.ts` style. `merchantAction` is a pure function; reuse `isTerminal` and `TERMINAL_STATUSES` from `order-actions.ts` (do not redefine them).
- [x] **Step 4: Run, verify pass.**
- [x] **Step 5: Commit** — `feat(web): merchant orders adapter and action matrix`.

---

## Task 2: Available feed + accept (MerchantAvailablePage + AcceptOrderModal)

**Files:**
- Modify: `web/src/features/merchant/MerchantAvailablePage.tsx`
- Modify: `web/src/features/merchant/components/MerchantModals.tsx` (`AcceptOrderModal` only)
- Test: `web/src/features/merchant/merchant-feed.test.tsx`

**Interfaces:**
- Consumes: `fetchMerchantFeed`, `acceptOrder`, `FeedOrder` (Task 1); `dp2`/`grp2`; idempotency-key helper.
- Produces: a live feed screen; `AcceptOrderModal` driven by a `FeedOrder` + an `onAccept` mutation (no store).

- [x] **Step 1: Write the failing tests** (`merchant-feed.test.tsx`, MSW or mocked adapter):
```tsx
it('lists the live feed, each row showing the real obligationUsdt via dp2', ...)
it('accept success invalidates ["wallet"] and ["merchant-feed"] and closes the modal', ...)  // Review Focus #3
it('a 409 ORDER_ALREADY_ASSIGNED shows "already taken" and refetches the feed', ...)          // #1
it('a 403 ineligible renders the server refusal, not a success toast', ...)                   // #2
it('a self-dealing refusal renders in the server\'s words', ...)                              // #4
it('an order gone from the feed on refetch disappears from the list', ...)                    // #5
```
- [x] **Step 2: Run, verify fail.** `cd web && npx vitest run src/features/merchant/merchant-feed.test.tsx`
- [x] **Step 3: Implement**
  - Feed list: `useQuery({ queryKey: ['merchant-feed'], queryFn: fetchMerchantFeed, refetchInterval: 4000 })`. Render each row from `FeedOrder` fields with `dp2`/`grp2` — no JS-number math. Replace the store's `availableOrders`/`availableUsdt`.
  - Accept: a mutation calling `acceptOrder(order.orderId, key)` with a fresh idempotency key per attempt (reuse the key on a retry of the same order); on success `invalidateQueries(['wallet'])`, `(['merchant-feed'])`, `(['overview'])`; on error surface the server's `error.code`/message honestly (409 → "already taken" + refetch; 403 → refusal text).
  - `AcceptOrderModal`: accept props `{ order: FeedOrder | null; onConfirm; isOpen; onClose; pending; error }`. Render `obligationUsdt` as the escrow/affordability figure (server value, `dp2`). **Do not add a payee picker** — accept omits `paymentMethodId`, so the engine binds the merchant's default (the feed already excludes a merchant with no payee). Raise the picker as a deviation (Q3).
  - **Parked / raised, not changed:** the `* 0.015` commission line, `buyerRating`/`buyerName`, the "15 minutes" copy → leave as flagged mock or drop from the live row per the freeze; record in Task 5's Q round. Remove the `alert()` paths and the `canAfford` JS-number guard from the live accept flow (the server decides eligibility).
- [x] **Step 4: Run, verify pass.**
- [x] **Step 5: Commit** — `feat(web): merchant live feed and accept on the v1 api`.

---

## Task 3: Orders list + detail — confirm-receipt, dispute, role filter (MerchantOrdersPage + MerchantOrderDetailPage)

**Files:**
- Modify: `web/src/features/merchant/MerchantOrdersPage.tsx`
- Modify: `web/src/features/merchant/MerchantOrderDetailPage.tsx`
- Modify: `web/src/features/merchant/components/MerchantModals.tsx` (`ReleaseEscrowModal`, `DisputeOrderModal`)
- Test: `web/src/features/merchant/merchant-orders.test.tsx`

**Interfaces:**
- Consumes: `fetchOrders`, `fetchOrder`, `confirmReceipt`, `openDispute` (from `../customer/orders-adapter`, shared); `merchantAction`, `canDisputeAsMerchant`, `isTerminal` (Tasks 1); idempotency-key helper; `dp2`/`grp2`.
- Produces: merchant order list + detail driven by v1, role-filtered.

- [x] **Step 1: Write the failing tests** (`merchant-orders.test.tsx`):
```tsx
it('lists only orders where role === MERCHANT (minePaged returns both)', ...)
it('active vs completed tabs split on isTerminal', ...)
it('BUY + PAYMENT_SUBMITTED shows the confirm-receipt control; others show a read-only wait', ...)
it('confirm-receipt sends the Idempotency-Key and on COMPLETED invalidates ["wallet"]/["overview"]', ...)
it('a failed confirm/dispute renders with the "Failed:" prefix, not as green success', ...)
it('detail polls every 4s and stops on a terminal status', ...)
it('dispute posts the reason (no idempotency key) and moves to DISPUTED', ...)
```
- [x] **Step 2: Run, verify fail.** `cd web && npx vitest run src/features/merchant/merchant-orders.test.tsx`
- [x] **Step 3: Implement**
  - List: `useQuery({ queryKey: ['merchant-orders'], queryFn: fetchOrders })`, then `.filter(o => o.role === 'MERCHANT')`. Tabs (`active`/`done`) split on `isTerminal(status)`. Render money via `dp2`/`grp2`. Drop the mock `myOrders`, the gift-card "Voucher Code / Security PIN" inputs (out-of-PRD — stay mock only if a parked demo route still needs them; otherwise remove from the live list).
  - Detail: `useQuery({ queryKey: ['order', id], queryFn: () => fetchOrder(id), refetchInterval: (q) => isTerminal(q.state.data?.status) ? false : 4000 })`. Render the single action from `merchantAction(order)`:
    - `CONFIRM_RECEIPT` → the existing "Verify Bank Receipt & Release USDT" button → `ReleaseEscrowModal` → `confirmReceipt(id, key)`. On COMPLETED: `invalidateQueries(['wallet'])`, `(['overview'])`, `(['merchant-orders'])`.
    - `WAIT`/`TERMINAL` → read-only.
  - `ReleaseEscrowModal`: keep its honest "Confirm Bank Receipt" title + attestation checkbox (it is **not** a Simulate label — no Q6 gate here); drive its button from the confirm mutation; render `utr`, `inrAmount`, `payeeInstruction` from server values via `dp2`/`grp2`.
  - `DisputeOrderModal`: wire to `openDispute(id, reason)` (gated by `canDisputeAsMerchant`). Map the engine refusal to a `Failed:`-prefixed message (there is no error slot — same mitigation as INT-4).
  - **Remove the wrong-for-BUY live control:** the `isAwaiting` manual-UTR "Save" box calls `submitUtr` as the merchant — on BUY the customer submits the UTR, not the merchant, so this is removed from the live path and raised (Q4). SELL (merchant as payer, `SUBMIT_UTR`) is parked.
  - **Parked / raised:** the encrypted-chat panel (no backend — M6), `buyerRating`/`buyerTrades`, the `* 0.015` commission line, "Multi-Sig"/"24/7 arbitrator"/"15-minute" copy → flagged mock, recorded in Task 5's Q round. Error slot absence → `Failed:` prefix.
- [x] **Step 4: Run, verify pass.**
- [x] **Step 5: Commit** — `feat(web): merchant orders list and detail on the v1 api`.

---

## Task 4: Desk profile / open + merchant payment methods

**Files:**
- Modify: `web/src/features/merchant/MerchantProfilePage.tsx` (desk read/open)
- Modify: `web/src/features/merchant/MerchantPaymentMethodsPage.tsx` (wire list/add/delete to v1)
- Modify: `web/src/features/merchant/MerchantWalletPage.tsx` (balance read only)
- Test: `web/src/features/merchant/merchant-desk.test.tsx`

**Interfaces:**
- Consumes: `fetchDesk`, `openDesk`, `MerchantDesk` (Task 1); the INT-4 `payment-methods-adapter` (`fetchPaymentMethods`, `addPaymentMethod`, `deletePaymentMethod`); the INT-2/3 wallet overview adapter (balance read).
- Produces: a merchant whose desk, payees and balance are real — removing the curl payee step from the smoke.

- [x] **Step 1: Write the failing tests** (`merchant-desk.test.tsx`):
```tsx
it('shows the desk from GET merchant/desk', ...)
it('opens a desk for a user who has none via POST merchant/desk', ...)
it('lists merchant payment methods from v1 and adds one with holderName', ...)  // the merchant form HAS holderName
it('deletes a payment method and invalidates the list', ...)
it('shows the real wallet balance (string, dp2) — no JS-number', ...)
```
- [x] **Step 2: Run, verify fail.** `cd web && npx vitest run src/features/merchant/merchant-desk.test.tsx`
- [x] **Step 3: Implement**
  - Desk: `useQuery(['merchant-desk'], fetchDesk)`; if null, the existing open-desk control runs `openDesk(deskName)` then invalidates. (The merchant form already carries `deskName`.)
  - Payment methods: reuse the INT-4 adapter. The merchant add form already has label/holderName/account/IFSC/UPI — all v1 add-DTO fields — so **ADD is wireable here** (unlike the customer form). Wire list + add + delete; server-side UPI verify already exists (commit `708ea60`). Keep the frozen form markup.
  - Wallet: render the balance from the real overview/wallet read via `dp2`. **Park (flagged), do not wire:** `DepositLiquidityModal` and `WithdrawPayoutModal` — merchant on-chain funding is the INT-3a/3b machinery for a new role and is deferred-flagged per the spec's "pause/queues deferred" boundary (Q5). Leave their "Simulated" labels and remove no markup; they stay demo mock.
- [x] **Step 4: Run, verify pass.**
- [x] **Step 5: Commit** — `feat(web): merchant desk profile, payees and balance on v1`.

---

## Task 5: INT-5 gate + questions round + scoped live smoke

**Files:**
- Modify: `web/src/lib/merchant-store.ts` (leave parked fields/types clearly marked; remove only the live paths the pages no longer import)
- Modify: `questions/data.js` (append the INT-5 round)
- Test: the whole web suite + typecheck

- [x] **Step 1 — Suite + types:** `npm run test --workspace web` green; `npm run typecheck:web` shows no errors in `merchant-orders-adapter.ts`, `merchant-actions.ts`, `MerchantAvailablePage.tsx`, `MerchantOrdersPage.tsx`, `MerchantOrderDetailPage.tsx`, `MerchantProfilePage.tsx`, `MerchantPaymentMethodsPage.tsx`, `MerchantWalletPage.tsx`, `MerchantModals.tsx`.
- [x] **Step 2 — No-JS-money gate (live paths):** `grep -nE "parseFloat|Number\(|\* *rate|\* *0\.015|toFixed|toLocaleString|type=\"number\"" web/src/features/merchant/MerchantAvailablePage.tsx web/src/features/merchant/MerchantOrdersPage.tsx web/src/features/merchant/MerchantOrderDetailPage.tsx` — any hit must sit in a parked/flagged branch (chat, commission line, liquidity modals), never on the feed/accept/confirm live path. Note each remaining hit's owner; do not edit parked mocks.
- [x] **Step 3 — No store on live paths / no fabricated fallback:** `grep -nE "useMerchantStore|availableOrders|releaseEscrow\(|acceptOrder\(.*store|\.catch\(\(\) => \[\]\)|alert\(" web/src/features/merchant/MerchantAvailablePage.tsx web/src/features/merchant/MerchantOrdersPage.tsx web/src/features/merchant/MerchantOrderDetailPage.tsx` shows none. `grep -n "Idempotency-Key" web/src/features/merchant/merchant-orders-adapter.ts` shows it on `accept` only (confirm-receipt reuses the shared `confirmReceipt`, which already carries it).
- [x] **Step 4 — merchant-store surgery:** remove the live-path functions/state the pages no longer use (`availableOrders`, `acceptOrder`, `releaseEscrow`, `submitUtr`, merchant `myOrders`). **Keep** `CustomerOrder` and any type/state still imported by `MobileSimulatorLayout.tsx`, `MerchantDashboardPage`, `MerchantEarningsPage`, `MerchantNoticesPage` and the liquidity modals — mark each kept block `// PARKED: no v1 surface (M5/M6)`. Re-run the suite.
- [x] **Step 5 — Questions round:** append an `int5` round to `questions/data.js` with (mirroring INT-4's `r:0` freeze-deviation style, each `o:[keep-parked-flag-and-raise, approve-visible-change-now, drop]`):
  - `Q1` Invented merchant fields (`buyerRating`, `buyerTrades`, desk commission `* 0.015`) — no server value; parked/flagged, raised.
  - `Q2` Stale merchant copy ("Multi-Sig", "24/7 arbitrator", "15-minute window", encrypted chat) contradicts one-price auto-match; chat has no backend (M6).
  - `Q3` Accept has no payee picker — relies on the default; raise building a picker as a signed-off change.
  - `Q4` The merchant manual-UTR box on order detail is wrong for BUY (customer submits the UTR); removed from the live path, SELL parked.
  - `Q5` Merchant liquidity deposit/withdraw parked (on-chain funding deferred-flagged); confirm balance read is live.
  - `Q6` Branch merge-back to `main`: the spec merges each milestone to `main`; INT-4 is not merged. Raise the order (merge INT-4, then INT-5) — process, not a code change.
- [x] **Step 6 — Scoped live smoke** (full stack: Postgres + `dev:api`, chain configured). `npm run demo:seed --workspace api` prints a customer and merchant (authenticator enrolled on both, desk open, both funded). **Now the merchant side is UI-driven — no curl needed:**
  1. Merchant (UI): sign in → pass the authenticator gate → add a payment method (Task 4, the form has holderName) so the BUY feed includes the order.
  2. Customer (UI): sign in → BUY quote (one platform price, both snapshot sides, real rate badge) → confirm. Assert available balance unchanged (BUY confirm makes no customer ledger movement, PRD §6.4). Order → `AWAITING_MERCHANT`.
  3. Merchant (UI): the order appears in the live feed with its real `obligationUsdt`; Accept → modal → confirm. Order → `ACCEPTED`; assert `['wallet']` refetched (bond posted). The loser's 409 path was proven in Task 2.
  4. Customer (UI): submit UTR (customer is the payer on BUY). Order → `PAYMENT_SUBMITTED`.
  5. Merchant (UI): detail now offers "Verify Bank Receipt & Release USDT" → `ReleaseEscrowModal` attestation → release. Order → `COMPLETED`; settlement journal posts, customer USDT credited, both dashboards refresh.
  6. Throughout: detail never offers the other side's action or a fabricated cancel; a forced refusal renders with the `Failed:` prefix, not green success. Record the result.

  **SELL and merchant liquidity funding wait for later** — SELL needs its screen approved (INT-4 Q4) and the merchant is the payer there; liquidity funding is deferred-flagged (Q5). Admin dispute resolution / settlement approve-reject is INT-6.

- [x] **Step 7: Commit** — `feat(web): INT-5 gate, questions round and merchant-store surgery`.

---

## Self-review notes

- **Spec coverage:** m46 Task 7 feed/accept/refusal/desk-open tests → Tasks 1–4; INT-5 "merchant desk" boundary → all tasks; "leave what v1 cannot serve, clearly marked" → Task 5 Step 4. "pause/queues deferred-flagged" → liquidity modals parked (Q5), chat parked (Q2).
- **No new backend:** every endpoint exists (`p2p.controller.ts`). SELL's merchant payer action and the payee picker are raised, not built.
- **Matrix is engine-derived:** `settlement.service` fixes merchant = receiver on BUY (confirm-receipt), payer on SELL (submit-utr); `merchantAction` pins each in a table test and role-guards against `minePaged`'s mixed-role rows.
- **No fabricated numbers:** `obligationUsdt`, `inrAmount`, `usdtAmount`, `customerRate`, `platformFeeUsdt` are server strings via `dp2`/`grp2`; the `* 0.015` commission, `/91.5`, `toFixed`, `toLocaleString`, `type="number"`, the mock order store and `alert()` paths go from live paths (parked ones flagged).
- **Cache coherence (Review Focus #3):** `['wallet']` invalidates on accept (bond) and on COMPLETED (settlement), plus `['merchant-feed']` on accept and `['overview']` on terminal transitions.
- **Scope discipline:** merchant liquidity funding + chat + earnings/commission = parked; admin dispute resolve/settlement = INT-6; SELL merchant payer path waits on the SELL screen sign-off. The smoke finishes a full BUY entirely in the UI — the INT-5 deliverable.
