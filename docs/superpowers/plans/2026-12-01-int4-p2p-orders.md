# INT-4 — P2P buy/sell (one-price) + order detail / dispute Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer buys or sells USDT against INR at **one platform price**, confirms an order that locks funds, watches it reach a merchant, and takes the one completion action its state and side allow (submit UTR on a BUY, confirm receipt on a SELL) or opens a dispute — all on the application's own screens, against the live v1 P2P engine.

**Architecture:** The engine is two-step: `POST /p2p/quotes` snapshots a price; `POST /p2p/orders {quoteId}` (with an `Idempotency-Key`) confirms it and advances to `AWAITING_MERCHANT`, locking the customer's funds. The customer never browses or prices merchants — one price, first eligible merchant auto-wins (PRD §6.1, int-r1 Q2). Order detail polls `GET /p2p/orders/:id` while non-terminal and renders **exactly** the one action the order-state × side matrix permits for `role === 'CUSTOMER'`. A new `orders-adapter.ts` wraps the endpoints; the existing `QuoteFlow` (BUY/SELL/**CONVERT**) is split so CONVERT stays a parked mock and BUY/SELL go live. The prototype order mock (`useCustomerOrders`, `.catch(() => [])` fallbacks, the `/orders/:id/cancel` call, the `alert()`) is removed. SELL requires a bound INR payee, so payment-methods is wired to v1 in the same milestone — without it SELL is dead for a fresh user.

**Tech Stack:** Vite + React, main's `api()` client (`web/src/lib/api.ts`, prefixes `/api/v1`), react-query (queries + mutations, shared `['wallet']`/`['overview']`/`['orders']` keys), vitest. The INT-3b `newIdempotencyKey()` + ref lifecycle (`web/src/lib/idempotency.ts`) is reused. No decimal library in `web` — money stays a string; the server does all arithmetic; the UI displays via `dp2`.

**Spec:** `docs/superpowers/specs/2026-11-28-engine-into-main-ui-design.md` (gap-map row `GET/POST /orders … /dispute`; migration order INT-4). The order-state × side → customer-action matrix is `docs/superpowers/specs/2026-11-22-ui-rebuild-on-v1-design.md` §"Order-state × side → customer action". Backend contract: PRD §6 (§6.3/§6.4 flows, §6.6 state machine, §6.8 settlement, §6.9 timeouts), and the live engine `api/src/p2p/p2p.controller.ts`, `order.state.ts`, `settlement.service.ts`, `api/src/disputes/dispute.controller.ts`, `api/src/payment/payment.controller.ts`.

## Global Constraints

- **Commits:** one-line conventional messages; **never** a `Co-Authored-By`/attribution trailer (repo CLAUDE.md overrides the harness attribution reminder).
- **Money (PRD §5.1):** amounts and rates are strings end to end; display via `dp2` at 2 dp; **no** `parseFloat`/`Number(...)`/`* rate`/`.toFixed` arithmetic on money anywhere in the customer P2P path. Amount inputs are `type="text" inputMode="decimal"`, never `type="number"`.
- **One price (int-r1 Q2, memory):** the customer sees one platform price from the quote row; **no** dealer offer-book, no per-merchant rate, no `P2PRatesSection`. First eligible merchant auto-wins server-side.
- **Idempotency (PRD §5 rule 2):** `POST /p2p/orders` and `POST /p2p/orders/:id/confirm` **require** an `Idempotency-Key` header. `POST /p2p/quotes`, `POST /p2p/orders/:id/utr` and `POST /p2p/orders/:id/dispute` carry **no** such decorator — do not send the header there.
- **No new backend.** Every endpoint INT-4 uses already exists. A missing endpoint is raised as a question, never invented. Specifically: **there is no order-cancel transition** in `order.state.ts`, so the UI cancel action is removed, not re-pointed.
- **Only the state's one action (anti-goal).** Order detail offers exactly the action the state × side matrix allows for `role === 'CUSTOMER'`; every other state is a read-only waiting view. It never offers a merchant action (`/accept`) or a forbidden one.
- **Scope:** customer buy/sell/order-detail/dispute + payment-methods wiring only. Merchant desk/feed/accept is INT-5. Admin disputes/settlement is INT-6. CONVERT and internal Send stay parked mocks.

## Review Focus

