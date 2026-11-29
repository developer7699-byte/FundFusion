# INT-3a — Deposit (real address + credit poll) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An enrolled customer sees their real BSC-testnet deposit address (+ QR) and watches an incoming deposit move from pending to credited — driven by the engine's chain watcher, not a simulate button.

**Architecture:** Deposits are **passive**: `GET /v1/wallet/address` returns the user's stable BEP-20 address (idempotent); the customer sends USDT to it; the engine's watcher credits the ledger (PENDING on sight → AVAILABLE at 15 confirmations). The UI shows the address and **polls** `GET /v1/wallet/summary` to reflect pending→credited, invalidating the wallet/overview queries when the balance changes. The prototype `POST /wallet/deposits` + `simulate-broadcast`/`simulate-confirm` path is removed (int-r1 Q6: real address + poll, no simulate). USDT-only, BSC testnet only.

**Tech Stack:** Vite + React, main's `api()` client + the INT-2 wallet adapter, `qrcode.react`, react-query (poll via `refetchInterval`), vitest.

**Spec:** `docs/superpowers/specs/2026-11-28-engine-into-main-ui-design.md` (INT-3; deposit per PRD §8.2). int-r1 Q6: real address + poll. Scope: deposit only (withdraw is INT-3b).

## Global Constraints

- **Commits:** one-line conventional messages; **never** a `Co-Authored-By`/attribution trailer.
- **Money (PRD §5.1):** balances are strings, 2 dp display via `dp2`, no JS-number money math; deposit amount is NOT entered by the user (you send on-chain whatever you want).
- **No new backend.** `GET /wallet/address` and `/wallet/summary` already exist; this is UI wiring. Raise a missing endpoint, don't invent one.
- **Chain is configured** (api/.env: nodereal BSC-testnet RPC + HD seed + funded gas wallet). The deposit watcher runs with `dev:api`.
- **Clean-pull:** edits confined to the deposit/receive/addresses screens + the adapter.

## Review Focus

- **Non-enrolled user** can't reach deposit (RequireAuth gate from INT-2) — but if `/wallet/address` 403s, show an enrol/error state, never a blank or fake address. → Task 2.
- **Address is stable** across reloads (engine returns the same one); the UI must not imply a new address each visit. → Task 1/2.
- **Pending → credited** is reflected without a manual refresh (poll), and the poll stops/relaxes once credited. → Task 2.
- **No simulate affordance** remains (int-r1 Q6); no user-entered deposit amount drives anything real. → Task 2.
- **Chain down** (`address: null` from summary, or `/wallet/address` throws): show "deposit temporarily unavailable", not a blank/fake address. → Task 2.

---

### Task 1: Adapter — `fetchAddress`

**Files:**
- Modify: `web/src/features/customer/wallet-adapter.ts`.
- Test: `web/src/features/customer/wallet-reads.test.tsx` (add a case).

**Interfaces:**
- Produces: `fetchAddress(): Promise<{ address: string; network: string }>` → `GET /wallet/address`. (The engine 403s until MFA-enrolled and throws when chain is unconfigured — both surface as a rejected promise for the screen to handle.)

- [ ] **Step 1: Write the failing test** — mock `api('/wallet/address')` → `{ address:'0xabc...', network:'BSC_TESTNET' }`; assert `fetchAddress()` returns it.
- [ ] **Step 2: Run, verify it fails** — `npm run test --workspace web -- src/features/customer/wallet-reads.test.tsx`.
- [ ] **Step 3: Implement** `fetchAddress` in the adapter.
- [ ] **Step 4: Run, verify pass**; web suite green.
- [ ] **Step 5: Commit** — `feat(web): wallet adapter fetchAddress`.

---

### Task 2: Wire DepositFlow to the real address + credit poll

**Files:**
- Modify: `web/src/features/customer/wallet-flows.tsx` (`DepositFlow`, `ReceiveFlow`, `AddressesFlow`).
- Test: `web/src/features/customer/deposit.test.tsx` (new).

**Interfaces:**
- Consumes: `fetchAddress` (Task 1), `fetchWallet`/`dp2` (INT-2).

- [ ] **Step 1: Write the failing tests:**
  - `DepositFlow shows the real address and a QR, no simulate controls` — render with `fetchAddress`→`0xDEAD…`; assert the address text appears, and there is **no** "Simulate"/"broadcast"/"confirm" button and no amount input that posts.
  - `DepositFlow reflects a credited balance` — summary poll returns AVAILABLE increasing; assert a "credited"/updated state renders (and `['wallet']`/`['overview']` are invalidated).
  - `DepositFlow shows an error when the address is unavailable` — `fetchAddress` rejects → an error/unavailable message, not a blank or fake address.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3: Implement:**
  - `DepositFlow`: replace the `start`/`broadcast`/`confirm` mutations (prototype `/wallet/deposits*`) and the `amount`/`network`/`parseFloat` mock with: a `useQuery(['address'], fetchAddress)` for the address (+ QR via `QRCodeSVG`), the fixed network label (BSC testnet / BEP-20), and a `useQuery(['wallet'], fetchWallet, { refetchInterval: 10000 })` whose PENDING/AVAILABLE drives a "waiting → confirming → credited" state. Keep main's layout/markup; drop the simulate buttons and the amount presets. On a balance increase, `invalidateQueries(['overview'])`.
  - `ReceiveFlow`: source the address from `fetchAddress` (one real BEP-20 address), not the inline mock.
  - `AddressesFlow`: show the single real BEP-20 address (drop the 3 mock TRC20/ERC20 rows — USDT-on-BSC only, memory #5).
  - Money display via `dp2`; never `parseFloat` on money.
- [ ] **Step 4: Run, verify pass**; web suite green; the touched screens typecheck clean.
- [ ] **Step 5: Commit** — `feat(web): deposit shows the real testnet address and polls for the credit`.

---

### Task 3: INT-3a gate + live smoke

**Files:** none (verification).

- [ ] **Step 1** — `npm run test --workspace web` green; `npm run typecheck:web` shows no errors in the deposit/receive/addresses screens or the adapter.
- [ ] **Step 2** — no-JS-money: `grep -nE "parseFloat|Number\(|\* *rate" web/src/features/customer/wallet-flows.tsx` shows none in `DepositFlow`/`ReceiveFlow`/`AddressesFlow`.
- [ ] **Step 3 — live smoke (needs the watcher + a faucet send):** with the stack up (chain configured; `dev:api` runs the watcher), sign in → enrol → Deposit: confirm a real `0x…` BEP-20 address + QR render. Then send test USDT to it — the simplest path is the repo harness `npx ts-node api/scripts/m3-roundtrip.ts` (derives the address, sends from the faucet account, waits for the watcher to credit). Watch the Deposit screen move to credited and the dashboard balance update. Record the result. (A full testnet credit waits for confirmations — minutes.)

---

## Self-review notes
- **Scope:** deposit only. Withdraw (allowlist + fresh TOTP + Idempotency-Key) is INT-3b.
- **No simulate** (int-r1 Q6) — the prototype simulate path is removed, not re-added.
- **Live demo is slow** (real testnet confirmations); the address/QR + pending state are verifiable immediately, the credit via the m3 harness.
- **Clean-pull:** edits limited to the three wallet screens + the adapter.
