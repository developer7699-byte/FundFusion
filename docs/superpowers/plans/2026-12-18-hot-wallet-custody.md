# Hot Wallet Custody and Float Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the real hot and gas wallet balances on the admin wallets screen, and credit USDT sent into the hot wallet to a `TREASURY` ledger bucket automatically so reconciliation stays clean.

**Architecture:** A new `TREASURY` ledger account type holds platform-owned USDT with no `accountId`, the way `REVENUE` already does. `DepositWatcherService` gains the hot wallet address from its config (never from `wallet_address`) and routes each transfer log three ways: user deposit, sweep-to-hot (skipped), or outside-to-hot (a float top-up journal). A new `CustodyReadService` reads the four balances plus `ReconciliationService.check()` behind a SUPER_ADMIN route, and `AdminWalletsPage` renders them in place of the hardcoded demo vaults.

**Tech Stack:** NestJS, Drizzle ORM, PostgreSQL, viem, Jest (api) · React, TanStack Query, Vitest, Testing Library (web)

**Spec:** [`docs/superpowers/specs/2026-12-18-hot-wallet-custody-and-float-design.md`](../specs/2026-12-18-hot-wallet-custody-and-float-design.md)

## Global Constraints

- Money crosses the boundary as **strings**, computed with `Decimal`. A JavaScript `number` never holds money (PRD §5.1).
- USDT is `NUMERIC(38,18)`. Use `usdt()` / `usdtString()` from `api/src/money/money.ts`.
- **Never mock PostgreSQL in a ledger test** (PRD §5 rule 4). Use `makeTestDb()` from `api/src/ledger/test-db.ts`.
- No balance column is ever written. Every movement is a balanced journal.
- **The hot wallet gets no `wallet_address` row.** `SweepService.depositAddresses()` would sweep it into itself with a key derived off the wrong path, and `ReconciliationService.onChainCustody()` would count it twice.
- `DepositWatcherService.assertNoUnscannedHoldings()` is **not** extended to the hot wallet. A fresh environment holding pre-existing float must start, not refuse.
- Commit messages: one line, conventional-commit shaped, no `Co-Authored-By` trailer (CLAUDE.md).
- API tests: `cd api && npx jest <path>`. E2E: `cd api && npm run test:e2e`. Web tests: `cd web && npx vitest run <path>`.

## Review Focus

- **Address case.** `hotAccount().address` is EIP-55 checksummed; a `TransferLog.to` may arrive in any case. Every comparison lowercases both sides, or top-ups are silently missed. — Task 2.
- **Two top-ups in one transaction.** Same `txHash`, different `logIndex`, two journals. The idempotency key must carry both. — Task 2.
- **Chain not configured.** `USDT_CONTRACT_ADDRESS` empty is the normal CI state. The route answers `configured: false` and the screen says so; neither renders zeros. — Tasks 3 and 4.
- **The reconciliation read failing.** `check()` walks every deposit address over RPC. If it throws, the whole route fails and the screen shows `AdminLoadError` — chosen over a half-rendered panel whose drift figure is missing but whose balances look authoritative. — Tasks 3 and 4.
- **Gas wallet below the floor.** The operational reason this screen exists (PRD §8.3). The warning renders off `thresholds.gasFloorBnb`, not a constant. — Task 4.

---

### Task 1: The TREASURY ledger bucket

**Files:**
- Modify: `api/src/db/schema/enums.ts` (`ledgerAccountType`)
- Create: `api/drizzle/0029_*.sql` (drizzle-kit generates the name)
- Test: `api/src/ledger/posting.service.spec.ts`

**Interfaces:**
- Produces: `'TREASURY'` as a member of `ledgerAccountType`. Legs post with no `accountId`, like `'REVENUE'` and `'EXTERNAL'`.

- [ ] **Step 1: Write the failing test** in `api/src/ledger/posting.service.spec.ts`

```ts
it('posts platform float into TREASURY against EXTERNAL', async () => {
  await posting.post({
    idempotencyKey: 'treasury-topup:0xabc:0',
    memo: 'hot wallet top-up 0xabc',
    lines: [
      { accountType: 'TREASURY', direction: 'CREDIT', amount: '500', assetSymbol: 'USDT' },
      { accountType: 'EXTERNAL', direction: 'DEBIT', amount: '500', assetSymbol: 'USDT' },
    ],
  })

  const r = await t.pool.query<{ total: string }>(
    `SELECT COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END), 0)::text AS total
       FROM ledger_entry WHERE account_type = 'TREASURY'`,
  )
  expect(r.rows[0].total).toBe('500.000000000000000000')
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd api && npx jest src/ledger/posting.service.spec.ts -t 'TREASURY'`
Expected: FAIL — `invalid input value for enum ledger_account_type: "TREASURY"`