- **A customer screen offering an action the state or side forbids** — a BUY showing "confirm receipt", a SELL showing "submit UTR", any screen showing "cancel" — producing a 403/409 the customer cannot interpret. The matrix renders one action per (state, side); every other state is read-only. → Task 4.
- **A stale balance after a fund-moving transition.** Confirming a SELL locks USDT; an `EXPIRED` order releases it; a `COMPLETED` buy credits it. If the cache is not invalidated on confirm **and** on every terminal/releasing transition the poll observes, the customer sees an old available balance and retries. → Tasks 3 and 4.
- **Money rendered through a JavaScript number** — the prototype's `parseFloat(amount) * 99.11`, `* 91.5`, `.toLocaleString` arithmetic, and `type="number"` in `QuoteFlow`/order screens — silently mis-stating the INR or truncating USDT. Every figure comes from the quote/order row via `dp2`. → Task 3 (and the Task 5 grep gate).
- **A SELL by a customer with no payment method** hitting the engine's raw 422 instead of being sent to add a payout method first. SELL binds the customer's payee before locking (`order.service` → `payees.bind`, 422 when absent). → Tasks 2 and 3.
- **A reused idempotency key after the customer edits the amount or side**, returning the engine's 409 "Idempotency key was already used for a different quote" (`order.service.claim`). The key is bound to the current `quoteId` and regenerated whenever a new quote is created. → Tasks 1 and 3.

---

## Task 1: orders-adapter.ts + types

**Files:**
- Create: `web/src/features/customer/orders-adapter.ts`.
- Test: `web/src/features/customer/orders-adapter.test.ts` (new; `vi.mock('@/lib/api')`).

**Interfaces:**
- Consumes: `api<T>(path, init)` (`web/src/lib/api.ts`); `newIdempotencyKey()` (`web/src/lib/idempotency.ts`, INT-3b).
- Produces:
  - `type Side = 'BUY' | 'SELL'`.
  - `type QuoteSnapshot = { id: string; side: Side; usdtAmount: string; inrAmount: string; customerRate: string; platformFeeUsdt: string; expiresAt: string }`.
  - `type OrderDetail = { orderId: string; status: string; side: Side; usdtAmount: string; inrAmount: string; customerRate: string; platformFeeUsdt: string; role: 'CUSTOMER' | 'MERCHANT'; merchantUserId: string | null; utr: string | null; payeeInstruction: PayeeInstruction | null; broadcastAt: string | null; updatedAt: string }` (dates arrive as ISO strings over the wire). This mirrors the engine's `OrderDetail` (`api/src/p2p/order-feed.service.ts`) with dates as strings; and `QuoteSnapshot` mirrors `typeof schema.p2pQuote.$inferSelect` (columns `id`, `side`, `usdtAmount`, `inrAmount`, `customerRate`, `referenceRate`, `markupBps`, `platformFeeUsdt`, `expiresAt`) with dates as strings — prefer the engine shape and reconcile on implement.
  - `type PayeeInstruction = { payeeUserId: string; type: 'BANK' | 'UPI'; holderName: string; accountNumber: string | null; ifsc: string | null; upiVpa: string | null }` — the actual engine `OrderDetail.payeeInstruction` shape (verified against `api/src/p2p/order-feed.service.ts` in Task 1). Note: this frozen **instruction** uses `type`/`holderName`/`payeeUserId` — distinct from a saved payment **method** (Task 2), whose add-DTO uses `kind`/`label`/`accountName`. Tasks 3/4 render `holderName`, `accountNumber`, `ifsc`, `upiVpa` by `type`.
  - `createQuote(input: { side: Side; usdtAmount?: string; inrAmount?: string }): Promise<QuoteSnapshot>` → `POST /p2p/quotes` (no idempotency header).
  - `confirmOrder(input: { quoteId: string; paymentMethodId?: string }, idempotencyKey: string): Promise<OrderDetail>` → `POST /p2p/orders`, header `{ 'Idempotency-Key': idempotencyKey }`.
  - `fetchOrders(): Promise<OrderDetail[]>` → `GET /p2p/orders`.
  - `fetchOrder(id: string): Promise<OrderDetail>` → `GET /p2p/orders/:id`.
  - `submitUtr(id: string, utr: string): Promise<OrderDetail>` → `POST /p2p/orders/:id/utr` (no idempotency header).
  - `confirmReceipt(id: string, idempotencyKey: string): Promise<OrderDetail>` → `POST /p2p/orders/:id/confirm`, header `{ 'Idempotency-Key': idempotencyKey }`.
  - `openDispute(id: string, reason: string): Promise<unknown>` → `POST /p2p/orders/:id/dispute` body `{ reason }` (no idempotency header).

