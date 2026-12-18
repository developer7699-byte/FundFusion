# Hot wallet custody on the admin panel, and the float that funds it

**Status: design, approved for planning.** Decided 2026-12-18 with the
client. Replaces the static `SAMPLE VAULT BACKING` card and the three
hardcoded vault rows on
[`web/src/features/admin/AdminWalletsPage.tsx`](../../../web/src/features/admin/AdminWalletsPage.tsx).

PRD: §8.1 custody, §8.3 sweeping and gas, §13.1 reconciliation.

---

## Why

The admin wallets screen shows `$76,440.00` of "vault backing" that is three
numbers typed into an array. Beside it sit three figures that are real — the
`LOCKED`, `BONDED` and `REVENUE` ledger sums. An operator cannot tell which is
which beyond a `DEMO` chip, and nothing on the screen answers the two
questions the person running custody actually has: **does the hot wallet have
enough USDT to pay today's withdrawals, and does the gas wallet have enough
BNB to keep sweeping?**

The second one is the dangerous question. PRD §8.3 is explicit: a dry gas
wallet halts every sweep while nothing errors and every dashboard stays
green. Today there is no dashboard that would go un-green.

Funding is the other half. The hot wallet is topped up by a person sending
USDT to it from their own wallet, and that transfer is invisible to the
system — which matters more than it sounds, because of the next section.

## The constraint that shapes the whole design

`ReconciliationService.check()` is the only check in this system whose two
sides are produced independently: our ledger, and the chain. It compares
every non-`EXTERNAL` ledger entry against the on-chain total of the hot
wallet plus every deposit address.

Platform-owned USDT sent into the hot wallet lifts the chain side and not the
ledger side. Left unrecorded, every top-up permanently widens a drift alert
that then describes nothing. An alert that is always red is an alert nobody
reads, and an unread reconciliation alert is where a real loss hides.

So a top-up is not a transfer that the dashboard happens to notice. **It is a
ledger event**, and it has to be one by construction rather than by someone
remembering to record it.

## Goals

- A `SUPER_ADMIN` sees, live from the chain: hot wallet USDT and BNB, gas
  wallet BNB, both addresses (copyable, with a BscScan link), and the current
  reconciliation figures.
- The gas wallet going low is visible before it stops the sweeps.
- USDT sent into the hot wallet from outside is credited to a platform
  `TREASURY` ledger bucket automatically, keyed by transaction, so
  reconciliation stays clean without anyone typing an amount.
- The faked custody figures leave the screen.

## Non-goals

- **Moving money out of the hot wallet from inside the app.** Withdrawal
  payouts already do that for users (`PayoutService`). An admin-initiated
  transfer needs an approval path and a second signer; it is a separate,
  more dangerous project.
- **The cold multi-sig vault.** PRD §8.3 says cold storage is topped up
  manually. No code of ours should imply it is under program control.
- **Topping the gas wallet up from the app.** It is funded with BNB by hand,
  the same way. This design only makes the level visible.
- **The fiat nodal bank accounts** lower down the same page. They stay demo
  and stay badged.

## Anti-goals

Things that would make this a failure even if it shipped and worked:

- A drift alert that becomes routine. If the normal state of this screen is a
  non-zero drift someone has learned to ignore, the work made things worse.
- Any figure on this screen computed in the browser, or parsed into a
  JavaScript number. They are decimal strings end to end (PRD §5.1).
- The hot wallet becoming sweepable, or being counted twice in
  reconciliation. See the hazard below — this is the easy mistake here.

## Constraints

- **The hot wallet must not get a `wallet_address` row.** Two services read
  that table indiscriminately. `SweepService.depositAddresses()` takes every
  row with a non-null `derivationIndex` and sweeps it to the hot wallet —
  including, if we added it, the hot wallet itself, signed with a key derived
  off `DEPOSIT_PATH` rather than `HOT_PATH`. `ReconciliationService.onChainCustody()`
  sums every row *and* the hot wallet, so the balance would be double
  counted. The watcher therefore takes the hot wallet address from its
  config, exactly as `SweepService` and `ReconciliationService` already do.
- **The chain is optional.** `USDT_CONTRACT_ADDRESS` is empty in CI and in a
  fresh testnet environment, and every chain service is `null` there
  (`ChainModule`). The new route and the new screen degrade honestly: they
  say the chain is not configured. They do not render zeros.
- Money rules, PRD §5: strings across the boundary, `NUMERIC(38,18)` for
  USDT, no balance column ever written, every movement a balanced journal.
- `accountId` on `ledger_entry` is nullable, and platform buckets already use
  that — `REVENUE` legs in `PayoutService` carry no account. `TREASURY`
  follows the same shape. No wallet or account row is created for it.