- [ ] **Step 3: Add `'TREASURY'` to `ledgerAccountType` in `api/src/db/schema/enums.ts`**

Place it after `'REVENUE'`. Extend the enum's existing comment with one line: `TREASURY` is USDT the platform owns and holds in the hot wallet, as against `REVENUE`, which is what it earned.

- [ ] **Step 4: Generate and apply the migration**

Run: `cd api && npm run db:generate && npm run db:migrate`
Then apply it to the test database the same way the suite expects.
Expected: a new `api/drizzle/0029_*.sql` containing `ALTER TYPE ... ADD VALUE 'TREASURY'`.

- [ ] **Step 5: Run the test and watch it pass**

Run: `cd api && npx jest src/ledger/posting.service.spec.ts`
Expected: PASS, whole file green.

- [ ] **Step 6: Commit**

```bash
git add api/src/db/schema/enums.ts api/drizzle api/src/ledger/posting.service.spec.ts
git commit -m "feat(ledger): add TREASURY account type for platform float"
```

---

### Task 2: The watcher credits hot wallet top-ups

**Files:**
- Modify: `api/src/chain/deposit-watcher.service.ts`
- Modify: `api/src/chain/chain.module.ts` (watcher factory)
- Test: `api/src/chain/deposit-watcher.service.spec.ts`
- Test: `api/src/chain/reconciliation.service.spec.ts`

**Interfaces:**
- Consumes: `'TREASURY'` from Task 1. `hotAccount(seedPhrase).address` from `api/src/chain/derivation.ts`.
- Produces: `WatcherConfig.hotWalletAddress: string`. Journals keyed `treasury-topup:${txHash}:${logIndex}`, memo `hot wallet top-up ${txHash}`.

- [ ] **Step 1: Write the failing tests** in `api/src/chain/deposit-watcher.service.spec.ts`

Add `hotWalletAddress: HOT` to the watcher built in the existing `beforeEach`, where `HOT` is a fresh constant address. New describe block:

```ts
describe('platform float into the hot wallet', () => {
  it('credits a transfer from outside to TREASURY', async () => {
    chain.logs = [transfer({ to: HOT, amount: '500' })]
    await watcher.scanOnce()
    expect(await treasuryTotal()).toBe('500.000000000000000000')
  })

  it('debits EXTERNAL, so the journal balances', async () => { /* EXTERNAL sum is -500 */ })

  it('ignores a sweep arriving from one of our own deposit addresses', async () => {
    chain.logs = [transfer({ from: depositAddress, to: HOT, amount: '500' })]
    await watcher.scanOnce()
    expect(await treasuryTotal()).toBe('0.000000000000000000')
  })

  it('matches the hot wallet whatever case the log carries', async () => {
    chain.logs = [transfer({ to: HOT.toUpperCase().replace('0X', '0x'), amount: '500' })]
    await watcher.scanOnce()
    expect(await treasuryTotal()).toBe('500.000000000000000000')
  })

  it('credits once when the same block is scanned twice', async () => { /* scanOnce, reset cursor, scanOnce; total still 500 */ })

  it('treats two top-ups in one transaction as two credits', async () => {
    chain.logs = [transfer({ to: HOT, amount: '500', logIndex: 0 }), transfer({ to: HOT, amount: '300', logIndex: 1 })]
    await watcher.scanOnce()
    expect(await treasuryTotal()).toBe('800.000000000000000000')
  })

  it('writes no deposit row and notifies nobody', async () => { /* deposit table empty, notification table empty */ })

  it('still credits a user deposit to AVAILABLE', async () => { /* the existing path, unchanged */ })
})
```

Add a `treasuryTotal()` helper beside `journalsFor()`, summing `ledger_entry` where `account_type = 'TREASURY'`.

- [ ] **Step 2: Run them and watch them fail**

Run: `cd api && npx jest src/chain/deposit-watcher.service.spec.ts -t 'platform float'`
Expected: FAIL — `hotWalletAddress` is not on `WatcherConfig`, and treasury totals are `0`.

- [ ] **Step 3: Add `hotWalletAddress: string` to `WatcherConfig` and route the logs in `scanOnce`**

Include the hot wallet in the `to`-address list given to `chain.transferLogs`. Build a lowercased `Set` of the deposit addresses once per scan and route each log:

| `to` | `from` | action |
|---|---|---|
| a deposit address | anything | existing `credit()` |
| the hot wallet | in the deposit set | skip |
| the hot wallet | anything else | `creditTreasury(log)` |

Compare every address lowercased. The cursor still advances after the credits, never before.

- [ ] **Step 4: Implement `private async creditTreasury(log: TransferLog): Promise<boolean>`**