- [ ] **Step 1: Write the failing tests** (`orders-adapter.test.ts`)

```ts
it('createQuote posts side + amount and sends no Idempotency-Key', ...)   // assert api called with '/p2p/quotes', body has side, headers has no 'Idempotency-Key'
it('confirmOrder posts quoteId with the Idempotency-Key header', ...)     // headers['Idempotency-Key'] === passed key
it('confirmReceipt posts to :id/confirm with the Idempotency-Key header', ...)
it('submitUtr posts the utr and sends no Idempotency-Key', ...)
it('openDispute posts the reason and sends no Idempotency-Key', ...)
it('fetchOrder requests /p2p/orders/:id', ...)
```

- [ ] **Step 2: Run, verify fail**

Run: `cd web && npx vitest run src/features/customer/orders-adapter.test.ts`
Expected: FAIL — adapter not defined.

- [ ] **Step 3: Implement** the types and functions above. Each fetcher is a thin `api()` call; the two mutations that need idempotency pass the key as `headers: { 'Idempotency-Key': key }` in the `api()` init exactly as `requestWithdrawal` does. Bodies carry only the DTO fields the engine accepts (`createQuote`: `side` plus exactly one of `usdtAmount`/`inrAmount`; `confirmOrder`: `quoteId`, optional `paymentMethodId`).

- [ ] **Step 4: Run, verify pass**

