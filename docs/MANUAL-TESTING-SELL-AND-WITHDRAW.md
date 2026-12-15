# Sell and withdraw — the browser pass on BSC testnet

A customer sells USDT for rupees, a merchant pays them and records the
reference, the settlement splits 97/3, and **both parties withdraw real test
USDT to their own MetaMask wallet**. Driven entirely through the screens, not
through a script.

[`MANUAL-TESTING-M3.md`](MANUAL-TESTING-M3.md) proves the wallet round-trip
with no browser in it. This document is the other half: the same money, moved
by people clicking.

**This pass runs on testnet.** The mainnet confirmation is a separate record —
it needs the mainnet guard in [`api/src/chain/chain.config.ts`](../api/src/chain/chain.config.ts)
opened deliberately, which is its own plan.

## Prerequisites

| | |
|---|---|
| Docker | `npm run db:up` — Postgres on 5433, Redis on 6380 |
| Migrations | `npm run db:migrate` |
| `api/.env` | `BSC_RPC_HTTP_URL`, `BSC_RPC_WS_URL`, `BSC_HD_SEED`, `USDT_CONTRACT_ADDRESS` |
| Both servers | `npm run dev:api` and `npm run dev:web`, in separate terminals |
| Two browser profiles | The customer and the merchant are signed in at the same time |
| A merchant desk | An `ACTIVE` `merchant_profile` with `sell_enabled`, bonded with enough USDT to cover 100 plus its buffer (PRD §6.5) |
| The client's MetaMask | On BSC testnet, holding test USDT, and its address to hand |

Two preconditions fail **silently** if skipped:

1. **The hot wallet must hold the test USDT.** Payouts broadcast from the hot
   wallet, never from a deposit address. A sweep only fires once a deposit
   address crosses `wallet.sweepThresholdUsdt`
   ([`platform-settings.ts:131`](../api/src/settings/platform-settings.ts)), so
   either deposit above the threshold or lower the setting first. Skip this and
   the withdrawal sits at `APPROVED` with nothing behind it to send.
2. **The gas wallet needs tBNB.** It pays for every sweep and tops up the hot
   wallet. Running dry halts sweeping while nothing errors (PRD §13.3).

## Before the pass: drop the address cooldown

A freshly allowlisted address is unusable for 24 hours (PRD §8.4). Waiting it
out proves nothing that
[`allowlist.service.spec.ts`](../api/src/wallet/v1/allowlist.service.spec.ts)
does not already prove, so set it to zero through the admin route — which is
bounded (`min: 0`) and audited, as a direct `UPDATE` is not:

```bash
curl -X PUT $API/v1/admin/settings/withdrawal.addressCooldownHours \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"value": 0}'
```

**Restore it to 24 when the pass is done.** Leaving it at 0 removes one of
PRD §8.4's three controls. Confirm the restore in the audit log.

## The pass

Record a transaction hash at every step that produces one.

| # | Step | What a clean result looks like |
|---|---|---|
| 1 | Deposit test USDT from MetaMask to the customer's deposit address | The balance credits on finality and the UI leaves **Pending** |
| 2 | Wait for the sweep | The deposit address reads 0; the hot wallet holds the balance |
| 3 | Customer sells 100 USDT — quote, pick the payee bank method, confirm | An order in `PENDING`, with the rupee figure from the quote snapshot |
| 4 | Merchant accepts it from the available-orders screen | `ACCEPTED`, assigned to that desk |
| 5 | **Merchant submits the UTR** after paying the rupees | `PAYMENT_SUBMITTED`, the reference recorded |
| 6 | Customer confirms receipt | `COMPLETED`, 97.00 USDT to the merchant, 3.00 to platform revenue |
| 7 | **Customer withdraws to their MetaMask address** | Allowlist it, enter a fresh authenticator code; `APPROVED`, then a payout hash, then arrival in MetaMask |
| 8 | **Merchant withdraws their settled proceeds the same way** | Same, drawn from what settlement delivered |
| 9 | Reconcile | Ledger and chain agree, drift inside tolerance, 0 unbalanced journals |

Step 5 is the step that had no screen until
[`MerchantOrderDetailPage.tsx`](../web/src/features/merchant/MerchantOrderDetailPage.tsx)
gained the UTR control alongside this document.

Step 9 has no route and no standalone script: `ReconciliationService` is
instantiated directly, by
[`api/scripts/m3-roundtrip.ts`](../api/scripts/m3-roundtrip.ts). Run
`npm run chain:roundtrip --workspace api` after the browser pass and record its
step 8 — note that the script performs its own deposit, sweep and withdrawal
first, so the ledger it reconciles includes that cycle as well as this one.

## Recorded run — not yet run

> **Nothing below has happened yet.** This table is the shape the record takes,
> not a result. The pass needs a browser, a funded gas wallet, test USDT in the
> hot wallet and the client's MetaMask address; it cannot be run from a test
> suite. Fill this in during the pass and commit it with the hashes, and delete
> this note when you do.

| | |
|---|---|
| Date | |
| Chain | BSC testnet (chain id 97) |
| Token | |
| Customer deposit address | |
| Deposit | |
| Sweep | |
| Order id | |
| UTR | |
| Settlement | 97.00 USDT merchant / 3.00 USDT revenue — confirm |
| Customer payout (to MetaMask) | |
| Merchant payout (to MetaMask) | |
| Reconciliation | ledger / on chain / drift / unbalanced journals |
| Address cooldown | set to 0 for the pass, restored to 24 — confirm in the audit log |
| Result | |

## What this pass proves, and what it does not

It proves that the screens can carry a sell from quote to settled rupees and
that the USDT a settlement delivers is withdrawable to a wallet the platform
does not control. The ledger assertions behind it are
[`sell-to-withdraw.e2e-spec.ts`](../api/test/sell-to-withdraw.e2e-spec.ts),
which runs on every push and needs no chain.

It does **not** prove:

- **Mainnet.** Testnet only. Three layers still hardcode chain id 97; opening
  them is a separate plan with its own recorded confirmation.
- **The fee boundary or the refusals.** A withdrawal whose fee pushes it past
  the balance, a UTR from the wrong desk, a blank UTR, a second UTR over a
  first — all covered by tests, none exercised by this pass.
- **Scheduled reconciliation.** Step 9 is on demand. The scheduled job and its
  drift alert are not in this pass.
- **Platform revenue withdrawal.** The 3.00 USDT lands in a revenue account
  with no admin withdraw grant and no route behind it.
- **Load, or two merchants racing for the same order.** One desk, one order at
  a time.
