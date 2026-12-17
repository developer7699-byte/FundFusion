# Sell and Withdraw Proof — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make a sell order completable in the browser, and prove sell-then-withdraw end to end — in tests, then on BSC testnet with test USDT returning to the client's own MetaMask wallet.

**Architecture:** One missing UI control (the merchant's sell-side UTR submission) plus two e2e specs against real PostgreSQL, then a recorded manual pass over the real screens. No new services, no new routes — `POST /p2p/orders/:id/utr` and `POST /v1/wallet/withdrawals` both exist and work; only a screen and two tests are owed.

**Tech Stack:** NestJS + Drizzle + PostgreSQL 16 · Jest e2e via supertest · Vite + React + TanStack Query · Vitest + Testing Library

**Spec:** [`docs/superpowers/specs/2026-12-15-mainnet-rehearsal-and-flow-coverage-design.md`](../specs/2026-12-15-mainnet-rehearsal-and-flow-coverage-design.md)

**Scope:** This plan covers strand B (spec §7.2, §7.2.1) and the testnet proof (spec §7.3). Strand A (mainnet plumbing, spec §7.1) and strand C (deployment, spec §7.5) are separate subsystems and get their own plans — each ships independently of this one.

## Global Constraints

- The ledger is the only truth. No code writes a balance column; every movement is a balanced journal (PRD §5, `CLAUDE.md`).
- Money crosses the application boundary as **strings**. A JavaScript `number` never holds money. USDT is `NUMERIC(38,18)`, INR is `NUMERIC(20,2)` (PRD §5.1).
- Money mutations require an `Idempotency-Key` header. `POST /p2p/orders`, `POST /p2p/orders/:id/confirm` and `POST /v1/wallet/withdrawals` all require it; `POST /p2p/orders/:id/utr` does **not** (a UTR moves no money — PRD §6.8, "evidence, not authority").
- Never mock PostgreSQL in a ledger or matching test (PRD §13.4).
- Commit messages: one line, conventional-commit shaped, **no `Co-Authored-By` trailer** (`CLAUDE.md`).
- The settlement split is exact: 100 USDT at ₹97 → 97.00 USDT to the merchant, 3.00 USDT to platform revenue (PRD §15.1).
- **No INR journal exists.** The merchant's ₹9,700 bank transfer posts no ledger movement (PRD §6.3). Assert rupees on the order row and the payee instruction, never on `ledger_entry`.

## Review Focus

Five conditions the spec implies that no task's happy path exercises. Each has its test assigned to the task owning the code.

1. **A merchant submitting a UTR on an order assigned to a different desk** — must refuse, not record. IDOR on a money-evidence route. → Task 3.
2. **A UTR submitted twice**, the second after the order already reads `PAYMENT_SUBMITTED` — must refuse rather than overwrite the first reference. → Task 3.
3. **The customer submitting the UTR on a SELL** — they are the receiver, not the payer; the route must refuse whichever party is wrong for the side. → Task 3.
4. **An empty or whitespace-only UTR** — must be refused at validation, because a blank reference is evidence of nothing and the dispute queue reads it. → Task 3.
5. **A withdrawal for the exact settled balance, with a non-zero fee** — `amount + fee` exceeds the balance even though `amount` does not. Must refuse, and must not leave funds locked. → Task 2.

---

## File Structure

| File | Responsibility |
|---|---|
| `web/src/features/merchant/MerchantOrderDetailPage.tsx` (modify, `:324`) | Replace the "not available on this screen yet" stub with the UTR form and its mutation |
| `web/src/features/merchant/merchant-orders.test.tsx` (modify) | Cover the sell-side UTR control |
| `api/test/wallet-v1.e2e-spec.ts` (modify) | Add the withdrawal success path and the fee-boundary refusal to the wallet HTTP surface |
| `api/test/sell-to-withdraw.e2e-spec.ts` (create) | The journey: sell → settlement → withdraw, plus the four UTR refusals |
| `docs/MANUAL-TESTING-SELL-AND-WITHDRAW.md` (create) | The recorded testnet pass |

**Note on the spec's file name.** Spec §7.3 calls the record `MANUAL-TESTING-MAINNET.md`. Since the pass it describes now runs on testnet, this plan names it `MANUAL-TESTING-SELL-AND-WITHDRAW.md`. The mainnet confirmation (spec §7.6) gets its own record in the strand A plan.

**Note on CI coverage.** `wallet-v1.e2e-spec.ts` is wrapped in `isChainConfigured() ? describe : describe.skip` (`:22`), so everything in it is skipped in CI, which runs with no seed. `sell-to-withdraw.e2e-spec.ts` is deliberately **not** gated — it needs no chain, so it is the spec that actually guards a successful withdrawal on every push. Task 2 covers the route in isolation for a developer who has a seed; Task 3 is the one CI runs.

---

### Task 1: The merchant's sell-side UTR control

Spec §7.2.1. The only missing *feature* in the plan — everything else is a test.

**Files:**
- Modify: `web/src/features/merchant/MerchantOrderDetailPage.tsx:324-328`
- Test: `web/src/features/merchant/merchant-orders.test.tsx`

**Interfaces:**
- Consumes: `submitUtr(id: string, utr: string): Promise<OrderDetail>` from `../customer/orders-adapter` (`orders-adapter.ts:83`) — already exported, role-agnostic, takes no Idempotency-Key. From the test file as it stands: the `order()` factory, `engine()`, `detail()` and the module-level `calls()` filter — **do not declare a local `calls`, it shadows that helper**. `ApiError`'s constructor is `(status, code, message, body?)`. `merchantAction(order): MerchantAction` already returns `'SUBMIT_UTR'` for `status === 'ACCEPTED' && side === 'SELL'` (`merchant-actions.ts:19`) — do not change it.
- Produces: nothing other tasks consume. The page already renders the payee instruction at `:140-144` and already holds `copiedAmount` / `copiedUtr` state — reuse them, do not add a second copy affordance.

- [ ] **Step 1: Write the failing tests**

In `merchant-orders.test.tsx`, using the existing `order()` factory, `engine()` helper and `detail()` renderer already in that file:

```tsx
it('offers the UTR form to the paying merchant on an accepted sell', async () => {
  engine(order({ status: 'ACCEPTED', side: 'SELL', utr: null }))
  detail()
  expect(await screen.findByLabelText(/UTR reference/i)).toBeInTheDocument()
  expect(screen.queryByText(/not available on this screen yet/i)).not.toBeInTheDocument()
})

it('submits the UTR the merchant types', async () => {
  engine(order({ status: 'ACCEPTED', side: 'SELL', utr: null }))
  detail()
  await userEvent.type(await screen.findByLabelText(/UTR reference/i), '429104829104')
  await userEvent.click(screen.getByRole('button', { name: /submit utr/i }))

  await waitFor(() =>
    expect(calls((p, i) => p === '/p2p/orders/o1/utr' && i?.method === 'POST')).toHaveLength(1),
  )
  const [, init] = calls((p) => p === '/p2p/orders/o1/utr')[0]
  expect(JSON.parse(String((init as RequestInit).body))).toEqual({ utr: '429104829104' })
})

it('offers no UTR form to the receiving merchant on a buy', async () => {
  engine(order({ status: 'PAYMENT_SUBMITTED', side: 'BUY' }))
  detail()
  await screen.findByRole('button', { name: /verify bank receipt/i })
  expect(screen.queryByLabelText(/UTR reference/i)).not.toBeInTheDocument()
})

it('reports a failed UTR submission without clearing what was typed', async () => {
  engine(order({ status: 'ACCEPTED', side: 'SELL', utr: null }), (path) =>
    path === '/p2p/orders/o1/utr'
      ? Promise.reject(
          new ApiError(409, 'ORDER_NOT_AWAITING_PAYMENT', 'Order is not awaiting payment'),
        )
      : undefined,
  )
  detail()
  await userEvent.type(await screen.findByLabelText(/UTR reference/i), '429104829104')
  await userEvent.click(screen.getByRole('button', { name: /submit utr/i }))

  expect(await screen.findByRole('alert')).toHaveTextContent(/not awaiting payment/i)
  expect(screen.getByLabelText(/UTR reference/i)).toHaveValue('429104829104')
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/features/merchant/merchant-orders.test.tsx --workspace web`
Expected: FAIL — no element labelled "UTR", and the stub text is still present.

- [ ] **Step 3: Replace the stub at `MerchantOrderDetailPage.tsx:324`**

Replace the `action === 'SUBMIT_UTR'` notice with a form carrying: a text input **labelled exactly "UTR reference"** and bound to new `utrInput` state, a submit button reading "Submit UTR", and a `useMutation` calling `submitUtr(id, utrInput)`. The label text is what the tests query on, and the page already renders a "Copy UTR" button on other branches — an imprecise label matches both.

Follow the customer's mutation at `ops-pages.tsx:280-289` for structure — `onMutate: clearNotices`, `onSuccess` sets the done notice, clears the input and calls `settle()`, `onError: fail`. The page's existing `fail` helper already renders into the `role="alert"` block at `:305`, which is why Step 1 asserts on that role. On error the input keeps its value: only `onSuccess` clears it.

Disable the button while `utrMut.isPending` or the trimmed input is empty. Do not add an `Idempotency-Key` — the route does not take one.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/features/merchant/merchant-orders.test.tsx --workspace web`
Expected: PASS, 4 new tests.

- [ ] **Step 5: Run the full web suite and typecheck**

Run: `npm run test --workspace web && npm run typecheck:web`
Expected: PASS, no regressions.

- [ ] **Step 6: Commit**

```bash
git add web/src/features/merchant/MerchantOrderDetailPage.tsx web/src/features/merchant/merchant-orders.test.tsx
git commit -m "feat(p2p): the paying merchant can submit a sell-side UTR"
```

---

### Task 2: The withdrawal success path over HTTP

Spec §7.2 item 1. `wallet-v1.e2e-spec.ts` currently exercises only the five refusals of `POST /v1/wallet/withdrawals`.

**Files:**
- Modify: `api/test/wallet-v1.e2e-spec.ts` (append cases before the existing seed-exposure test at `:271`)

**Interfaces:**
- Consumes: the spec's existing `freshCode()` (`:46`), `data<T>()` (`:10`), `pool`, `token`, `userId`, and `DESTINATION = '0x570ec515914CC54da8Ebc50c6AC69f0330727455'` (`:29`). `ApiError` is not used here; note that its constructor is `(status, code, message, body?)` if you reach for it elsewhere.
- Produces: nothing other tasks consume.

**Ordering note.** Jest runs cases in file order and this suite shares one app and one user. The existing `refuses a withdrawal larger than the balance` case (`:260`) depends on a zero balance, so **the funding and success cases go after it.** The cooldown was already lifted by `:244`.

- [ ] **Step 1: Write the failing tests**

```ts
/** Funding is a balanced journal: PRD §5 rule 1 forbids writing a balance. */
async function fundSelf(amount: string) {
  const account = await pool.query(
    `SELECT wa.id FROM wallet_account wa
       JOIN wallet w ON w.id = wa.wallet_id
      WHERE w.user_id = $1`,
    [userId],
  );
  const accountId = (account.rows[0] as { id: string }).id;
  const tx = await pool.query(
    `INSERT INTO ledger_transaction (reference, memo, idempotency, fingerprint)
     VALUES (gen_random_uuid()::text, 'opening balance', $1, $1) RETURNING id`,
    [`fund-wallet-${amount}`],
  );
  await pool.query(
    `INSERT INTO ledger_entry (transaction_id, account_id, account_type, direction, amount, asset_symbol)
     VALUES ($1, $2, 'AVAILABLE', 'CREDIT', $3, 'USDT'),
            ($1, NULL, 'EXTERNAL', 'DEBIT', $3, 'USDT')`,
    [(tx.rows[0] as { id: string }).id, accountId, amount],
  );
}

it('completes a withdrawal and locks the funds against it', async () => {
  await fundSelf('50');

  const res = await request(http)
    .post('/api/v1/wallet/withdrawals')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', 'w-success')
    .send({ address: DESTINATION, amount: '20', code: await freshCode() })
    .expect(201);

  const body = data<{ id: string; status: string }>(res);
  expect(body.status).toBe('APPROVED');

  const summary = await request(http)
    .get('/api/v1/wallet/summary')
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  const totals = data<{ available: string; locked: string }>(summary);
  expect(totals.locked).toBe('20.000000000000000000');
  expect(totals.available).toBe('30.000000000000000000');
});

it('returns the same withdrawal when the key is replayed', async () => {
  const res = await request(http)
    .post('/api/v1/wallet/withdrawals')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', 'w-success')
    .send({ address: DESTINATION, amount: '20', code: await freshCode() })
    .expect(201);

  expect(data<{ status: string }>(res).status).toBe('APPROVED');

  const summary = await request(http)
    .get('/api/v1/wallet/summary')
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(data<{ locked: string }>(summary).locked).toBe(
    '20.000000000000000000',
  );
});

/** Review Focus #5: `amount` fits the balance, `amount + fee` does not. */
it('refuses a withdrawal the fee pushes past the balance, and locks nothing', async () => {
  await request(http)
    .put('/api/v1/admin/settings/withdrawal.feeUsdt')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ value: '1' })
    .expect(200);

  await request(http)
    .post('/api/v1/wallet/withdrawals')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', 'w-fee-edge')
    .send({ address: DESTINATION, amount: '30', code: await freshCode() })
    .expect(400);

  const summary = await request(http)
    .get('/api/v1/wallet/summary')
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(data<{ locked: string }>(summary).locked).toBe(
    '20.000000000000000000',
  );
});
```

The fee case needs an admin. Add a `SUPER_ADMIN` party in `beforeAll` using the same two-step registration already in this file, then the `user_role` insert copied from `p2p.e2e-spec.ts:61-65`, and hold its token in a new `adminToken`. Restore `withdrawal.feeUsdt` to `'0'` at the end of the fee case so later additions to the file are unaffected.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx jest --config ./test/jest-e2e.json wallet-v1 -t 'completes a withdrawal'` from `api/`
Expected: FAIL — or SKIP. **If the whole suite skips, `BSC_HD_SEED` is not set in `api/.env`; set it before continuing, or this task proves nothing.**