One journal through `this.posting.post`: `TREASURY` CREDIT and `EXTERNAL` DEBIT for `log.amount`, no `accountId` on either leg, idempotency `treasury-topup:${txHash}:${logIndex}`, memo `hot wallet top-up ${txHash}`. No `deposit` row and no notification. On a first (non-replayed) post, record an audit row — `actorId: null`, action `TREASURY_TOPUP`, entity `ledger_transaction`, the reason naming the sending address and tx hash. Return whether it credited, so `scanOnce` can count it.

- [ ] **Step 5: Pass `hotWalletAddress` in the watcher factory**

In `api/src/chain/chain.module.ts`, add `hotWalletAddress: hotAccount(seedPhrase).address` to the `WatcherConfig` literal, matching the `SweepService` factory below it.

- [ ] **Step 6: Run the watcher suite**

Run: `cd api && npx jest src/chain/deposit-watcher.service.spec.ts`
Expected: PASS, including every pre-existing deposit test.

- [ ] **Step 7: Write the test this whole design exists for** in `api/src/chain/reconciliation.service.spec.ts`

```ts
it('stays clean after platform float is sent to the hot wallet', async () => {
  // user deposit credited, then 500 USDT arrives at the hot wallet from outside
  // and the watcher credits TREASURY
  const report = await reconciliation.check()
  expect(report.drift).toBe('0.000000000000000000')
  expect(report.clean).toBe(true)
})
```

Set the fake chain's hot wallet token holding to match what was credited.

- [ ] **Step 8: Run it**

Run: `cd api && npx jest src/chain/reconciliation.service.spec.ts`
Expected: PASS. `ReconciliationService` itself is unmodified — `TREASURY` is non-`EXTERNAL`, so `ledgerCustody()` already counts it.

- [ ] **Step 9: Commit**

```bash
git add api/src/chain
git commit -m "feat(chain): credit hot wallet top-ups to the treasury ledger"
```

---

### Task 3: The custody read route

**Files:**
- Create: `api/src/chain/custody-read.service.ts`
- Create: `api/src/chain/custody-read.service.spec.ts`
- Modify: `api/src/chain/chain.module.ts` (`ChainServices`, provider, exports)
- Modify: `api/src/v1/v1.controller.ts`
- Test: `api/test/admin-custody.e2e-spec.ts`

**Interfaces:**
- Consumes: `ChainClient`, `ReconciliationService`, `Signer` (`hotWalletAddress()`, `gasWalletAddress()`), `PlatformSettingsService`.
- Produces: `CustodyReadService.read(): Promise<CustodyReport>`; `ChainServices.custody: CustodyReadService | null`; `GET /v1/admin/custody`.

```ts
export interface CustodyReport {
  configured: true
  networkCode: string
  hot: { address: string; usdt: string; bnb: string }
  gas: { address: string; bnb: string }
  thresholds: { gasFloorBnb: string; gasTopUpBnb: string; sweepThresholdUsdt: string }
  reconciliation: ReconciliationReport
}
```

The route returns `{ configured: false }` when `custody` is null.

- [ ] **Step 1: Write the failing test** in `api/src/chain/custody-read.service.spec.ts`

Follow the `FakeChain` + `makeTestDb()` pattern from `reconciliation.service.spec.ts`.

```ts
it('reports both wallets, the thresholds and the reconciliation state', async () => {
  const report = await custody.read()
  expect(report.hot).toEqual({ address: HOT, usdt: '1200.000000000000000000', bnb: '0.084000000000000000' })
  expect(report.gas.address).toBe(GAS)
  expect(report.thresholds.gasFloorBnb).toBe('0.05')
  expect(report.reconciliation.clean).toBe(true)
})

it('returns every money figure as a string', async () => { /* typeof each is 'string' */ })
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd api && npx jest src/chain/custody-read.service.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `CustodyReadService` in `api/src/chain/custody-read.service.ts`**

Constructor takes the chain client, the signer, `ReconciliationService`, a `SettingsReader`, and a config carrying `tokenAddress` and `networkCode`. `read()` returns the shape above. Thresholds come from `wallet.gasFloorBnb`, `wallet.gasTopUpBnb` and `wallet.sweepThresholdUsdt` — never a constant in this file. Fetch the four chain reads concurrently if you like; nothing depends on the order.

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd api && npx jest src/chain/custody-read.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Wire it into `ChainModule`**

Add `custody: CustodyReadService | null` to `ChainServices`. Provide it with a factory that returns `null` when `config.usdtAddress` is empty, mirroring the `ReconciliationService` factory directly above it, and add it to the module's `exports` and to the `CHAIN_SERVICES` factory's inject list.

- [ ] **Step 6: Add the route to `V1Controller`**

```ts
@Get('admin/custody')
@UseGuards(V1AuthGuard, AdminGuard)
@RequiresAdmin()
async custody() { ... }
```

Place it beside the other admin reads. Inject `CHAIN_SERVICES` the way `WalletV1Controller` does. Return `ok({ configured: false })` when the service is null, otherwise `ok(await custody.read())`. SUPER_ADMIN only — this is the company's own float position, not support's.

- [ ] **Step 7: Write the e2e test** in `api/test/admin-custody-e2e-spec.ts`, following `api/test/admin-withdrawal-review.e2e-spec.ts`

```ts
it('refuses a SUPPORT account', async () => { /* 403 */ })
it('tells a SUPER_ADMIN the chain is not configured', async () => {
  // no USDT_CONTRACT_ADDRESS in the e2e environment
  expect(body.data).toEqual({ configured: false })
})
```

- [ ] **Step 8: Run the e2e suite**

Run: `cd api && npm run test:e2e`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add api/src/chain api/src/v1/v1.controller.ts api/test
git commit -m "feat(admin): expose hot and gas wallet custody to super admins"
```