Run: `cd web && npx vitest run src/features/customer/orders-adapter.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit** — `feat(web): p2p orders adapter`.

---

## Task 2: Payment-methods on v1 — read/delete only (UI visual freeze)

> **UI visual-freeze constraint (client ruling 2026-12-01):** swap mock data for v1 inside existing components, but add/remove/restyle **no visible element**. The approved add-payment form has only type / label / one combined "details" field; the v1 add-DTO requires `holderName` (+ structured `accountNumber`/`ifsc`). So **ADD cannot be wired to v1 without changing the form** — ADD stays on the mock (flagged), GET-list + DELETE wire to v1, and the holderName gap is raised as a question (Task 5). **SELL is therefore UI-blocked-flagged** — see Task 3. No `holderName`/IFSC inputs, no "Set default" button, no placeholder changes: the approved markup is restored verbatim.

**Files:**
- Create: `web/src/features/customer/payment-methods-adapter.ts` (adapter is not UI — full GET/POST/PATCH/DELETE functions may exist for later use; only GET + DELETE are wired into the page now).
- Modify: `web/src/features/customer/CustomerProfilePage.tsx` — point the payment-method **list** at `fetchPaymentMethods` (v1) and the existing trash/remove control at `deletePaymentMethod` (v1). Leave the Add-payment form's markup **and** its existing mock `addPaymentMethod` path untouched (flagged demo). Add no inputs, no Set-default control.
- Test: `web/src/features/customer/payment-methods.test.tsx` (new).

**Interfaces:**
- Consumes: `api()`.
- Produces:
  - `type PaymentMethod = { id: string; kind: 'BANK' | 'UPI'; label: string; accountName: string | null; accountNumber: string | null; ifsc: string | null; upiVpa: string | null; isDefault: boolean }` — from the engine's payment-method row (`api/src/payment`); reconcile exact field names on implement, prefer the engine shape.
  - `type AddPaymentMethodInput = { kind: 'BANK' | 'UPI'; label: string; accountName?: string; accountNumber?: string; ifsc?: string; upiVpa?: string }` — exactly the `AddPaymentMethodDto` fields (`api/src/payment/payment.dto.ts`): `kind`, `label`, and the BANK trio or `upiVpa`.
  - `fetchPaymentMethods(): Promise<PaymentMethod[]>` → `GET /wallet/payment-methods`.
  - `addPaymentMethod(input: AddPaymentMethodInput): Promise<PaymentMethod>` → `POST /wallet/payment-methods`.
  - `setDefaultPaymentMethod(id): Promise<unknown>` → `PATCH /wallet/payment-methods/:id/default`.
  - `deletePaymentMethod(id): Promise<unknown>` → `DELETE /wallet/payment-methods/:id`.

- [ ] **Step 1: Write the failing tests** (`payment-methods.test.tsx`)

```tsx
it('lists the customer\'s payment methods from v1, not a mock', ...)        // GET /wallet/payment-methods rendered
it('deletes a payment method via DELETE :id and refreshes the list', ...)   // invalidate ['payment-methods']
it('adds no new form inputs — holderName/IFSC/Set-default absent', ...)     // visual freeze: assert the frozen markup
// adapter unit coverage (payment-methods-adapter.test.ts) may still assert addPaymentMethod/setDefault post shapes
// for later use, but they are NOT wired into the page under the freeze.
```

- [ ] **Step 2: Run, verify fail.** Run: `cd web && npx vitest run src/features/customer/payment-methods.test.tsx`

- [ ] **Step 3: Implement** the adapter (`fetchPaymentMethods`, `deletePaymentMethod`, and `addPaymentMethod`/`setDefaultPaymentMethod` for later use). In `CustomerProfilePage.tsx` point the **list** at `useQuery({ queryKey: ['payment-methods'], queryFn: fetchPaymentMethods })` and the existing remove control at a `deletePaymentMethod` mutation that `invalidateQueries({ queryKey: ['payment-methods'] })`. **Do not touch the Add-payment form markup or its mock submit path, add no inputs, add no Set-default control, change no placeholder.** Leave the non-payment profile tabs as they are.

- [ ] **Step 4: Run, verify pass.**

- [ ] **Step 5: Commit** — `feat(web): wire payment methods to the v1 api`.

---

## Task 3: QuoteFlow — one-price buy/sell on v1, CONVERT split out

**Files:**
- Modify: `web/src/features/customer/wallet-flows.tsx` — `QuoteFlow({ side })` (currently handles `'BUY' | 'SELL' | 'CONVERT'`). Narrow its prop to `'BUY' | 'SELL'` and split the CONVERT branch into its own `ConvertFlow` left as a flagged mock; **do not** make CONVERT call v1. BUY/SELL go live. Remove the client money math (`parseFloat(amount) * 99.11`, `* 91.5`, `.toLocaleString(...)` on money, `type="number"` at ~line 1141).
- Modify: `web/src/App.tsx:163` — the `<Route path="convert" element={<QuoteFlow side="CONVERT" />} />` must change to `<ConvertFlow />`, or the narrowed prop fails typecheck. (Buy/sell routes at 161–162 stay.)
- Test: `web/src/features/customer/quote-v1.test.tsx` (new; mirror `withdraw.test.tsx` harness — `vi.mock('@/lib/api')`, `QueryClientProvider` + `MemoryRouter`).

**Interfaces:**
- Consumes: `createQuote`, `confirmOrder` (Task 1); `newIdempotencyKey()` (INT-3b); `fetchWallet`/`dp2` (INT-2 adapter). (No `fetchPaymentMethods` — no payee picker under the freeze.)

- [ ] **Step 1: Write the failing tests** (`quote-v1.test.tsx`)
  - `shows one platform price from the quote, no dealer list` — `POST /p2p/quotes` → snapshot; assert `customerRate` renders via `dp2` and there is **no** list of merchants/dealers and no per-dealer rate control.
  - `shows both sides of the snapshot before confirming` — assert the USDT amount, the INR amount, the rate and the fee from the returned quote all render before any confirm.      // master-plan Task 6
  - `confirms with quoteId and a fresh Idempotency-Key` — stub `confirmOrder`; select BUY, amount `100`, confirm; assert `confirmOrder` called once with `({ quoteId }, <nonempty key>)`.
  - `disables confirm while pending so a double click sends one order` — `confirmOrder` pending; click twice; exactly one call.              // Review Focus (double-submit)
  - `regenerates the key for a new quote` — confirm once (key A, but reject it), re-quote (amount changed), confirm → key B ≠ A.          // Review Focus #5
  - `renders money only through dp2, never a JS number` — set the quote INR to `10088.50`; assert `10,088.50` renders and that changing the mock to `12` yields `12.00` (no static literal, no `* rate`).   // Review Focus #3
  - `a SELL with no default payment method surfaces the engine's refusal in the EXISTING error area, adding no element` — `confirmOrder` rejects with the engine's 422 message; assert that text renders in the screen's existing error slot and that no new "add a payout method" control was introduced (UI freeze).  // Review Focus #4
  - `SELL confirm omits paymentMethodId so the engine uses the customer's default` — assert `confirmOrder` called with `{ quoteId }` and no `paymentMethodId` (the approved QuoteFlow has no payee picker; adding one is a frozen visible change).
  - `surfaces the engine error on a failed quote/confirm` — `createQuote` rejects `Error('The smallest order is …')`; assert that text renders.
  - `offers a re-quote once the quote expires` — advance past `expiresAt` (fake timers); assert confirm is disabled and a "refresh quote" control appears that calls `createQuote` again.
  - `on confirm success it invalidates wallet and routes to the order` — assert `['wallet']` + `['overview']` invalidated and navigation to `/customer/orders/:id`.   // Review Focus #2

