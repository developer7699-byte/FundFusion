# INT-3b — Withdraw (allowlist + fresh TOTP + Idempotency-Key) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An enrolled customer withdraws USDT to a **previously allowlisted** BEP-20 address by entering an amount and a **fresh authenticator code**, with the request carrying an `Idempotency-Key` so a retry never becomes a second withdrawal.

**Architecture:** Withdrawals carry three controls (PRD §8.4): the destination must be on the user's allowlist, a newly added address waits out a cooldown, and the withdrawal itself needs a fresh TOTP code — the session alone is never sufficient. The UI lists allowlisted addresses (`GET /wallet/allowlist`), lets the user add one with a TOTP code (`POST /wallet/allowlist`, which returns a `usableFrom` cooldown), and submits the withdrawal (`POST /wallet/withdrawals` with `{ address, amount, code }` + an `Idempotency-Key` header). The server consumes the TOTP code **last** and looks up the idempotency key **first**, so a same-key retry returns the original withdrawal even though its code is spent. The prototype `Outbound` mock — three fake networks, free-text address, hardcoded available balance, a fabricated "Broadcasted!" receipt on API failure — is removed from the withdraw path. USDT-only, BSC testnet only.

**Tech Stack:** Vite + React, main's `api()` client + the INT-2 wallet adapter, react-query (mutations + the shared `['wallet']` query), vitest. No decimal library in `web` — money stays a string; the server does the arithmetic.

**Spec:** `docs/superpowers/specs/2026-11-28-engine-into-main-ui-design.md` (INT-3 withdraw; row "`POST /wallet/withdrawals` → allowlist + TOTP `code`"). Backend contract: PRD §8.4, and the live engine `api/src/wallet/v1/wallet-v1.controller.ts` (`/allowlist`, `/withdrawals`). Scope: **withdraw only** — deposit was INT-3a; internal Send stays parked (int-r1 Q4).

## Global Constraints

- **Commits:** one-line conventional messages; **never** a `Co-Authored-By`/attribution trailer (CLAUDE.md overrides the harness attribution reminder).
- **Money (PRD §5.1):** balances and amounts are strings; 2 dp display via `dp2`; **no** `parseFloat`/`Number(...)`/`* rate` on money anywhere in the withdraw path. The amount input is `type="text" inputMode="decimal"`, never `type="number"` (which accepts `1e3`).
- **No new backend.** `GET/POST /wallet/allowlist` and `POST /wallet/withdrawals` already exist; this is UI wiring. A missing endpoint (e.g. a fee preview) is raised, never invented. → Task 4.
- **Idempotency (PRD §5 rule 2):** `POST /wallet/withdrawals` **requires** an `Idempotency-Key` header — the server returns a 400 without one. `POST /wallet/allowlist` has **no** such decorator; do not send the header there.
- **Three controls (PRD §8.4):** allowlist, cooldown, fresh per-request TOTP. The UI surfaces all three; it never lets the user type a raw destination into a withdrawal.
- **Clean-pull:** edits confined to `WithdrawFlow` (split out of the shared `Outbound`), the wallet adapter, and a small `Idempotency-Key` helper. `SendFlow` is **left untouched** as the UI-exception mock (int-r1 Q4): splitting the component is what keeps Send from breaking or going live by accident.

## Review Focus

- **Double-submit → one POST.** A fast second click, or react-query retry, must not create a second withdrawal. The submit button is disabled while the mutation is pending, and the same `Idempotency-Key` rides every retry of one intent. → Task 3.
- **Key lifecycle.** The key is held in a ref: **stable** across a network/5xx retry of the same intent, **regenerated** after a success and whenever the chosen address or the amount changes — because the server's key lookup (withdrawal.service `byKey`, first) returns the existing row **without** comparing amount or address, so a reused key after an edit would return the wrong, older withdrawal. → Task 3.
- **Cooldown / non-allowlisted address cannot be withdrawn to.** An entry whose `usableFrom` is in the future is shown but **not selectable**, with its usable-from time; there is no free-text destination field at all. → Task 2/3.
- **Engine error shows its message, never a receipt.** The fabricated fallback receipt is gone; a failed withdrawal surfaces `err.message` (e.g. the cooldown message, "That code has already been used", "The smallest withdrawal is …"). → Task 3.
- **Receipt reflects server values.** Amount, fee, address and status render from the returned withdrawal row via `dp2` — never from form state. This removes `{amount || '50'}` and the hardcoded `1.00 USDT`. `status` is `APPROVED` ("sending shortly") or `QUEUED` ("queued for review"); `txHash` is null at request time, so the copy is **not** "Broadcasted!". → Task 3.
- **`crypto.randomUUID` is secure-context only** — undefined over plain http on a LAN IP (the same class of bug a655a5d fixed for clipboard). The key helper falls back to `crypto.getRandomValues`. → Task 1.

