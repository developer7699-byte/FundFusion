# Phase 1 close — manual testing

What to click and what to curl, for everything added after INT-6: the
arbitration desk on the engine, the merchant surfaces, and the M7 pass.

Earlier milestones have their own pages — [`MANUAL-TESTING-M3.md`](MANUAL-TESTING-M3.md)
(wallet on testnet), [`MANUAL-TESTING-M45.md`](MANUAL-TESTING-M45.md) (the
spine), [`MANUAL-TESTING-M5.md`](MANUAL-TESTING-M5.md) (the four dispute
outcomes against the ledger). This page does not repeat them.

Each section says **what it proves**. If a step passes for the wrong reason
it has proved nothing, so the expected failure is named too.

---

## 0. Setup

```bash
npm run db:up                                  # PostgreSQL + Redis
npm run db:migrate
npm run dev:api                                # terminal 2 — http://localhost:3001
npm run dev:web                                # terminal 3 — http://localhost:5173
npm run seed:accounts --workspace api          # terminal 4
```

`api/.env` needs, at minimum:

| Key | Why |
|---|---|
| `OTP_STATIC_DEV=246810` | Otherwise the sign-in code is random and the seeders cannot read it. The API refuses to boot with this set under `NODE_ENV=production`. |
| `JOBS_ENABLED=true` | The deposit watcher, sweeps and order clocks. **Deposits are never credited without it.** |
| `BSC_RPC_HTTP_URL`, `BSC_RPC_WS_URL`, `BSC_HD_SEED`, `USDT_CONTRACT_ADDRESS` | Custody. Half a configuration is refused outright. |

`seed:accounts` prints three sign-in-ready accounts — customer, merchant
(with an open desk) and a `SUPER_ADMIN` — with their passwords, the emailed
code and each authenticator secret. Put each secret into a TOTP app; moving
money needs a code from it, and being signed in is never enough.

It does **not** fund wallets. Deposit test USDT from MetaMask to the address
on `/customer/wallet/deposit`, or run `npm run demo:seed --workspace api`,
which funds both trading accounts.

### 0.1 Money in, from an outside wallet

The realistic test: the deposit arrives from a wallet the platform does not
control, and the only thing that credits it is the watcher.

BSC testnet has no official Tether, so the asset is this project's own
BEP-20 — `0x15511d371397aBB0348d8a21E6010DEb3a41F6AB`, symbol `USDT`, 18
decimals, documented in [`api/src/chain/test-token.md`](../api/src/chain/test-token.md).
Its whole supply sits in the gas wallet, which is the faucet. **Nothing is
ever sent to the contract address** — tokens sent there stay there.

1. **Add the token to MetaMask.** Network: BSC testnet (chain 97). Import
   tokens → Custom token → paste the contract address. Symbol and decimals
   fill themselves in.

2. **Give your MetaMask account something to send.** It starts with neither
   the token nor the gas to move it:

   ```bash
   cd api
   node --env-file=.env scripts/manual-fund.mjs 0x<yourMetaMaskAddress> 300
   node --env-file=.env scripts/manual-fund.mjs 0x<yourMetaMaskAddress> 0.02 --bnb
   ```

   Run it with no arguments first — it prints the faucet's balances and sends
   nothing.

3. **Derive the deposit address.** Sign in as the customer and open
   `/customer/wallet/deposit`. The address appears on that first visit and is
   the account's forever. Do the same on `/merchant/wallet` for the merchant.

4. **Send from MetaMask** to that address. Any amount; 150 makes the later
   arithmetic easy to read.

5. **Watch it credit.** Nothing happens for about 45 seconds: the watcher
   polls every 5 s and waits 15 confirmations. Then the balance appears in
   **Available**.

**What it proves:** no screen, route or admin action credits a balance. The
money arrived on chain from a wallet nobody here controls, and a journal —
not a column — is what made it spendable.

**If it never credits,** in this order: `JOBS_ENABLED=true` in `api/.env`
(deposits are never credited without it); the API log for
`Scheduled job "deposits" failed`, which means the RPC endpoint; and that you
sent to the derived address rather than to the token contract.

For accounts you do not want to fund by hand, the same money arrives with
`npm run fund:accounts --workspace api -- <email> 150`, which sends from the
faucet to that account's own derived address. It credits the same way,
through the watcher, because there is no other way.