- [ ] **Step 2: Run, verify fail.** Run: `cd web && npx vitest run src/features/customer/quote-v1.test.tsx`

- [ ] **Step 3: Implement**
  - Amount input `type="text" inputMode="decimal"`, accept `/^\d*\.?\d*$/`; **no** JS-number comparison against balance — let the engine reject size limits/insufficient funds and show its message.
  - Quote: a `useMutation`/debounced `createQuote({ side, usdtAmount })` (quantity typed in USDT; if the UI collects INR instead, send `inrAmount` — exactly one). Render the returned snapshot (`usdtAmount`, `inrAmount`, `customerRate`, `platformFeeUsdt`) via `dp2`, plus a countdown to `expiresAt`. When `expiresAt` passes, disable confirm and show a "refresh quote" control that re-runs `createQuote` (which regenerates the idempotency key — see below).
  - Idempotency key: a `useRef<string>` seeded from `newIdempotencyKey()`, regenerated whenever a **new quote** is created (so a key never outlives its quote); stable across a retry of the same confirm.
  - Confirm: `useMutation` → `confirmOrder({ quoteId }, keyRef.current)` (omit `paymentMethodId` — see SELL note); button `disabled={mutation.isPending || !quote || expired}`. On success `invalidateQueries({ queryKey: ['wallet'] })` + `['overview']` + `['orders']`, then navigate to `/customer/orders/${order.orderId}`. On error render `mutation.error.message` in the screen's existing error slot.
  - SELL payee (**UI visual freeze**): the approved QuoteFlow has **no payee picker**, and adding one is a frozen visible change. So SELL confirm omits `paymentMethodId`; the engine uses the customer's default payout method. A fresh customer has none (ADD is mock-blocked, Task 2 / Q4), so the engine returns its 422 "no payment method" — render that message in the existing error slot, no fabricated success, no new element. SELL is thus **UI-blocked-flagged** until the client resolves the holderName form question; BUY is unaffected and completes fully.
  - CONVERT: moved to `ConvertFlow`, untouched mock, clearly Demo-marked; `QuoteFlow` now only accepts `'BUY' | 'SELL'`.

- [ ] **Step 4: Run, verify pass.**

- [ ] **Step 5: Commit** — `feat(web): one-price buy/sell on the v1 p2p api`.

---

## Task 4: Order list + detail + the state × side action matrix

**Files:**
- Modify: `web/src/features/customer/ops-pages.tsx` — the orders list (`['orders']`) and order detail. Repoint from the prototype `/orders*` to the Task-1 adapter (`/p2p/*`). Remove (these are data-wiring, not visible elements): the `useCustomerOrders` mock store usage and the `.catch(() => [])`/`.catch(() => null)` dishonest fallbacks. **UI visual freeze:** do NOT remove the cancel button or any visible element — there is no v1 cancel transition, so the button can't be wired; instead neutralize its behavior into a flagged no-op (per Task 5 Q1: show "cancel isn't available — an unmatched order expires automatically", no fake success) and drop the `alert(...)` only as the lying success path, not the control. The button stays on screen.
- Create: `web/src/features/customer/order-actions.ts` — the pure matrix function.
- Test: `web/src/features/customer/order-actions.test.ts` (table test) and `web/src/features/customer/orders-v1.test.tsx` (screen).

**Interfaces:**
- Consumes: `fetchOrders`, `fetchOrder`, `submitUtr`, `confirmReceipt`, `openDispute`, `newIdempotencyKey`, `OrderDetail` (Task 1).
- Produces: `customerAction(order: OrderDetail): 'SUBMIT_UTR' | 'CONFIRM_RECEIPT' | 'WAIT' | 'TERMINAL'` and `canDispute(order: OrderDetail): boolean`. **`minePaged` returns orders where the user is customer _or_ merchant; the customer screens decide by `role`:** the orders list filters to `role === 'CUSTOMER'`, and `customerAction` returns `'WAIT'` whenever `order.role !== 'CUSTOMER'` so a merchant-role row can never surface a customer action.

