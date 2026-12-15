# The sell and withdrawal pass — on BSC testnet, through the browser

What to run, what it proves, and what a clean result looks like. This is the
pass that answers "does a sell actually complete, and can the money leave?"

Design: [`superpowers/specs/2026-12-15-mainnet-rehearsal-and-flow-coverage-design.md`](superpowers/specs/2026-12-15-mainnet-rehearsal-and-flow-coverage-design.md) §7.3.
Plan: [`superpowers/plans/2026-12-15-sell-and-withdraw-proof.md`](superpowers/plans/2026-12-15-sell-and-withdraw-proof.md).

> **Status: not yet run.** Everything below is verified as far as it can be
> without the operator's own wallet — the preconditions were probed against
> live testnet on 2026-12-15 and are recorded as found. The browser pass itself
> needs a MetaMask holding test USDT, so it waits on whoever owns that wallet.

## Why testnet and not mainnet

The withdrawal path does not care which chain it is on: the same
`PayoutService`, the same allowlist, the same fresh-OTP requirement, the same
journal. Only the RPC endpoint and the token contract differ. Testnet proves
the whole money path for free; mainnet adds only that the chain-56
configuration resolves, and real gas economics. See the design doc §1.1.

---

## Preconditions

Three of these fail **silently** — nothing errors, the screen just never
moves. Check all four before starting.

| | Required | As found 2026-12-15 |
|---|---|---|
| Stand-in token is still a contract | non-empty `eth_getCode` | ✅ `0x15511d371397aBB0348d8a21E6010DEb3a41F6AB`, 1594 bytes |
| Gas wallet holds tBNB | pays every sweep and tops up the hot wallet | ✅ `0x570ec5…7455` — 0.1673 BNB |
| Hot wallet holds test USDT | **payouts broadcast from here, never from a deposit address** | ✅ `0x356545…317A` — 3,681 USDT |
| Watcher cursor is near the finalized head | else a fresh deposit is not seen for a long time | ❌ **286,591 blocks behind** — see below |

```bash
# Addresses being watched, their balances, the cursor, and credited deposits
node --env-file=.env scripts/chain-status.mjs    # from api/
```

The gas and hot wallets are **not** in that output — they are not
`wallet_address` rows. Read them on BscScan at the two addresses above.

### The cursor is the one that will bite

`scanDeposits` runs every 5 seconds and reads at most 500 blocks per pass
(`jobs.service.ts:67`, `chain.module.ts:133`). At 286,591 blocks behind, a
deposit sent now is **~48 minutes** from being looked at. The deposit will
credit eventually; it will simply look broken for most of an hour.

Two ways forward:

- **Let it catch up.** Start the API with `JOBS_ENABLED=true` and leave it for
  about an hour before sending anything. Safe and unattended; costs the wait.
- **Advance the cursor.** Faster, and safe *in this specific state* because
  every watched deposit address currently holds **0 USDT on chain** — there is
  no uncredited deposit sitting in the gap to skip past. Verify that is still
  true with `chain-status.mjs` before doing it, because jumping the cursor over
  a real deposit loses it permanently.

  ```sql
  -- Only after confirming every watched address holds 0 USDT.
  -- `chain_cursor` keys on a network uuid, not a code, and the column is
  -- `last_scanned_block`.
  UPDATE chain_cursor SET last_scanned_block = <finalized head - 10>
   WHERE network_id = (SELECT id FROM blockchain_network WHERE code = 'BSC_TESTNET');
  ```

### Lower the address cooldown for the pass

PRD §8.4 makes a newly allowlisted address wait 24 hours. Waiting it out
proves nothing `allowlist.service.spec.ts` does not already prove, so set it
to zero for the pass — **through the admin route, not SQL**, because the route
is bounded (`min: 0`) and audited:

`reason` is required and non-empty (`ChangeSettingDto`), because the change is
written to the append-only audit log.

```bash
curl -X PUT http://localhost:3001/api/v1/admin/settings/withdrawal.addressCooldownHours \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"value": 0, "reason": "testnet sell-and-withdraw pass"}'
```

**Put it back to 24 at the end.** Left at 0, one of §8.4's three controls is
gone.

---

## Running it

