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

> **UI-freeze scope cut (found in implementation, ruled 2026-12-01):** the approved QuoteFlow's **SELL** branch has no amount input, no quote display and no confirm button — only a payment-methods UI. Wiring SELL to v1 would mean inventing those controls, which the freeze forbids. So **only BUY goes live in INT-4; SELL stays a flagged mock like CONVERT** until the client approves building the SELL screen (Task 5 Q). BUY's CONFIRM step also has no error slot and no countdown/refresh; rather than add elements, BUY **reuses the existing post-confirm "broadcast notice" surface** (`isBroadcasting`/`broadcastedId`) to render the real outcome or the engine error.

**Files:**
- Modify: `web/src/features/customer/wallet-flows.tsx` — wire **BUY only**. Split the CONVERT branch into its own `ConvertFlow` (flagged mock, same markup, not wired). Leave the **SELL** branch exactly as-is (flagged mock — do not wire, do not add controls). `QuoteFlow`'s prop stays `'BUY' | 'SELL' | 'CONVERT'` only if SELL/CONVERT still route through it as mocks; if you extract CONVERT, keep SELL's mock path intact. Remove BUY's client money math (`parseFloat(amount) * 99.11`, `* 91.5`, `.toLocaleString(...)` on money, `type="number"`) — replace with the quote's values via a **string-safe** grouping formatter (group the integer-part substring; never `Number()`/`parseFloat` a money string). Amount input → `type="text" inputMode="decimal"`.
- Modify: `web/src/App.tsx:163` — the convert route renders `<ConvertFlow />` if you extracted it. Buy/sell routes stay.
- Test: `web/src/features/customer/quote-v1.test.tsx` (new, **BUY-scoped**; mirror `withdraw.test.tsx` harness — `vi.mock('@/lib/api')`, `QueryClientProvider` + `MemoryRouter`).

**Interfaces:**
- Consumes: `createQuote`, `confirmOrder` (Task 1); `newIdempotencyKey()` (INT-3b); `fetchWallet`/`dp2` (INT-2 adapter). (No `fetchPaymentMethods` — no payee picker under the freeze.)

- [ ] **Step 1: Write the failing tests** (`quote-v1.test.tsx`)
  - `BUY shows one platform price from the quote, no dealer list` — `POST /p2p/quotes` → snapshot; assert `customerRate` renders via the string-safe formatter and there is **no** list of merchants/dealers and no per-dealer rate control.
  - `BUY shows both sides of the snapshot before confirming` — assert the USDT amount, the INR amount, the rate and the fee from the returned quote all render before any confirm.      // master-plan Task 6
  - `BUY confirms with quoteId and a fresh Idempotency-Key` — stub `confirmOrder`; amount `100`, confirm; assert `confirmOrder` called once with `({ quoteId }, <nonempty key>)`.
  - `BUY disables confirm while pending so a double click sends one order` — `confirmOrder` pending; click twice; exactly one call.              // Review Focus (double-submit)
  - `BUY regenerates the key for a new quote` — confirm once (key A, but reject it), re-quote (amount changed), confirm → key B ≠ A.          // Review Focus #5
  - `BUY renders money only through the string-safe formatter, never a JS number` — set the quote INR to `10088.50`; assert the approved en-IN grouped form (e.g. `10,088.50`) renders and that changing the mock to `12` yields `12.00` (no static literal, no `* rate`, no `Number()`/`parseFloat` on money).   // Review Focus #3
  - `BUY surfaces the engine error in the reused post-confirm surface, adding no element` — `confirmOrder` (or `createQuote`) rejects `Error('The smallest order is …')`; assert that text renders in the existing broadcast-notice surface and that no `Broadcasted` fabrication appears.  // honest-error
  - `a stale quote at confirm surfaces the engine expiry error in the reused surface (no refresh control)` — let the quote expire, confirm; `confirmOrder` rejects the engine quote-expired message; assert it renders in the reused surface and no new "refresh quote" control was added.
  - `BUY on confirm success invalidates wallet and routes to the order` — assert `['wallet']` + `['overview']` + `['orders']` invalidated and navigation to `/customer/orders/:id`; no `Broadcasted` fabrication.   // Review Focus #2
  - `SELL stays a flagged mock — makes no v1 call and invents no controls` — render SELL; assert `createQuote`/`confirmOrder` are **not** called and the SELL branch renders its existing mock markup unchanged.
  - `CONVERT stays a flagged mock (ConvertFlow) — makes no v1 call` — render the convert route; assert no v1 call.

- [ ] **Step 2: Run, verify fail.** Run: `cd web && npx vitest run src/features/customer/quote-v1.test.tsx`