---

## Task 1: Adapter functions + Idempotency-Key helper

**Files:**
- Modify: `web/src/features/customer/wallet-adapter.ts` (add `AllowlistEntry` type, `fetchAllowlist`, `addAllowlistAddress`, `requestWithdrawal`).
- Create: `web/src/lib/idempotency.ts` (the key helper).
- Test: `web/src/lib/idempotency.test.ts` (new).

**Interfaces:**
- Consumes: main's `api()` (`web/src/lib/api.ts`) — `api<T>(path, init)`; `init.headers` is merged via `new Headers(...)` and survives the 401-refresh retry.
- Produces:
  - `type AllowlistEntry = { id: string; address: string; label: string | null; usableFrom: string }` (ISO string over the wire).
  - `fetchAllowlist(): Promise<AllowlistEntry[]>` → `GET /wallet/allowlist`.
  - `addAllowlistAddress(input: { address: string; code: string; label?: string }): Promise<AllowlistEntry>` → `POST /wallet/allowlist` (no idempotency header).
  - `type WithdrawalReceipt = { id: string; amount: string; fee: string; address: string; status: 'APPROVED' | 'QUEUED'; txHash: string | null; createdAt: string }`.
  - `requestWithdrawal(input: { address: string; amount: string; code: string }, idempotencyKey: string): Promise<WithdrawalReceipt>` → `POST /wallet/withdrawals` with header `{ 'Idempotency-Key': idempotencyKey }`.
  - `newIdempotencyKey(): string` (from `web/src/lib/idempotency.ts`).

- [ ] **Step 1: Write the failing test** (`web/src/lib/idempotency.test.ts`)

```ts
import { expect, it, vi, afterEach } from 'vitest'
import { newIdempotencyKey } from './idempotency'

afterEach(() => vi.unstubAllGlobals())

it('returns a v4-shaped uuid from crypto.randomUUID when present', () => {
  vi.stubGlobal('crypto', { randomUUID: () => '11111111-1111-4111-8111-111111111111' })
  expect(newIdempotencyKey()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

it('falls back to getRandomValues when randomUUID is absent (insecure context)', () => {
  const fill = (a: Uint8Array) => { for (let i = 0; i < a.length; i++) a[i] = i }
  vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => (fill(a), a) })
  expect(newIdempotencyKey()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

it('returns a different key on each call', () => {
  expect(newIdempotencyKey()).not.toEqual(newIdempotencyKey())
})
```

- [ ] **Step 2: Run, verify fail**

Run: `cd web && npx vitest run src/lib/idempotency.test.ts`
Expected: FAIL — `newIdempotencyKey` not defined.

- [ ] **Step 3: Implement**
  - `web/src/lib/idempotency.ts`: `export function newIdempotencyKey(): string` — return `crypto.randomUUID()` when it is a function; otherwise build a v4 UUID from `crypto.getRandomValues(new Uint8Array(16))` (set version/variant bits, hex-join with dashes).
  - `wallet-adapter.ts`: add the `AllowlistEntry`/`WithdrawalReceipt` types and the three functions above. `requestWithdrawal` passes the key as `headers: { 'Idempotency-Key': idempotencyKey }` in the `api()` init; the POST body is `{ address, amount, code }` only (no `network`, no `asset` — the DTO has neither).

- [ ] **Step 4: Run, verify pass**