- [ ] **Step 3: No implementation**

The route, the service and the journal already exist and are covered by `withdrawal.service.spec.ts`. If any assertion fails, the defect is real — stop and report it rather than adjusting the assertion to match.

- [ ] **Step 4: Run the whole wallet suite**

Run: `npx jest --config ./test/jest-e2e.json wallet-v1` from `api/`
Expected: PASS, including the pre-existing refusals.

- [ ] **Step 5: Commit**

```bash
git add api/test/wallet-v1.e2e-spec.ts
git commit -m "test(wallet): a withdrawal that succeeds over http, and the fee boundary"
```

---

### Task 3: The sell-to-withdraw journey

Spec §7.2 item 2. The only spec in the plan that CI runs, and the only one that crosses settlement into withdrawal.

**Files:**
- Create: `api/test/sell-to-withdraw.e2e-spec.ts`

**Interfaces:**
- Consumes: copy the fixture helpers from `p2p.e2e-spec.ts` — `signUp` (`:86`), `becomeMerchant` (`:112`), `fund` (`:128`), `asUser` (`:156`), `addBankMethod` (`:165`), and the `Party` type. Reuse their shapes verbatim rather than inventing new ones; the `TRUNCATE` list at `p2p.e2e-spec.ts:39-45` must be copied too, with `withdrawal, withdrawal_address` already in it.
- Produces: nothing other tasks consume.