- [ ] **Step 3: Implement (BUY only)**
  - Amount input `type="text" inputMode="decimal"`, accept `/^\d*\.?\d*$/`; **no** JS-number comparison against balance — let the engine reject size limits/insufficient funds and show its message.
  - String-safe money display: a formatter that reproduces the approved en-IN grouped look (e.g. `10,088.50`) from a decimal **string** — split on `.`, group the integer-part substring, keep 2 dp — **without** `Number()`/`parseFloat` on the money (18-dp USDT must not round-trip through a float). Use it everywhere BUY previously used client math.
  - Quote: a `useMutation`/debounced `createQuote({ side: 'BUY', usdtAmount })` (quantity typed in USDT; if the UI collects INR, send `inrAmount` — exactly one). Render the returned snapshot (`usdtAmount`, `inrAmount`, `customerRate`, `platformFeeUsdt`) via the formatter. **No countdown or refresh control** (frozen): keep the debounced quote fresh; a stale quote at confirm just surfaces the engine's expiry error in the reused surface (below).
  - Idempotency key: a `useRef<string>` seeded from `newIdempotencyKey()`, regenerated whenever a **new quote** is created (so a key never outlives its quote); stable across a retry of the same confirm.
  - Confirm: `useMutation` → `confirmOrder({ quoteId }, keyRef.current)` (no `paymentMethodId` — BUY needs none); button `disabled={mutation.isPending || !quote}`. **Reuse the existing post-confirm "broadcast notice" surface** (`isBroadcasting`/`broadcastedId`) — do not add an error element: on success `invalidateQueries({ queryKey: ['wallet'] })` + `['overview']` + `['orders']`, then navigate to `/customer/orders/${order.orderId}`; on error render `mutation.error.message` in that same surface. Remove the mock "Broadcasted!" fabrication.
  - **SELL: leave as the existing flagged mock — do not wire, do not add an amount input or confirm control** (the approved SELL branch lacks them; adding them is a frozen visible change). SELL going live needs a client waiver (Task 5 Q). 
  - **CONVERT:** extract its branch to `ConvertFlow` (untouched mock, Demo-marked, same markup); update `App.tsx:163` to render it. Do not wire to v1.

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

