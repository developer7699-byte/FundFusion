# Recharge: the sandbox, and the screens — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer can recharge a prepaid mobile or DTH subscription from the app, seeing the USDT cost before they commit — and the settlement path survives what the real A1Topup sandbox actually returns.

**Architecture:** The backend exists and is wired; this adds one read route (`GET /v1/recharge/quote`) so no browser ever divides money, corrects two settlement behaviours the sandbox proved wrong, and builds three customer screens against the existing routes. The screens follow the store slice exactly: a typed adapter owning every `api()` call, screens in `features/customer/`, an `Idempotency-Key` held per intent.

**Tech Stack:** NestJS + Drizzle + PostgreSQL (api, Jest). React 19 + TanStack Query + Tailwind + react-router (web, Vitest + Testing Library).

**Spec:** `docs/superpowers/specs/2026-12-17-recharge-sandbox-and-screens-design.md`

## Global Constraints

- Money crosses the boundary as **strings** and is computed with a decimal library. A JavaScript `number` never holds money (PRD §5.1). The web has **no decimal library and gains none** — it prints server-computed strings.
- Money mutations require an `Idempotency-Key`. The ledger is the only truth; no code writes a balance column.
- Never mock PostgreSQL in a ledger or settlement test (money rule 4).
- No provider cost figure and no vendor `opid` ever reaches a browser. `publicRechargeOrder` is the only projection.
- `A1TOPUP_BASE_URL` stays on `https://business.a1topup.com/sandbox`. Never point a dev machine at `/recharge`.
- INR is `NUMERIC(20,2)`, USDT is `NUMERIC(38,18)`.
- Minimum recharge is `MIN_RECHARGE_INR` (`'10'`, `api/src/recharge/operators.ts:171`). Never a literal.
- Commit messages: one line, conventional-commit shaped, **no `Co-Authored-By` trailer** (CLAUDE.md).
- Only mobile prepaid and DTH become real. `UtilityFlow` keeps serving `electricity` and `bill-payment` on mock with its Demo badge.

## Review Focus

Five input classes the spec implies but which no task's happy path exercises. Each has its test added to the owning task.

1. **A non-numeric, empty or paise amount reaching the quote route** (`?amountInr=abc`, `?amountInr=`, `?amountInr=99.50`) — must answer 400 with the customer-facing message, never 500. Task 1.
2. **The operator or number changing after an amount was typed** — the `Idempotency-Key` must rotate, or a corrected typo replays the first intent and debits for the wrong number. Task 6.
3. **The rate feed down** — the quote answers 503, and the screen must render the amount with no USDT figure and a disabled pay button rather than a crash or a zero. Tasks 1 and 6.
4. **A non-zero circle against a DTH operator** — the server refuses it rather than dropping it, so the screen must never send one. Task 6.
5. **An order id that is not the caller's on the receipt route** — answers 404, and the receipt must show a not-found state rather than poll forever. Task 7.

---

## Task 1: The quote route

**Files:**
- Modify: `api/src/recharge/recharge.service.ts` (add `quote()`; `resolveAmount` and `referenceRate` already exist as private members at :354 and :381)
- Modify: `api/src/recharge/recharge.controller.ts` (add the route; fix `minAmountInr` at :66)
- Test: `api/src/recharge/recharge.spec.ts`

**Interfaces:**
- Consumes: `MIN_RECHARGE_INR` from `./operators`; `usdtForInr` from `../store/catalogue.service`; `inrString`, `usdtString` from `../money/money`.
- Produces: `RechargeService.quote(amountInr: string): Promise<RechargeQuote>` where
  ```ts
  export interface RechargeQuote {
    amountInr: string
    rateInr: string
    usdtAmount: string
    minAmountInr: string
  }
  ```
  Task 5 mirrors this type verbatim.

- [ ] **Step 1: Write the failing tests**