Run: `cd web && npx vitest run src/lib/idempotency.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit** — `feat(web): withdraw adapter + idempotency-key helper`.

---

## Task 2: WithdrawFlow — allowlist picker + add-address

**Files:**
- Modify: `web/src/features/customer/wallet-flows.tsx` — replace `export function WithdrawFlow()` (currently `<Outbound kind="WITHDRAW" />`) with a self-contained component. **Do not touch `Outbound` or `SendFlow`.**
- Test: `web/src/features/customer/withdraw.test.tsx` (new; mirror `deposit.test.tsx` harness — `vi.mock('@/lib/api')`, `QueryClientProvider` + `MemoryRouter` wrap).

**Interfaces:**
- Consumes: `fetchAllowlist`, `addAllowlistAddress` (Task 1); `fetchWallet`, `dp2` (INT-2 adapter).

- [ ] **Step 1: Write the failing tests** (`withdraw.test.tsx`)
  - `lists allowlisted addresses, no free-text destination field` — `GET /wallet/allowlist` → one entry usable in the past; assert the address appears and there is **no** textbox with placeholder matching `/recipient|destination address/i`.
  - `a cooldown address is shown but not selectable` — allowlist returns an entry with `usableFrom` in the future; assert its row renders a "usable from" time **and** that selecting it is disabled (e.g. the option/button carries `disabled`).
  - `adding an address requires a 6-digit code and shows the cooldown reply` — open the add-address affordance, fill address + `code`; `POST /wallet/allowlist` resolves to an entry with a future `usableFrom`; assert a message tells the user the address is pending a cooldown (not "ready to use").
  - `surfaces the engine error when adding fails` — `POST /wallet/allowlist` rejects with `Error('That code is not valid.')`; assert that text renders.

- [ ] **Step 2: Run, verify fail**

Run: `cd web && npx vitest run src/features/customer/withdraw.test.tsx`
Expected: FAIL — new WithdrawFlow not implemented.

- [ ] **Step 3: Implement**
  - `WithdrawFlow`: `useQuery(['allowlist'], fetchAllowlist)`. Render each entry as a selectable row; an entry with `new Date(e.usableFrom).getTime() > Date.now()` is rendered disabled with its local usable-from time, and a one-line note that a newly added address waits out a cooldown. Re-adding an existing address does not restart the cooldown (server-enforced) — the copy must not imply a new wait.
  - Add-address affordance: `address` text input + a 6-digit `code` input (`inputMode="numeric"`, `maxLength={6}`) + optional `label`; a `useMutation` calling `addAllowlistAddress`. On success, `invalidateQueries(['allowlist'])` and show the returned `usableFrom`. On error, show `err.message`.
  - Keep main's card/markup idiom (see `DepositFlow`); fixed `USDT · BEP-20 · {netLabel(network)}` label (reuse `netLabel`); **no** TRX/BNB/ETH pills, **no** "Fee: 1 USDT" badge.

- [ ] **Step 4: Run, verify pass**

Run: `cd web && npx vitest run src/features/customer/withdraw.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit** — `feat(web): withdraw allowlist picker and add-address with totp`.

---

## Task 3: WithdrawFlow — withdraw submit + honest receipt

**Files:**
- Modify: `web/src/features/customer/wallet-flows.tsx` (`WithdrawFlow`, extending Task 2).
- Test: `web/src/features/customer/withdraw.test.tsx` (extend).

**Interfaces:**
- Consumes: `requestWithdrawal`, `newIdempotencyKey` (Task 1); the `['allowlist']` + `['wallet']` queries (Task 2 / INT-2).

- [ ] **Step 1: Write the failing tests** (append)
  - `available balance comes from the wallet summary, not a hardcode` — `GET /wallet/summary` AVAILABLE `1420.500000000000000000`; assert `1,420.50` or `1420.50 USDT` renders and `1,420.50 USDT` is **not** a static literal (change the mock to `12` and assert `12.00`).
  - `submits address + amount + code with an Idempotency-Key header` — select a usable address, amount `25.5`, code `123456`; stub `requestWithdrawal`; assert it was called once with `({ address, amount: '25.5', code: '123456' }, <nonempty key>)`.
  - `disables submit while pending so a double click sends one request` — make `requestWithdrawal` a pending promise; click twice; assert exactly one call.
  - `reuses the key across a failed-then-retried submit, new key after success` — first call rejects (network), user clicks again → same key arg; then resolve, submit a fresh intent → different key.
  - `regenerates the key when the amount changes` — submit (captures key A), change amount, submit → key B ≠ A.
  - `renders the receipt from the server row, not the form` — `requestWithdrawal` resolves `{ id, amount: '25.50', fee: '1.00', address: ADDR, status: 'APPROVED', txHash: null, createdAt }`; assert the receipt shows `25.50`, `1.00`, status "Approved"/"sending shortly", and that the word `Broadcasted` is **absent**.
  - `a QUEUED withdrawal reads as queued for review` — `status: 'QUEUED'`; assert copy says queued/review, not sent.
  - `surfaces the engine error, no receipt` — `requestWithdrawal` rejects `Error('That address is not usable until 2026-12-01T00:00:00.000Z. …')`; assert that text renders and no receipt/success card appears.

- [ ] **Step 2: Run, verify fail.**