---

## 1. Arbitration on the engine (INT-7)

### 1.1 Get a dispute into the queue

Either party can open one from an order screen.

1. Customer `/customer/sell` → confirm a small sell (needs a payment method
   first, at `/customer/payment-methods`).
2. Merchant `/merchant/available-orders` → accept it.
3. Customer `/customer/orders/:id` → **Raise a dispute**.

The order moves to `DISPUTED` and the escrow stays locked. It must stay
locked — a dispute never releases anything by itself.

### 1.2 The labels name the right party

Open `/admin/disputes` as the admin account.

**What it proves:** the control says who actually receives the money.
`RELEASE` runs the settlement that would have happened, so it pays the
**counterparty**; `REFUND` returns the escrow to whoever escrowed it.

| The dispute you opened | "Force Release … to" should name | "Refund Escrow to" should name |
|---|---|---|
| a **SELL** (customer selling USDT) | the **merchant** | the **customer** |
| a **BUY** (customer buying USDT) | the **customer** | the **merchant** |

Do both sides. The old screen said "to Buyer" on every order, which was
backwards on a sell — if you only test a buy, this proves nothing.

### 1.3 Ruling

Click **Force Release**, type a verification note, confirm.

- The modal closes, a toast names the dispute, and the row leaves the active
  filter.
- `/admin/dashboard` — the open-dispute count drops and escrow locked falls.
- `/admin/ledger` — **one** journal for the resolution, memo
  `dispute <id> resolved RELEASE`. Count the entries: a second journal for one
  ruling is the failure this is looking for.
- Both parties see a `Dispute resolved — RELEASE` notification in their bell.
  It was written inside the resolution transaction, so it cannot exist
  without the journal.

### 1.4 The refusals

**Already resolved.** Open the same dispute's ruling again (switch the filter
to All, you will need a still-active one to compare). Resolving a resolved
dispute returns `409` and the message appears **inside the modal**, which
stays open. A success toast here is a bug.

**SUPPORT cannot rule.** Grant the role to the customer account and sign in
as them:

```sql
-- psql against fundfusion_dev
INSERT INTO user_role (user_id, role_id)
SELECT u.id, r.id FROM "user" u, role r
WHERE u.email = 'customer@demo.test' AND r.name = 'SUPPORT';
```

They reach `/admin/disputes`, see the queue, and see **no ruling buttons** —
only the line saying resolution is SUPER_ADMIN only. A button that collects a
403 is the thing this check exists to prevent. Remove the row afterwards.

**One ruling, one payment.** Open a ruling, submit it while the API is
stopped, start the API, submit again. The same `Idempotency-Key` is sent both
times, so the engine replays rather than paying twice. Confirm in
`/admin/ledger`: still one journal.

### 1.5 What is not there

`SPLIT` and `REFUND_WITH_PENALTY` have no control on this screen — they are
reachable by API only (see `MANUAL-TESTING-M5.md`). That is deliberate and
recorded in grilling round 13 Q2.

---

## 2. The merchant surfaces

### 2.1 Notices on the notification centre

Sign in as the merchant. Settle an order, then open `/merchant/notices`.

**What it proves:** the alerts are the engine's durable rows, not a seeded
array.

- The settlement receipt is there, with the figure the ledger holds.
- Click an unread notice → it marks read, and the bell's count drops.
- **Mark all read** → the count goes to zero.
- A brand-new merchant account sees an **empty** list. An empty centre is the
  honest state; the old screen invented four notices including a commission
  credit nothing pays.

### 2.2 The desk profile

`/merchant/profile`.

- The desk name and the status under it come from
  `GET v1/p2p/merchant/desk` — not from localStorage. Check it survives a
  hard refresh and a different browser.
- **Pause desk** → "Demo only — pausing a desk is not wired on this build."
  The engine has no route that pauses a desk; a toast claiming it paused
  would be a lie.
- **Trading Ticket Limits** → Save → same honest refusal. Limits are a
  platform setting in the engine, not a desk column.
- Settlement accounts count comes from the live payment-methods read.

### 2.3 The earnings screen is a demo mock

`/merchant/earnings` carries a **Demo** badge and shows seeded numbers,
including a "1.50% commission" the platform never pays and a rupee figure
multiplied by a hardcoded 91.5 in the browser. That is the client's call in
round `phase1-close-2026-12-06` Q1 — integration comes later.