```ts
it('quotes an amount at the same reference rate buy() compares against', async () => {
  const q = await service.quote('299');
  expect(q.amountInr).toBe('299');
  expect(q.rateInr).toBe('91.50');
  expect(q.usdtAmount).toBe('3.267759562841530054');
  expect(q.minAmountInr).toBe('10');
});

it('refuses an amount below the floor with the same message buy() gives', async () => {
  await expect(service.quote('9')).rejects.toThrow('The smallest recharge is ₹10.');
});

it('refuses a paise amount', async () => {
  await expect(service.quote('99.50')).rejects.toThrow('A recharge is a whole number of rupees.');
});

it('refuses a non-numeric amount as a 400, not a 500', async () => {
  await expect(service.quote('abc')).rejects.toBeInstanceOf(BadRequestException);
});

it('reports pricing unavailable when the feed is down', async () => {
  // rates.quote rejects / returns a non-positive referenceRate
  await expect(service.quote('299')).rejects.toBeInstanceOf(ServiceUnavailableException);
});
```

Set the stubbed `RateService.quote('SELL')` to return `referenceRate: '91.50'` so the `usdtAmount` assertion is exact. Follow the existing stub style in `recharge.spec.ts`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd api && npx jest src/recharge/recharge.spec.ts -t quote`
Expected: FAIL — `service.quote is not a function`.

- [ ] **Step 3: Implement `quote(amountInr: string): Promise<RechargeQuote>` in `recharge.service.ts`**

It reuses the two existing private members rather than reimplementing either: `resolveAmount(amountInr)` for validation, `referenceRate()` for the rate, `usdtForInr(amount, rate)` for the figure. That reuse is the point of the task — the screen's figure and `buy()`'s 50bps check must come from one source, not two that agree. Returns strings via `inrString` / `usdtString`. No quote is stored and none expires.

- [ ] **Step 4: Add `GET v1/recharge/quote` to `RechargeController`**

Authenticated by the class-level `V1AuthGuard`, **not** money-gated: it moves nothing and reads nothing belonging to the caller. Takes `@Query('amountInr') amountInr: string`, returns `ok(await this.recharges.quote(amountInr))`. Document in its JSDoc why it exists: a recharge has no catalogue, so without it a screen would have to divide money in a browser.

- [ ] **Step 5: Serve the constant, not a literal**

`operators()` returns `minAmountInr: '10'` hardcoded at `:66` while the service validates `MIN_RECHARGE_INR`. Both routes serve `MIN_RECHARGE_INR`. Two places that must agree about a vendor floor should not be a literal and a constant.

- [ ] **Step 6: Run the recharge suite**

Run: `cd api && npx jest src/recharge`
Expected: PASS, including the 76 existing tests.

- [ ] **Step 7: Commit**

```bash
git add api/src/recharge/recharge.service.ts api/src/recharge/recharge.controller.ts api/src/recharge/recharge.spec.ts
git commit -m "feat(recharge): quote a rupee amount in usdt so no screen divides money"
```

---

## Task 2: Settling a Success the vendor reported no cost for

**Files:**
- Modify: `api/src/recharge/recharge-settlement.service.ts:257-277` (`complete()`)
- Test: `api/src/recharge/recharge.spec.ts` (the settlement describe block — real PostgreSQL, money rule 4)

**Interfaces:**
- Consumes: `nonZero`, `leg`, `platformLeg` as `complete()` already uses them.
- Produces: no new exports. Behaviour change only.

- [ ] **Step 1: Write the failing test**

```ts
it('settles a Success with no reported cost as zero commission, leaving provider_cost_inr null', async () => {
  // provider returns state SUCCESS with costInr: null
  const order = await settle(/* ... */);
  expect(order.status).toBe('COMPLETED');
  expect(order.providerCostInr).toBeNull();
  const balances = await balanceService.balances(accountId);
  expect(balances.LOCKED).toBe('0.000000000000000000');
  // The whole locked amount went to EXTERNAL; REVENUE was dropped by nonZero.
});