---

### Task 4: The admin wallets screen

**Files:**
- Modify: `web/src/features/admin/admin-adapter.ts`
- Modify: `web/src/features/admin/AdminWalletsPage.tsx`
- Test: `web/src/features/admin/admin-adapter.test.ts`
- Test: `web/src/features/admin/AdminWalletsPage.test.tsx` (create)

**Interfaces:**
- Consumes: `GET /admin/custody` from Task 3.
- Produces: `fetchAdminCustody(): Promise<AdminCustody>` and the `AdminCustody` type, mirroring `CustodyReport` with `configured: boolean`.

- [ ] **Step 1: Write the failing adapter test** in `admin-adapter.test.ts`

```ts
it('fetches custody from the admin route', async () => {
  await fetchAdminCustody()
  expect(callOf().path).toBe('/admin/custody')
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd web && npx vitest run src/features/admin/admin-adapter.test.ts`
Expected: FAIL — `fetchAdminCustody` is not exported.

- [ ] **Step 3: Add `AdminCustody` and `fetchAdminCustody` to `admin-adapter.ts`**

Every money field is `string`. Follow `fetchOverview`.

- [ ] **Step 4: Write the failing page tests** in `AdminWalletsPage.test.tsx`

Follow the harness in `AdminDashboardPage.test.tsx` — `vi.mock('@/lib/api')`, a `QueryClientProvider`, a `MemoryRouter`.

```ts
it('shows the hot wallet USDT where the demo card used to be', async () => { /* '1,200.00 USDT' present, '76,440' absent */ })
it('warns when the gas wallet is under the floor', async () => { /* bnb below thresholds.gasFloorBnb renders the warning */ })
it('does not warn when the gas wallet is above the floor', async () => {})
it('shows the reconciliation figures', async () => { /* ledger, chain, drift, clean */ })
it('says so when the chain is not configured', async () => { /* configured: false renders the message, and no 0.00 */ })
it('shows the load error when the route fails', async () => { /* AdminLoadError */ })
```

- [ ] **Step 5: Run them and watch them fail**

Run: `cd web && npx vitest run src/features/admin/AdminWalletsPage.test.tsx`
Expected: FAIL — the demo figures still render.

- [ ] **Step 6: Replace the demo custody UI in `AdminWalletsPage.tsx`**

- Query `['admin', 'custody']` with `fetchAdminCustody`. No polling interval — this route makes several RPC calls per request.
- Fourth KPI card becomes **Hot Wallet USDT**, real, no `DemoBadge`.
- Delete `demoVaults`, `totalVaultsUsdt` and the "On-Chain Vault Infrastructure" table. In their place, two rows — hot and gas — each with address, copy control, BscScan link, USDT where it applies, and BNB with a low-balance warning driven by `thresholds.gasFloorBnb`.
- A reconciliation strip: ledger, chain, drift, and the clean state.
- "Run Demo Check" becomes **"Check Reserves"** and refetches the query. Keep the audit log call it already makes.
- `configured: false` renders a plain line naming `USDT_CONTRACT_ADDRESS` as unset. Never zeros.
- `Skeleton` while pending, `AdminLoadError` on failure, `dp2`/`AnimatedBalance` for display.
- The fiat nodal bank table below is untouched and keeps its badge.

- [ ] **Step 7: Run the web suite**

Run: `cd web && npx vitest run src/features/admin && npm run typecheck`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add web/src/features/admin
git commit -m "feat(admin): show real hot and gas wallet custody on the wallets page"
```

---

## At deploy

Not a code task, and it does not belong in a commit — but the design turns on it. Before or at the first deploy of this branch, run `ReconciliationService.check()` against the target environment. If drift is non-zero and explained by float already sent to the hot wallet by hand, post a **one-off opening `TREASURY` journal** for that amount with a reason naming it as pre-existing float. Those transfers arrived behind the watcher's cursor and will never be scanned.