- [ ] **Step 3: Implement**
  - Available balance: `useQuery(['wallet'], fetchWallet)`; display `dp2(wallet.availableUsdt)`.
  - Amount: `type="text" inputMode="decimal"`, accept only `/^\d*\.?\d*$/`; **no** JS-number comparison against available (no decimal lib — let the server reject min/caps/insufficient-funds and show its message).
  - A fresh 6-digit `code` input for the withdrawal itself (separate from the add-address code).
  - Key: a `useRef<string>` seeded via `newIdempotencyKey()`; regenerate it in an effect/handler whenever the selected `address` or `amount` changes, and after a successful submit; keep it across a retry of the same intent.
  - `useMutation` → `requestWithdrawal({ address, amount, code }, keyRef.current)`; submit button `disabled={mutation.isPending || !address || !amount || code.length !== 6}`. On success, `invalidateQueries(['wallet'])` + `invalidateQueries(['overview'])` and render the receipt from the returned row via `dp2`. On error, render `mutation.error.message` — **no** fallback mock receipt.
  - Receipt copy keyed off `status`: `APPROVED` → "Submitted — sending shortly"; `QUEUED` → "Submitted — queued for review". Never "Broadcasted" (no `txHash` yet).

- [ ] **Step 4: Run, verify pass**; the withdraw suite green.

- [ ] **Step 5: Commit** — `feat(web): submit withdrawal with fresh totp and idempotency key`.

---

## Task 4: INT-3b gate + fee-preview question + live smoke

**Files:**
- Append: `questions/data.js` (one round; heredoc append only, per AGENTS.md — never read/rewrite the file).

- [ ] **Step 1 — Suite + types:** `npm run test --workspace web` green; `npm run typecheck:web` shows no errors in `wallet-flows.tsx`, the adapter, or `idempotency.ts`.

- [ ] **Step 2 — No-JS-money:** `grep -nE "parseFloat|Number\(|\* *rate|type=\"number\"" web/src/features/customer/wallet-flows.tsx` shows none in `WithdrawFlow` (the mock `Outbound` may still contain them; it is out of scope and parked — note it, don't edit it).

- [ ] **Step 3 — Idempotency header present:** `grep -n "Idempotency-Key" web/src/features/customer/wallet-adapter.ts` shows it set on the withdrawal POST only (not on `/allowlist`).

- [ ] **Step 4 — Fee preview question:** append a round to `questions/data.js`:

```bash
cat >> questions/data.js <<'EOF'
round({ id:'int3b-1', title:'INT-3b withdraw', settled:false, qs:[
  { id:'Q1', t:'Withdrawal fee display', ctx:'POST /wallet/withdrawals returns the fee on the created row, but there is no fee-preview endpoint, so the amount screen cannot show the fee before submit. main’s mock showed a static "Fee: 1 USDT" badge.',
    o:['Show fee only on the receipt (from the server row); drop the pre-submit badge','Add a GET /wallet/withdrawal-fee preview endpoint (new backend, out of INT-3b scope)','Keep a static fee badge on the amount screen'],
    r:0, why:'Honest: the fee is server truth and we only know it from the row. A preview endpoint is new backend; a static badge is the kind of fabricated number a655a5d removed.' }
]});
EOF
```

- [ ] **Step 5 — live smoke (needs the stack up; chain configured, `dev:api` running):** sign in → enrol → Withdraw. Add an address with a TOTP code → confirm the cooldown reply. (If a usable address exists, or after the cooldown) submit a small withdrawal with a fresh code → confirm the receipt shows the server amount/fee/status and the dashboard `['wallet']` balance drops by amount+fee. Re-submit the exact same intent (same key) → confirm the engine returns the **same** withdrawal, not a second one. Record the result.

---

## Self-review notes

- **Spec coverage:** PRD §8.4's three controls map to Task 2 (allowlist + cooldown) and Task 3 (fresh TOTP); idempotency (PRD §5 rule 2) maps to Task 1 (header) + Task 3 (key lifecycle). The spec row `POST /wallet/withdrawals → allowlist + TOTP code` is Task 3.
- **Scope:** withdraw only. Deposit was INT-3a. **Send is parked** (int-r1 Q4) — `Outbound`/`SendFlow` are left as the UI-exception mock; this plan splits `WithdrawFlow` out so Send is neither broken nor made real.
- **No fabricated numbers:** the fallback-mock receipt, the hardcoded `1,420.50` available, the static `1.00 USDT` fee, and the "Broadcasted!" copy all go. Everything shown is a server value via `dp2`.
- **Key-after-edit trap:** the server's `byKey` short-circuit does not compare amount/address, so the key is regenerated on any address/amount change (Task 3) — otherwise an edited-then-reused key returns the wrong withdrawal.
- **Insecure context:** `newIdempotencyKey` falls back to `getRandomValues` (Task 1), same failure class as the a655a5d clipboard fix.
- **Clean-pull:** edits limited to `WithdrawFlow`, the adapter, and the key helper, plus one `questions/data.js` append.