it('still refuses a cost above what the customer paid', async () => {
  // unchanged guard: costInr greater than amountInr
  const order = await settle(/* ... */);
  expect(order.status).toBe('MANUAL_REVIEW');
});
```

The second test pins behaviour that must **not** change: an absent cost is a sandbox stub, a cost above the amount is the vendor's arithmetic being wrong.

- [ ] **Step 2: Run to verify the first fails**

Run: `cd api && npx jest src/recharge/recharge.spec.ts -t "zero commission"`
Expected: FAIL — status is `PROCESSING` and funds are still locked.

- [ ] **Step 3: Change the null-cost branch in `complete()`**

Replace the early `return this.statusOnly(tx, row, 'PROCESSING')` at :272-277 with the zero-commission settlement: `EXTERNAL` takes the whole locked amount, the `REVENUE` leg is zero and `nonZero` drops it, so the existing posting block needs no new shape — only the cost figure feeding it changes.

**`provider_cost_inr` stays NULL.** Writing the full amount would make an unreported commission indistinguishable from a genuine zero-commission recharge; left null the column keeps its documented meaning and the reconciliation query is `status = 'COMPLETED' AND provider_cost_inr IS NULL`.

Keep an `error`-level log naming the order and saying revenue was booked at zero pending reconciliation. Replace the now-false comment at :266-271 — it claims the next sweep will carry the block, and against the sandbox it never does.

**Do not change `MockRechargeAdapter`.** It keeps returning a `debited` on a resolved success: live is still expected to send the block, and a mock rewritten to match a stub would delete the only coverage the normal path has. The new test covers the absence by stubbing `costInr: null` directly.

- [ ] **Step 4: Run the suite**

Run: `cd api && npx jest src/recharge`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/recharge/recharge-settlement.service.ts api/src/recharge/recharge.spec.ts
git commit -m "fix(recharge): settle at zero commission when a1topup reports no cost"
```

---

## Task 3: The `Transaction not found` grace

**Files:**
- Modify: `api/src/recharge/a1topup.adapter.ts:67-72` (`FAULT_REASONS`)
- Modify: `api/src/recharge/recharge-settlement.service.ts:112-124` (the `RechargeFault` branch in `advance()`)
- Test: `api/src/recharge/a1topup.adapter.spec.ts`, `api/src/recharge/recharge.spec.ts`

**Interfaces:**
- Consumes: `claim.row.submittedAt` — already in scope in the fault branch, so no phase restructuring.
- Produces: exported `NOT_FOUND_GRACE_MS = 600_000` from `recharge-settlement.service.ts`, so the test names the same value the code uses.

- [ ] **Step 1: Write the failing tests**

```ts
// a1topup.adapter.spec.ts
it('raises a fault, not a rejection, for Transaction not found', async () => {
  // /status answers {"txid":"0","status":"Failure","opid":"Transaction not found",...}
  await expect(adapter.read('order-1')).rejects.toBeInstanceOf(RechargeFault);
  await expect(adapter.read('order-1')).rejects.toMatchObject({ reason: 'NOT_FOUND' });
});

it('still raises a rejection for Duplicate orderid', async () => {
  await expect(adapter.place(req)).rejects.toBeInstanceOf(RechargeRejection);
});

// recharge.spec.ts
it('holds funds locked while a not-found order is inside the grace window', async () => {
  const order = await advanceWithFault('NOT_FOUND', { submittedAt: minutesAgo(2) });
  expect(order.status).not.toBe('FAILED');
  expect(await lockedFor(accountId)).toBe(order.usdtAmount);
});

it('refunds once a not-found order has stayed unknown past the grace window', async () => {
  const order = await advanceWithFault('NOT_FOUND', { submittedAt: minutesAgo(11) });
  expect(order.status).toBe('FAILED');
  expect(await availableFor(accountId)).toBe(order.usdtAmount);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd api && npx jest src/recharge -t "not found"`
Expected: FAIL — it is currently a `RechargeRejection` and refunds at once.

- [ ] **Step 3: Move `transaction not found` into `FAULT_REASONS`**

Add `{ match: 'transaction not found', reason: 'NOT_FOUND' }`. It joins the whose-fault-is-it table because a submission in flight read back as "not found" would otherwise refund a customer whose phone is about to be credited — the design's named anti-goal.

- [ ] **Step 4: Time-box `NOT_FOUND` in the fault branch of `advance()`**