**Not chain-gated.** Do not wrap this file in `isChainConfigured()`. Requesting a withdrawal locks funds in the ledger and never touches an RPC — `wallet-v1.controller.ts:158` calls `withdrawals.request(...)` directly, and only the deposit-address routes go through the `wallets()` guard. Broadcasting is `PayoutService`, which this spec does not reach.

- [ ] **Step 1: Write the failing journey test**

A customer with a payee method sells 100 USDT at the quoted rate; the merchant accepts, submits a UTR, the customer confirms; then the customer withdraws from the settled proceeds.

```ts
it('settles a sell and lets the merchant withdraw the proceeds', async () => {
  const quote = data<{ id: string }>(
    await asUser(customer, 'post', '/api/v1/p2p/quotes')
      .send({ side: 'SELL', usdtAmount: '100' })
      .expect(201),
  );

  const order = data<{ id: string }>(
    await asUser(customer, 'post', '/api/v1/p2p/orders')
      .set('Idempotency-Key', 'journey-order')
      .send({ quoteId: quote.id, paymentMethodId: payeeMethodId })
      .expect(201),
  );

  await asUser(merchant, 'post', `/api/v1/p2p/orders/${order.id}/accept`)
    .set('Idempotency-Key', 'journey-accept')
    .send({})
    .expect(201);

  await asUser(merchant, 'post', `/api/v1/p2p/orders/${order.id}/utr`)
    .send({ utr: 'UTR-JOURNEY-0001' })
    .expect(201);

  await asUser(customer, 'post', `/api/v1/p2p/orders/${order.id}/confirm`)
    .set('Idempotency-Key', 'journey-settle')
    .expect(201);

  // PRD §15.1, exactly. No INR leg exists (PRD §6.3).
  const revenue = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN direction='CREDIT' THEN amount ELSE -amount END),0)::text AS v
       FROM ledger_entry WHERE account_type = 'REVENUE'`,
  );
  expect((revenue.rows[0] as { v: string }).v).toBe('3.000000000000000000');

  // The ₹ side is on the order row, never in a journal.
  const settled = data<{ status: string; inrAmount: string }>(
    await asUser(customer, 'get', `/api/v1/p2p/orders/${order.id}`).expect(200),
  );
  expect(settled.status).toBe('COMPLETED');
  expect(settled.inrAmount).toBe('9700.00');

  // The merchant's 97.00 is real money: they withdraw it.
  await asUser(merchant, 'post', '/api/v1/wallet/allowlist')
    .send({ address: METAMASK, code: freshCode(merchant), label: 'metamask' })
    .expect(201);
  await pool.query(
    `UPDATE withdrawal_address SET usable_from = now() - interval '1 hour'`,
  );

  const withdrawal = data<{ status: string }>(
    await asUser(merchant, 'post', '/api/v1/wallet/withdrawals')
      .set('Idempotency-Key', 'journey-withdraw')
      .send({ address: METAMASK, amount: '97', code: freshCode(merchant) })
      .expect(201),
  );
  expect(withdrawal.status).toBe('APPROVED');
});
```

`METAMASK` is any checksummed address constant. `freshCode(party)` clears `mfa_last_counter` for that user and returns a code, exactly as `wallet-v1.e2e-spec.ts:46` does — generalised to take a party.

The merchant starts with 1000 USDT from `fund`, so assert the withdrawal against the settled total rather than a bare balance: read `GET /api/v1/wallet/summary` before and after settlement and assert the available balance rose by exactly `97.000000000000000000`.

- [ ] **Step 2: Write the four UTR refusals**

Review Focus 1–4. Each needs its own order, so add a `freshSellOrder(): Promise<string>` helper returning an order id already in `ACCEPTED`.

```ts
it('refuses a UTR from a desk the order was not assigned to', async () => {
  const id = await freshSellOrder();
  await asUser(other, 'post', `/api/v1/p2p/orders/${id}/utr`)
    .send({ utr: 'UTR-NOT-YOURS' })
    .expect(403);
});