## Approaches

**A — Show the numbers, ignore the accounting.** Build the panel; let the
operator send USDT and watch it go up. Cheapest, and it puts reconciliation
permanently in the red. Rejected: it trades the only independent correctness
check in the system for a screen.

**B — Show the numbers, and have the admin record each top-up on a form.**
Amount, tx hash, reason; the form posts the `TREASURY` journal. Correct when
followed, and it depends on a person completing a second step and typing a
figure that already exists on the chain. A skipped or mistyped entry produces
exactly the drift of approach A, now disguised as a bug. Rejected.

**C — Show the numbers, and let the watcher see the transfer itself.**
Chosen. The deposit watcher already scans at the finalized head on a cycle;
it also watches the hot wallet, and credits what arrives from outside. The
amount is the chain's, nobody types it, and reconciliation balances by
construction.

C costs one enum value and its migration. Reusing `PLATFORM_FEE` was
considered and rejected: operating float and earned fees would share a bucket
nobody could separate afterwards.

---

## The design

### 1. The ledger bucket

Add `TREASURY` to the `ledger_account_type` enum in
`api/src/db/schema/enums.ts`, with a comment saying what it is: USDT the
platform owns and holds in the hot wallet, as opposed to `REVENUE`, which is
what it has earned. Generate the migration with drizzle-kit (next is `0029`).

Legs post with no `accountId`, like `REVENUE` and `EXTERNAL`.

Because `TREASURY` is not `EXTERNAL`, `ReconciliationService.ledgerCustody()`
picks it up with no change to that service at all. That is the point of
choosing it.

### 2. The watcher learns about one more address

`WatcherConfig` gains `hotWalletAddress: string`. `ChainModule` fills it from
`hotAccount(process.env.BSC_HD_SEED).address`, the same expression the sweep
and reconciliation factories already use.

In `scanOnce`, the hot wallet joins the `to`-address list passed to
`transferLogs`. Each returned log then routes three ways, compared
lowercased:

| `to` | `from` | what happens |
|---|---|---|
| a user deposit address | anything | `credit()`, exactly as today |
| the hot wallet | one of our deposit addresses | **skipped** — a sweep, already on the books |
| the hot wallet | anything else | `creditTreasury()` |

The sweep exclusion is the correctness heart of this. `TransferLog` already
carries `from`, and the deposit-address set is already loaded for the scan,
so it is a set lookup rather than new plumbing. Without it, every sweep would
be counted a second time as a top-up and the drift it caused would be exactly
the amount swept.

`creditTreasury()` posts one journal:

```
idempotencyKey  treasury-topup:${txHash}:${logIndex}
memo            hot wallet top-up ${txHash}
  TREASURY   CREDIT  <amount>  USDT   (no accountId)
  EXTERNAL   DEBIT   <amount>  USDT
```

Keyed off the chain's own identifiers, so a re-scan after a restart collides
by construction — the same property the deposit path relies on.