Inside the existing `err instanceof RechargeFault` branch: when `err.reason === 'NOT_FOUND'` and `claim.row.submittedAt` is older than `NOT_FOUND_GRACE_MS`, fall through to the same refund path the rejection branch takes (`this.apply(claim.row.id, { kind: 'failed', reason: err.reason })`). Otherwise return `claim.row` unchanged, as every other fault does.

Ten minutes: comfortably past the several-minute pending window observed on the sandbox, and still bounded. The clock lives here rather than in the adapter because `submitted_at` is this service's column.

- [ ] **Step 5: Correct the stale comment**

The `RechargeRejection` branch at :99-106 lists "an orderid they have no record of" among the things that refuse permanently. That case now gets the grace, so the comment is false the moment this lands. A stale comment about refund behaviour is worse than none.

- [ ] **Step 6: Run the suite**

Run: `cd api && npx jest src/recharge`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add api/src/recharge/a1topup.adapter.ts api/src/recharge/recharge-settlement.service.ts api/src/recharge/a1topup.adapter.spec.ts api/src/recharge/recharge.spec.ts
git commit -m "fix(recharge): wait before refunding an order a1topup cannot find yet"
```

---

## Task 4: A sandbox integration test

**Files:**
- Create: `api/src/recharge/a1topup.sandbox.spec.ts`

**Interfaces:**
- Consumes: `A1TopupAdapter`, `SANDBOX_BASE_URL` from `./a1topup.adapter`.
- Produces: nothing other tasks depend on.

- [ ] **Step 1: Write the test, skipped without a token**

Gate the whole suite on `process.env.A1TOPUP_TOKEN` with `describe.skip` when absent, so CI without a credential stays green and a developer with one gets real coverage. It talks to `/sandbox` only; assert `SANDBOX_BASE_URL` is the base so a misconfigured `A1TOPUP_BASE_URL` can never point this at live money.

```ts
it('reads the float', async () => {
  expect(await adapter.balanceInr()).toBe('10000.00');
});

it('places a recharge that succeeds immediately (last digit 1)', async () => {
  const r = await adapter.place({ ...req, number: '987654321' });
  expect(r.state).toBe('SUCCESS');
  expect(r.operatorRef).toMatch(/^SBX/);
  // Observed 2026-12-17: the sandbox returns no commission block, so this is
  // null here and Task 2 is what makes that settle rather than hang.
  expect(r.costInr).toBeNull();
});

it('reports an immediate failure (last digit 9)', async () => {
  const r = await adapter.place({ ...req, number: '987654329' });
  expect(r.state).toBe('FAILURE');
});

it('raises a fault for an order it has never seen', async () => {
  await expect(adapter.read(`never-placed-${Date.now()}`)).rejects.toMatchObject({ reason: 'NOT_FOUND' });
});