Its engine read is live and can be tested now:

```bash
TOKEN=...   # merchant access token (copy from localStorage key nx.access)
curl -s http://localhost:3001/api/v1/p2p/merchant/stats \
  -H "Authorization: Bearer $TOKEN" | jq
```

**What it proves:** the totals are summed by PostgreSQL and cross the
boundary as strings.

```json
{"success":true,"data":{
  "completedTrades":2,
  "settledUsdt":"150.500000000000000000",
  "settledInr":"14598.50",
  "platformFeesPaidUsdt":"4.515000000000000000",
  "todaySettledUsdt":"100.000000000000000000",
  "todaySettledInr":"9700.00"}}
```

Every money field must be a **quoted string**. A bare number means precision
was lost before it reached you.

Then check the scoping: call it with the *customer's* token. You get zeros,
not the merchant's totals — the read takes no desk id at all, so there is
nothing to tamper with.

---

## 3. The M7 pass

### 3.1 Rate limiting is enforced

```bash
for i in $(seq 1 11); do
  curl -s -o /dev/null -w "%{http_code} " \
    -X POST http://localhost:3001/api/v1/auth/login \
    -H 'Content-Type: application/json' \
    -d '{"email":"nobody@example.test","password":"wrong-pass-1"}'
done; echo
```

**Expect:** ten failures, then `429`. The eleventh request in a minute is
refused whether or not the password was right.

Then confirm an ordinary route is on the wider budget:

```bash
for i in $(seq 1 15); do
  curl -s -o /dev/null -w "%{http_code} " http://localhost:3001/api/health
done; echo
```

**Expect:** fifteen `200`s. If these also 429 the credential limit has leaked
onto every route, which is a denial of service, not security.

### 3.2 A request you can trace

```bash
curl -si http://localhost:3001/api/health | grep -i x-request-id
curl -si http://localhost:3001/api/health -H 'x-request-id: edge-99' | grep -i x-request-id
```

**Expect:** a generated id on the first, `edge-99` echoed on the second — so
a trace spans a proxy. A caller id with a newline or a 200-character id is
refused and replaced; log lines must not be forgeable.

Now watch the API's own output while you do anything that moves money (a
confirm, an accept, a ruling). One JSON line per request:

```
{"requestId":"…","method":"POST","path":"/api/v1/p2p/orders","status":201,"durationMs":84.2,"idempotencyKey":"…"}
```

**What must NOT be there:** the `Authorization` header, any request body, any
amount. A log holding a money figure is a second ledger nobody reconciles.

### 3.3 No API documentation in production

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3001/api/docs
# development → 200

# stop the API, then:
NODE_ENV=production npm run dev:api
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3001/api/docs
# production → 404
```

The production boot also refuses to start if `OTP_STATIC_DEV` is still set —
that refusal is itself a test worth seeing once.

### 3.4 Behind a proxy

Only relevant when something sits in front of the API. Set
`TRUST_PROXY_HOPS=1` for one load balancer; leave it `0` on a bare machine.

**What it proves:** the rate limit counts the real caller. At `0` behind a
balancer every request looks like the balancer, so ten bad sign-in attempts
lock out the whole platform. A value that is not a non-negative integer is
refused at boot rather than guessed.

---

## 4. Running the suites by hand

```bash
npm run lint && npm run typecheck
npm test --workspace api            # 690 unit tests, real PostgreSQL
npm run test:e2e --workspace api    # 95 e2e tests
npm test --workspace web            # 232 tests
npm run bundle --workspace web
```

**Run the api unit suite and the e2e suite one after the other, never at the
same time.** They share a database and are not isolated from each other;
concurrently they fail on foreign-key and unique constraints, and the
failures look like real bugs.

No test reaches the live mail provider: `jest.setup.ts` blanks
`RESEND_API_KEY`, so every run binds the logging sender. Before that, each
e2e registration posted to Resend.

---

## 5. What no amount of clicking can prove

PRD §15.7 — reconciliation clean for seven consecutive days on staging. The
job, its drift report and its tests exist; the days have to elapse on a
deployed environment with `JOBS_ENABLED=true`. It is a release gate, with the
provider key rotation and the restore drill, in [`RUNBOOK.md`](RUNBOOK.md) §4.