It writes **no `deposit` row** (that table is a user's receipt; this is not a
user's money) and **no notification**. It logs, and it records an audit row
naming the transaction and the sending address, because money entering
platform custody is an event someone will later want to find. `actorId` is
null on that row — the field is nullable and the watcher is not a person.

The cursor advances exactly as it does now, after the credits and not before.

### 3. The read route

`GET /v1/admin/custody` — **`SUPER_ADMIN` only**, `V1AuthGuard` + `AdminGuard`
+ `@RequiresAdmin()`, on `V1Controller` beside the other admin reads.

My call, and the reason: PRD §9.2 lets `SUPPORT` read operational data, and
most admin reads here use `StaffGuard`. This one is the treasury — what the
company itself holds, and how healthy its float is. It sits with the money
routes, not the support ones. (The addresses themselves are public on chain;
it is the float position that is not support's business.)

A new `CustodyReadService` in `api/src/chain/`, constructed in `ChainModule`
and `null` without a token address, added to `ChainServices` as `custody`.
`V1Controller` reaches it through `CHAIN_SERVICES`, as `WalletV1Controller`
already does.

```json
{ "data": {
  "configured": true,
  "networkCode": "BSC_TESTNET",
  "hot": {
    "address": "0x71C8…",
    "usdt": "12480.000000000000000000",
    "bnb": "0.084000000000000000"
  },
  "gas": {
    "address": "0x992B…",
    "bnb": "0.412000000000000000"
  },
  "thresholds": {
    "gasFloorBnb": "0.05",
    "gasTopUpBnb": "0.01",
    "sweepThresholdUsdt": "10.00"
  },
  "reconciliation": {
    "ledgerUsdt": "12510.00…", "onChainUsdt": "12510.00…",
    "drift": "0.00…", "tolerance": "0.01…", "clean": true
  }
} }
```

With no token configured: `{ "configured": false }` and nothing else. Every
money and balance field is a decimal string; the server does the comparing,
and `clean` is server-computed. The browser renders, it does not decide.

`thresholds` come from the existing settings (`wallet.gasFloorBnb`,
`wallet.gasTopUpBnb`, `wallet.sweepThresholdUsdt`) so the screen can mark a
low wallet against the same number the sweeper will actually refuse at,
rather than one chosen in CSS.

`reconciliation` reuses `ReconciliationService.check()` unchanged.

Note for the builder: this route makes several RPC calls per request
(`check()` walks every deposit address). It is a `SUPER_ADMIN` screen, so the
call rate is low — but do not put it on a short polling interval. Fetch on
load and on an explicit refresh.

### 4. The screen

In `AdminWalletsPage.tsx`:

- The fourth KPI card stops being `SAMPLE VAULT BACKING` and becomes **Hot
  Wallet USDT**, real, no `DemoBadge`, sitting alongside the three ledger
  cards it has always sat beside.
- `demoVaults` and the "On-Chain Vault Infrastructure (BEP-20)" table are
  **deleted** and replaced with two real rows — hot and gas — each showing
  address, copy control, BscScan link, USDT where it applies, and BNB with a
  low-balance warning when it is under `gasFloorBnb`.
- The reconciliation figures render as a strip: ledger, chain, drift,
  and a clean/drifted state. This is the screen's honest answer to "are we
  solvent", and it replaces a demo button that answered it with a 900ms
  timer.
- **"Run Demo Check" becomes "Check Reserves"** and refetches the route. It
  keeps writing its audit row, which it already does, now about something
  that happened.
- When `configured` is false the section says the chain is not configured and
  names the missing setting. It does not draw zeros.
- The fiat nodal bank table below is untouched and keeps its badge.

Follow the existing patterns on this page: `useQuery` keyed
`['admin','custody']`, `Skeleton` while pending, `AdminLoadError` on failure,
`dp2`/`AnimatedBalance` for display, `DemoBadge` only on what is still demo.

### 5. What proves it

- **Watcher, against a real Postgres** (PRD §5 rule 4 — never mock the
  database in a ledger test): a transfer from an outside address to the hot
  wallet posts one `TREASURY`/`EXTERNAL` journal; a transfer to the hot
  wallet *from* a deposit address posts nothing; a re-scan of the same block
  range posts nothing the second time; a user deposit still credits
  `AVAILABLE` as before.
- **Reconciliation**: deposit, sweep, then top-up, and `check()` reports
  `clean` with zero drift. This is the test the whole design exists for.
- **Route**: `SUPPORT` gets 403; no token address gives
  `configured: false`; every money field is a string.
- **Screen**: renders with the chain unconfigured; shows the low-BNB warning
  below the floor; shows a drift state when `clean` is false.

## Edge cases, settled

These came out of reading the design back as the builder. They are my calls,
noted so they can be checked.

**Deploying onto a hot wallet that already holds float.** Any USDT sent to
the hot wallet by hand *before* this ships arrived in a block behind the
watcher's cursor, so it will never be scanned and never credited — a
permanent drift exactly its size. That drift exists today, unrecorded; this
feature does not create it, but it would freeze it in place. So: at deploy,
run `check()` and look at the number. If it is non-zero and explained by
float already sent, post a **one-off opening `TREASURY` journal** for that
amount with a reason naming it as pre-existing float. From then on the
watcher keeps it true.

**BNB from the gas wallet to the hot wallet.** `PayoutService.ensureHotWalletCanPay()`
tops the hot wallet up with native BNB. Native transfers emit no ERC-20
`Transfer` log, so they never reach this path and cannot be mistaken for a
USDT top-up. Nothing to do; worth knowing before someone goes looking.

**A user sending USDT straight to the hot wallet.** It would be credited to
`TREASURY`, which is accurate — the platform now holds it — but it is not
what that person intended. The hot wallet address is shown only to a
`SUPER_ADMIN` and never to a user, so this takes a deliberate mistake. The
audit row names the sending address, and the correction is an ordinary
compensating journal, never an edit.

## Left to the builder

- Exact copy and layout of the custody rows and the reconciliation strip,
  within the page's existing visual language.
- Where `creditTreasury` lives — a private method on `DepositWatcherService`
  beside `credit()` is the obvious home, but splitting it out is fine if the
  class gets unwieldy.
- Whether `CustodyReadService` fetches its four balances concurrently.
- Migration file name (drizzle-kit chooses it).