it('refuses a repeated orderid', async () => {
  await adapter.place({ ...req, externalOrderId: id });
  await expect(adapter.place({ ...req, externalOrderId: id })).rejects.toBeInstanceOf(RechargeRejection);
});
```

Every `externalOrderId` carries `Date.now()`: the vendor accepts each one exactly once, ever.

**No pending-settlement assertion.** Digits 7 and 8 were still `Pending` four minutes in on 2026-12-17, so asserting the resolution inside a test timeout would flake. Assert only that they answer `PENDING` at placement, and note in a comment that their settlement is verified by hand with `probe.sh`.

- [ ] **Step 2: Run with a token**

Run: `cd api && A1TOPUP_TOKEN=$(grep -E '^A1TOPUP_TOKEN=' .env | cut -d= -f2-) npx jest src/recharge/a1topup.sandbox.spec.ts`
Expected: PASS against the real host.

- [ ] **Step 3: Run without a token**

Run: `cd api && npx jest src/recharge/a1topup.sandbox.spec.ts`
Expected: skipped, not failed.

- [ ] **Step 4: Commit**

```bash
git add api/src/recharge/a1topup.sandbox.spec.ts
git commit -m "test(recharge): exercise the a1topup sandbox when a token is present"
```

---

## Task 5: The web adapter

**Files:**
- Create: `web/src/features/recharge/recharge-adapter.ts`
- Test: `web/src/features/recharge/recharge-adapter.test.ts`

**Interfaces:**
- Consumes: `api`, `ApiError` from `@/lib/api`.
- Produces — Tasks 6, 7 and 8 import exactly these:
  ```ts
  export type ServiceType = 'MOBILE' | 'DTH'
  export type RechargeOperator = { code: string; name: string; service: ServiceType; numberLabel: string }
  export type RechargeCircle = { code: string; name: string }
  export type OperatorTables = { operators: RechargeOperator[]; circles: RechargeCircle[]; minAmountInr: string }
  export type RechargeQuote = { amountInr: string; rateInr: string; usdtAmount: string; minAmountInr: string }
  export type RechargeStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'MANUAL_REVIEW'
  export type RechargeOrder = {
    id: string; serviceType: ServiceType; operatorCode: string; operatorName: string
    circleCode: string; number: string; amountInr: string; rateInr: string; usdtAmount: string
    status: RechargeStatus; operatorRef: string | null; errorCode: string | null
    createdAt: string; updatedAt: string
  }
  export type BuyRechargeInput = { operatorCode: string; number: string; amountInr: string; shownUsdt: string }

  export function fetchOperators(): Promise<OperatorTables>
  export function fetchQuote(amountInr: string): Promise<RechargeQuote>
  export function buyRecharge(input: BuyRechargeInput, idempotencyKey: string): Promise<RechargeOrder>
  export function fetchMyRecharges(): Promise<RechargeOrder[]>
  export function fetchRecharge(orderId: string): Promise<RechargeOrder>
  export const TERMINAL_STATUSES: RechargeStatus[]
  ```

- [ ] **Step 1: Write the failing tests**

Mock `@/lib/api` and assert the path, method and headers of each call — that `buyRecharge` sends the caller's key as `Idempotency-Key` and never mints its own, that `fetchQuote` encodes the amount into the query string, and that `TERMINAL_STATUSES` holds exactly `COMPLETED`, `FAILED`, `MANUAL_REVIEW`. Follow `web/src/features/store/store-adapter.test.ts`.

- [ ] **Step 2: Run to verify they fail**

Run: `cd web && npx vitest run src/features/recharge/recharge-adapter.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the adapter**

Types and fetches only. **No arithmetic**: `usdtAmount` and `rateInr` are printed as the server sent them. `circleCode` is never sent — the server defaults it to `0`, and a non-zero circle against a DTH operator is refused rather than dropped, so there is nothing for the screen to choose. Mirror each type against its server counterpart in a comment, as `store-adapter.ts` does.

- [ ] **Step 4: Run to verify they pass**

Run: `cd web && npx vitest run src/features/recharge/recharge-adapter.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/features/recharge/
git commit -m "feat(web): a typed adapter for the recharge routes"
```

---

## Task 6: The recharge screen

**Files:**
- Create: `web/src/features/customer/RechargePage.tsx`
- Test: `web/src/features/customer/RechargePage.test.tsx`

**Interfaces:**
- Consumes: everything in Task 5's Produces block; `newIdempotencyKey` from `@/lib/idempotency`; `BackButton`, `Button`, `cn` as `GiftCardsPage.tsx` imports them.
- Produces: `export function RechargePage({ service }: { service: ServiceType })` — Task 9 mounts it on two routes.

- [ ] **Step 1: Write the failing tests**