- [ ] **Step 2 — No-JS-money gate:** `grep -nE "parseFloat|Number\(|\* *rate|\* *9[0-9]|toFixed|type=\"number\"" web/src/features/customer/wallet-flows.tsx web/src/features/customer/ops-pages.tsx` — confirm the **live BUY path** of `QuoteFlow` and the **order screens** use only `dp2`/`grp2` string formatting (no JS-number money). Any remaining hits must be confined to the parked mocks — the **SELL branch of `QuoteFlow`**, `ConvertFlow`, `Outbound`/`SendFlow`, and out-of-INT-4 code — which are flagged demo and intentionally untouched. Note each remaining hit's owner; do not edit the parked mocks.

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
  { id:'Q4', t:'SELL screen under UI freeze (SELL parked)', ctx:'Two freeze blockers on SELL. (1) The approved SELL branch of QuoteFlow has no amount input, no quote display and no confirm button — only a payment-methods UI; wiring SELL to v1 means inventing those controls. (2) Even the add-payment form lacks holderName, which the v1 add-DTO requires, so no v1 payout method can be created through it. So SELL is parked as a flagged mock (like CONVERT) in INT-4; only BUY goes live. GET-list + DELETE on payment methods are wired; ADD stays mock.',
    o:['Keep SELL parked (flagged mock); ship BUY live now; build the SELL screen + holderName form in a later milestone with client sign-off','Approve building the SELL quote/confirm controls + holderName form now as a visible UI change the client signs off','Drop SELL from v1 entirely'],
    r:0, why:'Honoring the visual freeze: no new controls or fields without client sign-off. BUY delivers the live buy path now; SELL unblocks the moment the client approves the screen (option 2). Raising the gap, not inventing controls or faking the flow.' },
  { id:'Q5', t:'Stale BUY copy under one-price (freeze deviation)', ctx:'The approved BUY confirm step shows merchant-auction copy — "Broadcasting to Merchants…", "Waiting for first desk to accept & lock escrow…", "broadcasted to all online merchant desks". The v1 engine is one-price auto-match; the customer never sees a desk race, so this wording is misleading. The UI freeze forbids changing the copy without sign-off. Separately, no platform-fee element exists on the BUY screen, so the fee (on the order row) is not shown before confirm — only inrAmount is.',
    o:['Keep the copy as-is for now (freeze); flag both as deviations; client approves revised one-price copy + a fee line in a later pass','Approve editing the BUY copy to one-price wording + adding a fee line now (visible changes to sign off)','Leave copy and omit the fee permanently'],
    r:0, why:'Freeze holds: misleading copy and a missing fee line are raised, not silently changed. The figures shown (rate, INR total) are real and string-safe; only the surrounding narrative and the fee display await client sign-off.' },
  { id:'Q6', t:'Order-detail screen freeze deviations', ctx:'The approved order-detail screen is a prototype whose controls/copy fight an honest v1 wiring. Under the freeze these are recorded, not changed: (a) the real settlement confirm sits on the existing "Simulate Merchant Release" / "Demo Testing Shortcut" button with a wrong-for-SELL banner ("Escrow will release…", "Merchant alerted") — a one-click irreversible money action behind a Simulate label; (b) there is no error slot, so engine refusals render in the green success-styled notice box (mitigated with a "Failed:" text prefix); (c) a failed order-list load renders an empty list (looks like "no orders") because there is no error element; (d) the platform fee (platformFeeUsdt, on the order row) is not displayed — no fee element; (e) stale copy: "14 verified desks", "multi-sig vault", "15-minute window" contradict one-price.',
    o:['Record all as deviations; keep BUY live; schedule an order-detail honesty pass (relabel settlement control, add error state + fee line, fix copy) with client sign-off in a later milestone','Approve the order-detail visible changes now (relabel, error element, fee line, copy) as a signed-off UI change','Leave as-is permanently'],
    r:0, why:'Freeze holds; the matrix + money handling are correct and safe. GATE: SELL must stay parked until the settlement control is relabelled (option 2) — a real money action must not ship behind a "Simulate" label. Fee is the highest-priority disclosure gap.' }
]});
EOF
```

- [ ] **Step 5 — Scoped live smoke** (needs the full stack: Postgres + `dev:api`, chain configured). Run `npm run demo:seed --workspace api` — it creates a customer and a merchant, **enrols an authenticator on both** (money gate), opens the merchant's desk, funds both from the faucet, and prints both emails, the fixed sign-in code, and each authenticator secret. **The seed binds no payment methods**, so the smoke adds them. The customer half cannot finish click-through alone — a merchant must accept — so drive the merchant side by curl until INT-5.

  **Primary path — BUY** (SELL is parked under the freeze — its screen has no live controls — so BUY is the only end-to-end UI path in INT-4). The merchant needs a payee or a BUY order never appears in its feed (`order-feed` skips BUY when `!merchantHasPayee`), so add the merchant's payee by curl first.
  1. As the seeded merchant, by curl: `POST /api/v1/auth/login` + `/login/verify` (fixed code) → bearer; then `POST /api/v1/wallet/payment-methods` once (so the merchant has a payee for the BUY feed).
  2. Sign in as the seeded customer (UI) → pass the authenticator gate (TOTP from the printed secret). Buy: quote (one platform price shown, both sides of the snapshot, badge shows the real rate — never the `—` placeholder once a quote lands) → confirm. **BUY confirm makes no customer ledger movement** (PRD §6.4) — assert the available balance is unchanged. Order → `AWAITING_MERCHANT`.
  3. As the merchant, by curl: `POST /api/v1/p2p/orders/:id/accept` with an `Idempotency-Key` header. Order → `ACCEPTED`; the customer detail now offers **submit UTR** (customer is the payer on BUY) and shows the bound merchant payee — verify a BANK payee shows account number / IFSC (not the holder name) and a UPI payee shows the VPA.
  4. Customer clicks **submit UTR** (UI). Order → `PAYMENT_SUBMITTED`.
  5. As the merchant, by curl: `POST /api/v1/p2p/orders/:id/confirm` with an `Idempotency-Key`. Order → `COMPLETED`; settlement journal posts — customer USDT **credited**, dashboard `['wallet']` refreshes.
  6. Throughout, confirm order detail **never** offered cancel as a real action (the button is a flagged no-op) and **never** offered the other side's action; a forced error (e.g. a stale/expired action) renders with the **"Failed:"** prefix, not as a green success. Record the result.

  **SELL / full merchant-side click-through wait for later milestones** — SELL needs the client to approve building its screen (Q4), and the merchant desk is INT-5. Do not attempt a SELL UI smoke; its controls are parked.

---

## Self-review notes

- **Spec coverage:** gap-map row `GET/POST /orders … /dispute` → Tasks 1/3/4; the state × side matrix → Task 4; one-price (int-r1 Q2) → Task 3; idempotency (PRD §5 rule 2) → Task 1 (headers) + Task 3 (key-per-quote lifecycle). Payment-methods (gap map "✓ exists — wire") → Task 2, pulled in because SELL's payee bind (§6.3) makes it a hard dependency, not a nicety.
- **No new backend:** every endpoint exists. Cancel has no transition in `order.state.ts`, so it is removed (Task 4) and raised (Q1), not built — consistent with "raise a missing endpoint, don't invent one".
- **Matrix is engine-derived:** `settlement.service` fixes payer = merchant on SELL / customer on BUY, receiver the opposite; `submitUtr` is the payer's action (BUY customer), `confirmReceipt` the receiver's (SELL customer); dispute states from `dispute.service` `DISPUTABLE`. Task 4 pins each as a table test (Review Focus #1).
- **No fabricated numbers:** the `* 99.11` / `* 91.5` INR math, `type="number"`, the mock order store, the `.catch(() => [])` fallbacks, the cancel `alert()` all go. Every figure is a server value via `dp2`.
- **Cache coherence (Review Focus #2):** invalidate `['wallet']`/`['overview']` on confirm and on every terminal/releasing transition the poll observes, EXPIRED included (it releases a SELL lock).
- **Scope discipline:** merchant accept/feed = INT-5; admin dispute resolve/settlement = INT-6; CONVERT and Send stay parked mocks. The live smoke says plainly it cannot finish without INT-5.