```bash
npm run db:up
npm run db:migrate
JOBS_ENABLED=true npm run dev:api     # terminal 1 — watcher and sweeps running
npm run dev:web                       # terminal 2
```

Two browser profiles, so the customer and the merchant are signed in at once.
Both need an enrolled authenticator — money does not move without one
(PRD §9.1).

### The pass

Record every transaction hash as you go.

1. **Deposit.** Send test USDT from MetaMask to the customer's deposit address.
   The UI shows **Pending** until the finalized head passes it, then credits.
2. **Sweep.** Confirm the deposit address drops to 0 and the hot wallet rises.
   Two transactions — fund with BNB, then move the token (the BEP-20 gas trap,
   PRD §8.3).
3. **Sell.** Customer sells 100 USDT: quote, pick the payee bank method,
   confirm. Order reads `AWAITING_MERCHANT`.
4. **Accept.** Merchant takes it from the available-orders screen. Order reads
   `ACCEPTED`, and 100 USDT of the merchant's balance moves Available →
   Bonded.
5. **Submit the UTR.** On the merchant's order detail screen, pay the rupees,
   then type the reference into **UTR reference** and press **Submit UTR**.
   Order reads `PAYMENT_SUBMITTED`.

   *This is the control that did not exist before this branch — the screen used
   to say "Paying and submitting the UTR is not available on this screen yet",
   and a sell could not be completed in the browser at all.*
6. **Confirm receipt.** Customer confirms the rupees landed. Order reads
   `COMPLETED`. Check the split: **97.00 USDT** to the merchant, **3.00 USDT**
   to platform revenue, and the merchant's 100 USDT bond released.
7. **Customer withdraws to MetaMask.** Allowlist the MetaMask address, submit a
   fresh authenticator code, withdraw. Record the payout hash and **confirm the
   test USDT actually arrives in MetaMask** — the hash is not the proof, the
   balance is.
8. **Merchant withdraws their proceeds.** The same path, for the 97.00 they
   earned in step 6. This is what makes the earnings real rather than a number
   on a screen.
9. **Reconcile.** Ledger USDT against on-chain custody across hot, cold and
   unswept deposit addresses. Drift must be zero within tolerance, and
   unbalanced journals must be zero (PRD §13.1).

---

## Recorded run

> Not yet run. Fill this in as `MANUAL-TESTING-M3.md` does — a table of token,
> addresses, every transaction hash, and the reconciliation result.

| | |
|---|---|
| Date | — |
| Token | — |
| Customer deposit address | — |
| Deposit tx | — |
| Sweep txs | — |
| Order id | — |
| UTR | — |
| Settlement: merchant / revenue | — |
| Customer payout tx | — |
| Merchant payout tx | — |
| Reconciliation | — |

---

## What this proves, and what it does not

**Proves:** HD derivation · crediting on finality · the two-transaction sweep
and the gas trap · the sell state machine end to end *through the real screens*
· the 97/3 split · the allowlist, the cooldown and the fresh-OTP requirement ·
a real payout broadcast to an external wallet · the payout journal ·
reconciliation against independent on-chain truth.

**Does not prove:**

- **Anything about mainnet.** Chain 56 is refused by `chain.config.ts:51` by
  design, and testnet hardcoding runs through three layers (design doc §7.1).
  The mainnet confirmation is a separate pass.
- **The 24-hour cooldown**, which this pass sets to zero. Proven in
  `allowlist.service.spec.ts`.
- **Real gas economics.** Testnet BNB is free.
- **Anything under load.** One order, one user each side.
- **Platform revenue withdrawal**, which does not exist — the 3.00 USDT
  accumulates in a `REVENUE` account with no route out (design doc §11).

## What the automated suite already covers, so this pass need not

- The sell settling over HTTP with its exact split — `p2p.e2e-spec.ts:380`.
- A withdrawal succeeding over HTTP, and an idempotent replay —
  `wallet-v1.e2e-spec.ts`.
- **Settlement proceeds being withdrawable** — `sell-to-withdraw.e2e-spec.ts`,
  the seam neither of the above crossed.
- The merchant's UTR control — `merchant-orders.test.tsx`.
- Who may submit a UTR, and that a blank one is refused —
  `settlement.service.spec.ts:323,332`.