```tsx
it('builds the operator picker from the server, not a hardcoded list', async () => {
  // six MOBILE operators served
  render(<RechargePage service="MOBILE" />)
  expect(await screen.findByRole('button', { name: /BSNL Top-up/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /BSNL Special Tariff/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Vi \(Vodafone\)/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Vi \(Idea\)/ })).toBeInTheDocument()
})

it('shows only DTH operators on the DTH route', async () => { /* 5 DTH, no Jio */ })

it('labels the number field from the selected operator', async () => {
  render(<RechargePage service="DTH" />)
  await userEvent.click(await screen.findByRole('button', { name: /Tata Play/ }))
  expect(screen.getByLabelText(/Subscriber ID/i)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /Sun Direct/ }))
  expect(screen.getByLabelText(/Smart card number/i)).toBeInTheDocument()
})

it('prints the server quote untouched', async () => {
  mockFetchQuote.mockResolvedValue({ amountInr: '299', rateInr: '91.50', usdtAmount: '3.267759562841530054', minAmountInr: '10' })
  // the screen shows 3.27 by string truncation, never by Number()
  expect(await screen.findByText(/3\.27 USDT/)).toBeInTheDocument()
})

it('disables pay and says why when the rate feed is down', async () => {
  mockFetchQuote.mockRejectedValue(new ApiError(503, 'SERVICE_UNAVAILABLE', 'Pricing is unavailable'))
  expect(await screen.findByRole('button', { name: /Pay/ })).toBeDisabled()
})

it('disables pay below the minimum', async () => { /* amount 5, minAmountInr 10 */ })

it('rotates the idempotency key when the number changes', async () => {
  // type number A, amount, pay; then change the number and pay again
  const [firstKey] = mockBuyRecharge.mock.calls[0].slice(1)
  const [secondKey] = mockBuyRecharge.mock.calls[1].slice(1)
  expect(secondKey).not.toBe(firstKey)
})

it('reuses the key when the same intent is retried', async () => { /* same key on a retry after a network error */ })

it('never sends a circle code', async () => {
  expect(mockBuyRecharge.mock.calls[0][0]).not.toHaveProperty('circleCode')
})
```

The key-rotation tests are the ones that matter most: a corrected typo replaying the first intent would debit for the wrong number.

- [ ] **Step 2: Run to verify they fail**

Run: `cd web && npx vitest run src/features/customer/RechargePage.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `RechargePage`**

Operators from `useQuery(fetchOperators)` filtered to `service`. The number field's label is the selected operator's `numberLabel` and never a word the screen picks — the five DTH brands name their identifier five different ways. Amount is a free-form rupee field; the quote refreshes on a debounce (250–500ms, implementer's choice) via `fetchQuote`.

Validation splits as the server's does: strict for a mobile number, loose for a DTH identifier where the brand is the authority.

Display truncates the 18-dp USDT string with `dp2` from `./wallet-adapter` — string slicing, never `Number()`.

Idempotency key lifecycle: held per intent in a ref, rotated when operator, number or amount changes and when a purchase resolves. Copy the `keyFor` / `rotateKey` shape from `GiftCardsPage.tsx:118-133`, keyed on `${operatorCode}:${number}:${amountInr}`.

- [ ] **Step 4: Run to verify they pass**

Run: `cd web && npx vitest run src/features/customer/RechargePage.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/features/customer/RechargePage.tsx web/src/features/customer/RechargePage.test.tsx
git commit -m "feat(web): a real mobile and dth recharge screen"
```

---

## Task 7: The receipt

**Files:**
- Modify: `web/src/features/customer/RechargePage.tsx` (the post-payment step)
- Test: `web/src/features/customer/RechargePage.test.tsx`

**Interfaces:**
- Consumes: `fetchRecharge`, `TERMINAL_STATUSES` from Task 5.
- Produces: nothing new. Whether this is a route or a step inside the screen is the implementer's call (spec, What is left to the builder).

- [ ] **Step 1: Write the failing tests**

```tsx
it('names the held funds while the recharge is pending', async () => {
  mockFetchRecharge.mockResolvedValue(order({ status: 'PENDING' }))
  expect(await screen.findByText(/3\.27 USDT is held/i)).toBeInTheDocument()
  expect(screen.getByText(/few minutes/i)).toBeInTheDocument()
})

it('lets the customer leave while it is still pending', async () => {
  expect(await screen.findByRole('link', { name: /my recharges/i })).toBeInTheDocument()
})