- [ ] **Step 1: Write the failing tests**

`order-actions.test.ts` — the matrix as a table, from `order.state.ts` + `settlement.service` (customer is payer on BUY, receiver on SELL):

```ts
// customerAction(role='CUSTOMER'):
// BUY  ACCEPTED           -> 'SUBMIT_UTR'
// BUY  PAYMENT_SUBMITTED  -> 'WAIT'
// SELL ACCEPTED           -> 'WAIT'
// SELL PAYMENT_SUBMITTED  -> 'CONFIRM_RECEIPT'
// BUY/SELL QUOTED, AWAITING_MERCHANT -> 'WAIT'
// COMPLETED, REFUNDED, EXPIRED       -> 'TERMINAL'
// canDispute true only for ACCEPTED, PAYMENT_SUBMITTED, DISPUTED
it('BUY in ACCEPTED offers submit-UTR', ...)
it('SELL in ACCEPTED is a wait, never submit-UTR', ...)          // Review Focus #1
it('SELL in PAYMENT_SUBMITTED offers confirm-receipt', ...)
it('BUY in PAYMENT_SUBMITTED is a wait, never confirm-receipt', ...)
it('a MERCHANT-role order is always WAIT, never a customer action', ...)  // role !== 'CUSTOMER'
it('no state offers a cancel action', ...)
it('canDispute is false in AWAITING_MERCHANT and in terminal states', ...)
```

`orders-v1.test.tsx` — the screens:

```tsx
it('lists the customer\'s orders from /p2p/orders with no mock fallback', ...)  // reject -> error state, not []
it('shows the frozen payee instruction once bound, and "awaiting payee" before', ...)
it('offers exactly the matrix action for the order\'s state and side', ...)     // Review Focus #1
it('submits a UTR on a BUY in ACCEPTED', ...)
it('confirms receipt on a SELL in PAYMENT_SUBMITTED with an Idempotency-Key', ...)
it('opens a dispute with a reason in a disputable state', ...)
it('polls while non-terminal and stops at a terminal state', ...)              // refetchInterval off when terminal
it('invalidates wallet on a terminal/releasing transition the poll observes', ...) // Review Focus #2 (incl. EXPIRED)
it('shows the engine refusal (e.g. ORDER expiry) rather than a blank screen', ...)
it('keeps the cancel button visible but it shows the flagged no-op, makes no request', ...)  // UI freeze + Q1
```

- [ ] **Step 2: Run, verify fail.**

- [ ] **Step 3: Implement**
  - `customerAction`/`canDispute` as pure functions over `status` + `side` (+ `role`), derived from `order.state.ts` and the settlement payer/receiver rule. Order detail renders the single action; everything else is a read-only waiting view.
  - List: `useQuery(['orders'], fetchOrders)` — **no** `.catch`; a failed query renders an error state. (Optionally tag/filter `role === 'CUSTOMER'` for the customer list; test whichever you choose.)
  - Detail (TanStack Query **v5** — object form, callback receives the query): `useQuery({ queryKey: ['order', id], queryFn: () => fetchOrder(id), refetchInterval: (query) => isTerminal(query.state.data?.status) ? false : 4000 })`. On a transition into a terminal or fund-releasing state (`COMPLETED`, `REFUNDED`, `EXPIRED`), `invalidateQueries({ queryKey: ['wallet'] })` + `['overview']`.
  - Actions: `submitUtr` (BUY, no key) and `confirmReceipt` (SELL, fresh `newIdempotencyKey()`), each a `useMutation` that invalidates `['order', id]` + `['wallet']` + `['overview']`; dispute via a reason input → `openDispute`. Surface `err.message`; no fabricated success.
  - `payeeInstruction`: show "awaiting payee" while null, then the frozen destination — render `holderName`, and by `type` either `upiVpa` (UPI) or `accountNumber`/`ifsc` (BANK).
  - **Cancel button (UI freeze):** keep it on screen; replace its lying success path with a flagged no-op message (Q1). Do not remove the control or any other visible element.

- [ ] **Step 4: Run, verify pass.**

- [ ] **Step 5: Commit** — `feat(web): customer orders, detail and the state-side action matrix`.

---

## Task 5: INT-4 gate + questions round + scoped live smoke

**Files:**
- Append: `questions/data.js` (one round; heredoc append only, per AGENTS.md — never read/rewrite the file).