it('refuses the customer submitting the UTR on a sell', async () => {
  const id = await freshSellOrder();
  await asUser(customer, 'post', `/api/v1/p2p/orders/${id}/utr`)
    .send({ utr: 'UTR-WRONG-PARTY' })
    .expect(403);
});

it('refuses a second UTR once one is already recorded', async () => {
  const id = await freshSellOrder();
  await asUser(merchant, 'post', `/api/v1/p2p/orders/${id}/utr`)
    .send({ utr: 'UTR-FIRST' })
    .expect(201);
  await asUser(merchant, 'post', `/api/v1/p2p/orders/${id}/utr`)
    .send({ utr: 'UTR-SECOND' })
    .expect(409);

  const detail = data<{ utr: string }>(
    await asUser(merchant, 'get', `/api/v1/p2p/orders/${id}`).expect(200),
  );
  expect(detail.utr).toBe('UTR-FIRST');
});

it('refuses a blank UTR', async () => {
  const id = await freshSellOrder();
  await asUser(merchant, 'post', `/api/v1/p2p/orders/${id}/utr`)
    .send({ utr: '   ' })
    .expect(400);
});
```

- [ ] **Step 3: Run the spec to see which assertions hold**

Run: `npx jest --config ./test/jest-e2e.json sell-to-withdraw` from `api/`
Expected: the journey passes (the same path `p2p.e2e-spec.ts:380` already proves). **The four refusals are assertions about behaviour this plan has not verified** — the status codes above are what PRD §6.8 and §9.3 imply, not what has been read out of `settlement.service.ts`.

For each refusal that fails: read `settlement.submitUtr` and decide which is wrong, the expectation or the code. A wrong expectation is corrected here. **Missing authorisation or missing validation is a real defect — fix it in `settlement.service.ts` or `p2p.dto.ts`, and say so in the commit.** Do not relax an assertion to make a refusal pass.

- [ ] **Step 4: Run the whole e2e suite**

Run: `npm run test:e2e --workspace api`
Expected: PASS, with no regression in `p2p.e2e-spec.ts` or `disputes.e2e-spec.ts`.

- [ ] **Step 5: Commit**

```bash
git add api/test/sell-to-withdraw.e2e-spec.ts
git commit -m "test(p2p): a sell settles and its proceeds withdraw"
```

If Step 3 required a source fix, commit that separately first, e.g. `fix(p2p): refuse a utr from a desk the order is not assigned to`.

---

### Task 4: The recorded testnet pass

Spec §7.3. The deliverable that answers the original request. Needs Task 1 merged, a funded gas wallet, and the client's MetaMask address.

**Files:**
- Create: `docs/MANUAL-TESTING-SELL-AND-WITHDRAW.md`

**Interfaces:**
- Consumes: Task 1's UTR control. Nothing else in this plan.
- Produces: the record itself. The strand A plan's mainnet confirmation appends its own run to the same document's pattern, not to this file.

**Preconditions, both of which fail silently if skipped:**

1. **The hot wallet must hold the test USDT.** Payouts broadcast from the hot wallet, never a deposit address. A sweep fires only once an address holds `wallet.sweepThresholdUsdt`, so either deposit above that threshold or lower the setting first. Skipping this leaves the withdrawal `APPROVED` with nothing to send.
2. **The gas wallet needs tBNB.** It pays for every sweep and tops up the hot wallet. Running dry halts sweeping while nothing errors (PRD §13.3).

- [ ] **Step 1: Set the address cooldown to zero**

```bash
curl -X PUT $API/v1/admin/settings/withdrawal.addressCooldownHours \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"value": 0}'
```

`min` is 0 (`platform-settings.ts:195`), so this is in-bounds and audited — which a direct `UPDATE` is not. The 24-hour behaviour stays proven by `allowlist.service.spec.ts`.

- [ ] **Step 2: Run the pass in the browser, recording every transaction hash**

Both terminals up (`npm run dev:api`, `npm run dev:web`), watcher running, two browser profiles so the customer and the merchant are signed in at once.

1. Deposit test USDT from MetaMask to the customer's deposit address. Confirm it credits and the UI leaves **Pending**.
2. Confirm it swept — the deposit address reads 0, the hot wallet holds the balance.
3. Customer sells 100 USDT: quote, pick the payee method, confirm.
4. Merchant accepts from the available-orders screen.
5. **Merchant submits the UTR** — the control Task 1 built. Record that the order moves to `PAYMENT_SUBMITTED`.
6. Customer confirms receipt. Record the 97.00 / 3.00 split.
7. **Customer withdraws to their MetaMask address.** Allowlist it, submit a fresh authenticator code, record the payout hash, and confirm arrival in MetaMask.
8. **Merchant withdraws their settled proceeds the same way.** Record the hash and the arrival.
9. Reconcile: `npx jest --config ./test/jest-e2e.json` is not the check — run the reconciliation service and record ledger, on-chain and drift.

- [ ] **Step 3: Write the record**

Follow `docs/MANUAL-TESTING-M3.md` exactly: a prerequisites table, the steps, a **Recorded run — 2026-12-15** table of token / addresses / every transaction hash / result, and a "what this does not prove" section. State plainly that this ran on testnet and that the mainnet confirmation is separate.

- [ ] **Step 4: Restore the cooldown**

```bash
curl -X PUT $API/v1/admin/settings/withdrawal.addressCooldownHours \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"value": 24}'
```

Leaving it at 0 removes one of PRD §8.4's three controls. Confirm the restore in the audit log, and record that the pass ran with it at 0.

- [ ] **Step 5: Run the whole gate**

Run: `npm run lint && npm run typecheck && npm test && npm run test:e2e --workspace api && npm run build`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add docs/MANUAL-TESTING-SELL-AND-WITHDRAW.md
git commit -m "docs(p2p): the recorded testnet sell and withdrawal pass"
```

---

## Not in this plan

- **Strand A — mainnet plumbing** (spec §7.1). Testnet is hardcoded in three layers across 16 production sites. Its own plan.
- **Strand C — deployment** (spec §7.5). Railway, Neon, Cloudflare Pages, an API `Dockerfile`. Its own plan.
- **Platform revenue withdrawal** (spec §11). No admin `WITHDRAW` grant, no route. Needs its own round before it has a design.