it('stops polling once the order is terminal', async () => {
  mockFetchRecharge.mockResolvedValue(order({ status: 'COMPLETED' }))
  await screen.findByText(/successful/i)
  const callsAfterTerminal = mockFetchRecharge.mock.calls.length
  await advanceTimers(10_000)
  expect(mockFetchRecharge.mock.calls.length).toBe(callsAfterTerminal)
})

it('shows the operator reference on success', async () => { /* operatorRef rendered */ })

it('states the refund on failure and never the vendor opid', async () => {
  mockFetchRecharge.mockResolvedValue(order({ status: 'FAILED', errorCode: 'OPERATOR_REJECTED' }))
  expect(await screen.findByText(/refunded/i)).toBeInTheDocument()
  expect(screen.queryByText(/Low Balance|Invalid IP/)).not.toBeInTheDocument()
})

it('shows a not-found state rather than polling forever', async () => {
  mockFetchRecharge.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'That recharge does not exist.'))
  expect(await screen.findByText(/does not exist/i)).toBeInTheDocument()
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd web && npx vitest run src/features/customer/RechargePage.test.tsx -t receipt`
Expected: FAIL.

- [ ] **Step 3: Implement the receipt**

`useQuery` on `fetchRecharge(orderId)` with `refetchInterval` returning `3000` while the status is outside `TERMINAL_STATUSES` and `false` once inside — the same shape as `GiftCardsPage.tsx:200-214`, at 3 seconds rather than 2 because this wait runs to minutes.

Not a blocking modal. The spec's reasoning: a modal over a multi-minute wait reads as a hang, and the worst outcome available is a customer who believes it broke and recharges again. Held USDT is named as held, with a link out to the history screen.

Failure renders `errorCode` only. The vendor's `opid` can name our float or our IP and the server already withholds it; the screen must not reintroduce the idea.

- [ ] **Step 4: Run to verify they pass**

Run: `cd web && npx vitest run src/features/customer/RechargePage.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/features/customer/RechargePage.tsx web/src/features/customer/RechargePage.test.tsx
git commit -m "feat(web): a polling recharge receipt that names held funds"
```

---

## Task 8: The history screen

**Files:**
- Create: `web/src/features/customer/RechargeHistoryPage.tsx`
- Test: `web/src/features/customer/RechargeHistoryPage.test.tsx`

**Interfaces:**
- Consumes: `fetchMyRecharges`, `RechargeOrder` from Task 5.
- Produces: `export function RechargeHistoryPage()` — Task 9 routes it.

- [ ] **Step 1: Write the failing tests**

```tsx
it('lists the customer\'s recharges newest first', async () => { /* order of rendered rows */ })
it('shows a pending recharge as held, not as spent', async () => { /* status PENDING row */ })
it('renders an empty state when there are none', async () => { /* [] */ })
it('shows the operator reference on a completed row', async () => { /* operatorRef */ })
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd web && npx vitest run src/features/customer/RechargeHistoryPage.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `RechargeHistoryPage`**

A `useQuery(fetchMyRecharges)` list, newest first as the server already orders it. Its own screen rather than folded into wallet activity: that feed is built from ledger journals and a pending recharge writes no journal, so it would be invisible there during exactly the window a customer most wants to look it up.

- [ ] **Step 4: Run to verify they pass**

Run: `cd web && npx vitest run src/features/customer/RechargeHistoryPage.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/features/customer/RechargeHistoryPage.tsx web/src/features/customer/RechargeHistoryPage.test.tsx
git commit -m "feat(web): a recharge history screen"
```

---

## Task 9: Routing, and retiring the mock for two tiles

**Files:**
- Modify: `web/src/App.tsx:183-186` (the four utility routes)
- Modify: `web/src/features/customer/pages.tsx:208+` (`UtilitiesHub` tiles)
- Modify: `web/src/features/customer/ops-pages.tsx:1288` (`UtilityFlow` — narrow its remit)
- Test: `web/src/features/customer/recharge-route.test.tsx`

**Interfaces:**
- Consumes: `RechargePage` (Task 6), `RechargeHistoryPage` (Task 8).
- Produces: the live routes.

- [ ] **Step 1: Write the failing route test**