- [ ] **Step 1 — Suite + types:** `npm run test --workspace web` green; `npm run typecheck:web` shows no errors in `orders-adapter.ts`, `payment-methods-adapter.ts`, `order-actions.ts`, `wallet-flows.tsx`, `ops-pages.tsx`, `CustomerProfilePage.tsx`.

- [ ] **Step 2 — No-JS-money gate:** `grep -nE "parseFloat|Number\(|\* *rate|\* *9[0-9]|toFixed|type=\"number\"" web/src/features/customer/wallet-flows.tsx web/src/features/customer/ops-pages.tsx` shows none in `QuoteFlow` or the order screens (the parked `Outbound`/`SendFlow`/`ConvertFlow` and out-of-INT-4 code may still contain them — note, don't edit).

- [ ] **Step 3 — No prototype order paths / fallbacks:** `grep -nE "/orders/[^']*/cancel|\.catch\(\(\) => \[\]\)|\.catch\(\(\) => null\)|alert\(|useCustomerOrders" web/src/features/customer/ops-pages.tsx` shows none. `grep -n "Idempotency-Key" web/src/features/customer/orders-adapter.ts` shows it on `/p2p/orders` and `:id/confirm` only (not on quotes, utr, dispute).

- [ ] **Step 4 — Questions round:** append to `questions/data.js`:

```bash
cat >> questions/data.js <<'EOF'
round({ id:'int4-1', title:'INT-4 p2p orders', settled:false, qs:[
  { id:'Q1', t:'Order cancel (UI freeze)', ctx:'main’s mock had a customer "cancel broadcast" button (POST /orders/:id/cancel). order.state.ts has NO cancel transition — QUOTED/AWAITING_MERCHANT only go to ACCEPTED or EXPIRED (timeout); no cancel endpoint to wire. BUT the UI visual freeze forbids removing the button. So the button can be neither wired (no endpoint) nor removed (freeze).',
    o:['Keep the button visible per the freeze; make it a flagged no-op that shows "cancel isn’t available — an unmatched order expires automatically" (PRD §6.9), no fake success','Client approves removing the cancel button (a visible change to sign off)','Add a customer-cancel transition + endpoint (new backend, out of INT-4 scope)'],
    r:0, why:'Honors the freeze (no removal) and honesty (no lying success): the button stays but tells the truth. The 120s search window already releases an unmatched order via EXPIRED. Faking a cancel is the class a655a5d/d82e2fa removed.' },
  { id:'Q2', t:'CONVERT side', ctx:'QuoteFlow handled BUY/SELL/CONVERT. The v1 quote DTO accepts only BUY and SELL. Convert in/out is an open item (memory).',
    o:['Split CONVERT into a flagged mock (ConvertFlow), BUY/SELL go live','Drop the CONVERT screen entirely now','Wire CONVERT to a new convert endpoint (out of scope)'],
    r:0, why:'Matches the Send/WithdrawFlow split precedent: the live sides go to v1, the undecided one stays a marked mock rather than breaking or going live by accident.' },
  { id:'Q3', t:'AWAITING_MERCHANT counterparty view', ctx:'While AWAITING_MERCHANT the customer waits for a merchant to accept. Full click-through needs INT-5 (merchant desk). The customer screen is read-only here.',
    o:['Read-only "finding a merchant" waiting view that polls order detail; completion actions appear once ACCEPTED','Hide the order until a merchant accepts','Simulate an auto-accept in the UI'],
    r:0, why:'Honest: the customer genuinely waits. Polling reflects the real state; no UI simulation of a merchant. Merchant accept arrives in INT-5.' },
  { id:'Q4', t:'Add-payment form vs engine DTO (SELL blocker)', ctx:'UI visual freeze: the approved add-payment form collects only type/label/one combined details field. The v1 add-DTO requires holderName (+ structured accountNumber/ifsc for BANK). So a customer cannot create a v1 payout method through the frozen form, and SELL (which needs a bound payee, PRD §6.3) is UI-blocked. GET-list + DELETE are wired; ADD stays mock/flagged.',
    o:['Keep SELL UI-blocked-flagged; payees added out-of-band (admin/support); revisit the form in a later milestone','Approve adding holderName + split bank fields (accountNumber/ifsc) to the approved design now — a visible UI change the client must sign off','Drop SELL from v1 entirely'],
    r:0, why:'Honoring the visual freeze: no field added without client sign-off. Raising the gap, not inventing a holderName or faking the add. BUY is unaffected; SELL unblocks the moment the client picks option 2.' }
]});
EOF
```

- [ ] **Step 5 — Scoped live smoke** (needs the full stack: Postgres + `dev:api`, chain configured). Run `npm run demo:seed --workspace api` — it creates a customer and a merchant, **enrols an authenticator on both** (money gate), opens the merchant's desk, funds both from the faucet, and prints both emails, the fixed sign-in code, and each authenticator secret. **The seed binds no payment methods**, so the smoke adds them. The customer half cannot finish click-through alone — a merchant must accept — so drive the merchant side by curl until INT-5.

  **Primary path — SELL** (the merchant is the payer and needs no payee; only the customer, as receiver, needs one, which the Task-2 UI now adds):
  1. Sign in as the seeded customer → pass the authenticator gate (TOTP from the printed secret). In Profile → payment methods, **add a UPI/bank payout method** (Task 2 UI). Without it, SELL's payee bind returns 422 (Review Focus #4) — confirm the UI blocks with an "add a payout method" prompt *before* you add one.
  2. Sell: quote (one platform price, both sides of the snapshot, countdown) → confirm. Order → `AWAITING_MERCHANT`; dashboard `['wallet']` available **drops by the sold USDT** (SELL confirm locks 100 USDT, PRD §6.3).
  3. As the seeded merchant, by curl: `POST /api/v1/auth/login` + `/login/verify` (fixed code) → bearer; then `POST /api/v1/p2p/orders/:id/accept` with an `Idempotency-Key` header. Order → `ACCEPTED`.
  4. Merchant submits the UTR by curl: `POST /api/v1/p2p/orders/:id/utr` `{ "utr": "UTR123" }` (no idempotency header). Order → `PAYMENT_SUBMITTED`; the customer detail now offers **confirm receipt** and shows the bound payee instruction.
  5. Customer clicks **confirm receipt** (UI; sends an `Idempotency-Key`). Order → `COMPLETED`; the settlement journal posts (customer's locked USDT leaves, merchant credited less the platform cut).

  **BUY variant** (optional, needs one extra curl): the merchant needs a payee or the BUY order never appears in its feed (`order-feed` skips BUY when `!merchantHasPayee`). As the merchant, curl `POST /api/v1/wallet/payment-methods` once, then: customer Buy → confirm (**no customer ledger movement**, PRD §6.4 — assert the available balance is unchanged) → `AWAITING_MERCHANT` → merchant accept (curl) → customer **submit UTR** (UI) → `PAYMENT_SUBMITTED` → merchant confirm receipt (curl) → `COMPLETED`, customer USDT credited.

  6. Throughout, confirm order detail **never** offered cancel and **never** offered the other side's action. Record the result. **Full merchant-side click-through waits for INT-5.**

---

## Self-review notes

- **Spec coverage:** gap-map row `GET/POST /orders … /dispute` → Tasks 1/3/4; the state × side matrix → Task 4; one-price (int-r1 Q2) → Task 3; idempotency (PRD §5 rule 2) → Task 1 (headers) + Task 3 (key-per-quote lifecycle). Payment-methods (gap map "✓ exists — wire") → Task 2, pulled in because SELL's payee bind (§6.3) makes it a hard dependency, not a nicety.
- **No new backend:** every endpoint exists. Cancel has no transition in `order.state.ts`, so it is removed (Task 4) and raised (Q1), not built — consistent with "raise a missing endpoint, don't invent one".
- **Matrix is engine-derived:** `settlement.service` fixes payer = merchant on SELL / customer on BUY, receiver the opposite; `submitUtr` is the payer's action (BUY customer), `confirmReceipt` the receiver's (SELL customer); dispute states from `dispute.service` `DISPUTABLE`. Task 4 pins each as a table test (Review Focus #1).
- **No fabricated numbers:** the `* 99.11` / `* 91.5` INR math, `type="number"`, the mock order store, the `.catch(() => [])` fallbacks, the cancel `alert()` all go. Every figure is a server value via `dp2`.
- **Cache coherence (Review Focus #2):** invalidate `['wallet']`/`['overview']` on confirm and on every terminal/releasing transition the poll observes, EXPIRED included (it releases a SELL lock).
- **Scope discipline:** merchant accept/feed = INT-5; admin dispute resolve/settlement = INT-6; CONVERT and Send stay parked mocks. The live smoke says plainly it cannot finish without INT-5.