Go through the router, not the component — `gift-cards-route.test.tsx` exists because a screen tested by direct mount passed throughout while the route served a mock nothing noticed.

```tsx
it('serves the real recharge screen at /customer/utilities/mobile-recharge', async () => {
  // operator picker from the server is present; the Demo badge is not
  expect(await screen.findByRole('button', { name: /BSNL Top-up/ })).toBeInTheDocument()
  expect(screen.queryByText(/Demo/i)).not.toBeInTheDocument()
})

it('serves the real DTH screen at /customer/utilities/dth', async () => { /* ... */ })

it('serves the history screen at /customer/utilities/recharges', async () => { /* ... */ })

it('keeps electricity on the demo mock', async () => {
  // /customer/utilities/electricity still renders UtilityFlow with its Demo badge
  expect(await screen.findByText(/Demo/i)).toBeInTheDocument()
})
```

The last test pins the scope boundary: PRD §3 keeps electricity and bill payment out of v1, and the 2026-11-28 exception permits them only as client-side mock.

- [ ] **Step 2: Run to verify they fail**

Run: `cd web && npx vitest run src/features/customer/recharge-route.test.tsx`
Expected: FAIL — the routes still render `UtilityFlow`.

- [ ] **Step 3: Repoint the routes**

`mobile-recharge` → `<RechargePage service="MOBILE" />`, `dth` → `<RechargePage service="DTH" />`, and add `recharges` → `<RechargeHistoryPage />`. `electricity` and `bill-payment` keep `UtilityFlow` unchanged.

- [ ] **Step 4: Narrow `UtilityFlow` and the hub**

`UtilityFlow`'s `service` prop no longer takes `MOBILE` or `DTH`; its four hardcoded operator buttons and its `parseFloat(amount) / 91.5` were the drift this work exists to remove, and they must not survive for the mobile path. Leave its subtitle honest for the tiles it still serves.

In `UtilitiesHub`, the "Mobile Recharge" and "DTH / Cable TV" tiles navigate to their routes instead of opening the demo modal. The hub's own Demo badge stays — most of what it lists is still mock — but these two tiles must not sit behind it.

- [ ] **Step 5: Run the whole web suite**

Run: `cd web && npm test`
Expected: PASS. Existing `UtilityFlow` tests that assumed a mobile path may need their service prop changed; update rather than delete them.

- [ ] **Step 6: Typecheck**

Run: `cd web && npm run typecheck`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add web/src/App.tsx web/src/features/customer/pages.tsx web/src/features/customer/ops-pages.tsx web/src/features/customer/recharge-route.test.tsx
git commit -m "feat(web): route mobile and dth recharge at the real backend"
```

---

## Task 10: Documentation

**Files:**
- Modify: `docs/MANUAL-TESTING.md`
- Modify: `docs/DEPENDENCIES.md:322` (gate 5.4.4)

**Interfaces:** none.

- [ ] **Step 1: Add a recharge walkthrough to `MANUAL-TESTING.md`**

It has no recharge section. Cover: granting `UTILITY`, the sandbox outcome digits (`0-6` success, `7` pending-then-failure, `8` pending-then-success, `9` failure), that pending takes **minutes**, and the reconciliation query for zero-commission settlements.

- [ ] **Step 2: Update gate 5.4.4**

The A1Topup half changes: a working sandbox token exists and lives in `api/.env`. What remains for live is the egress IP whitelisted and the token in the hosting secret manager. The Rooter half is untouched.

- [ ] **Step 3: Commit**

```bash
git add docs/MANUAL-TESTING.md docs/DEPENDENCIES.md
git commit -m "docs(recharge): manual testing notes and the narrowed a1topup gate"
```

---

## Verification

- [ ] `cd api && npx jest src/recharge` — all green.
- [ ] `cd api && A1TOPUP_TOKEN=... npx jest src/recharge/a1topup.sandbox.spec.ts` — green against the real sandbox.
- [ ] `cd web && npm test && npm run typecheck` — green.
- [ ] One recharge placed end to end through the running app against the sandbox, settling to `COMPLETED` with `provider_cost_inr` null and the customer's `LOCKED` back to zero.
