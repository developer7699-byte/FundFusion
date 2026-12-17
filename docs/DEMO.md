# Demo — driving the v1 API from the application's own screens

What M4.6 built: the customer, merchant and admin screens now talk to the v1
engine instead of the in-memory prototype. This page is how to run that by
clicking, and an honest record of what each screen shows and what it cannot.

Spec: [`PRD.md`](PRD.md). Plan: [`plans/2026-11-21-m46-ui-integration.md`](plans/2026-11-21-m46-ui-integration.md).

---

## 1. Setup

```bash
npm run db:up                 # PostgreSQL and Redis
npm run db:migrate
```

`api/.env` needs three keys beyond the chain configuration:

| Key | Why |
|---|---|
| `OTP_STATIC_DEV=246810` | Without it the API mails a **random** sign-in code and `demo:seed` cannot read it. The seed refuses to start rather than failing later with a flat "Invalid code". |
| `JOBS_ENABLED=true` | The deposit watcher, the sweeps and the order clocks are off by default so a migration never starts watching a chain by accident. Deposits are **never credited** without it. |
| `BSC_RPC_HTTP_URL`, `BSC_RPC_WS_URL`, `BSC_HD_SEED`, `USDT_CONTRACT_ADDRESS` | Custody and the testnet. Half a configuration is refused outright. |

Then:

```bash
npm run dev:api               # http://localhost:3001
npm run dev:web               # http://localhost:5173, proxies /api
npm run demo:seed --workspace api
```

`demo:seed` creates `customer@demo.test` and `merchant@demo.test`, opens a
merchant desk **through `POST /v1/p2p/merchant/desk`** rather than with raw
SQL, sends 150 test USDT to each derived address, and prints the password,
the emailed code and each authenticator secret. It refuses to run against a
database whose host is not local, because it publishes those credentials.

Put the printed authenticator secret into any TOTP app. Moving money needs a
code from it; being signed in is never enough (PRD §9.1).

---

## 2. The walk

| Step | Screen | What it does |
|---|---|---|
| 1 | `/register` | Email, password, display name → `POST /v1/auth/register` |
| 2 | `/verify-otp` | The emailed code → a session |
| 3 | `/customer/mfa/enroll` | Secret shown **once**, then confirmed. Until this is done every money screen redirects here rather than collecting a 403 |
| 4 | `/customer/wallet/deposit` | The real derived address. Credited after 15 confirmations by the watcher — there is no button that credits a balance |
| 4b | `/customer/payment-methods` | Add a bank or UPI payee via `POST /v1/wallet/payment-methods`. A sell cannot confirm without one — the customer receives the rupees, so the engine binds their payee and refuses `422 NO_PAYMENT_METHOD` otherwise (PRD §6.3) |
| 5 | `/customer/sell` | Amount → `POST /v1/p2p/quotes` → the snapshot → `POST /v1/p2p/orders` with a fresh `Idempotency-Key`. The customer's chosen (or default) payee is frozen onto the order |
| 6 | `/merchant/available-orders` | The live feed with each obligation. Refetched on the `order.broadcast` socket event. First accept wins; the loser is shown the engine's 409 |
| 7 | `/customer/orders/:id` | The one action this state allows — submit a UTR on a buy, confirm receipt on a sell — and nothing else |
| 8 | `/admin/dashboard` | Escrow locked, bonded, revenue, open disputes, orders by status |

---

## 3. What the screens show, and what they cannot

**Every figure is a string from the ledger.** No screen multiplies, sums or
rounds money. The wallet shows each bucket — available, locked, bonded,
pending — separately, because a total would mean adding them in a JavaScript
number (PRD §5.1).

Removed, because nothing behind them was real:

- the two "Continue with Google" buttons, which signed you in as a demo
  account and filled the form with a random address;
- the simulate-broadcast and simulate-confirm deposit buttons;
- the hardcoded TRC20 / ERC20 / UPI deposit addresses;
- the admin suspend-user, complete-order and refund-order buttons;
- the fabricated BILL_PAY, GIFT_CARD and RECHARGE rows in the transaction
  list, and the gift-card, utility and UPI scan-and-pay screens (PRD §3).

Still local mocks, clearly marked in `web/src/lib/merchant-store.ts`:
merchant settlement accounts, notices, earnings and the desk profile.
Notifications and support are no longer served at all: the prototype surface
behind them was removed in M0, and M6 rebuilds them on the database.

**The gap that mattered — now closed (0.3.2).** The payee's INR destination
is real: `payment_method` holds a user's bank/UPI payees, the engine freezes
the payee onto an order at the money-leg boundary (the customer's on a sell
at confirm, the merchant's on a buy at accept), and the order detail
(`GET /v1/p2p/orders/:id`) shows the payer where to send the rupees. The API
flow no longer stops where the rupees move. The approved UI still has to be
re-skinned onto this (the parked web spine does not yet read the instruction
or offer the payment-method screen), which is M6's "three roles usable end to
end".

---

## 4. What was actually run, on BSC testnet

`demo:seed` against a live API, then a full sell driven over the exact routes
and headers the screens send.

| Step | Result |
|---|---|
| Two accounts, authenticator enrolled | `customer@demo.test`, `merchant@demo.test` |
| A desk opened through `POST /v1/p2p/merchant/desk` | no SQL |
| 150 test USDT to each derived address | credited by the watcher at 15 confirmations: `Credited 150.000000000000000000 USDT` for both |
| `POST /v1/p2p/quotes` | 100 USDT → ₹9409.00 at ₹94.09, fee 3.000000000000000000 USDT |
| `POST /v1/p2p/orders` with an `Idempotency-Key` | order created, broadcast |
| `GET /v1/p2p/merchant/feed` | 1 offered, obligation 100.000000000000000000 USDT |
| accept → UTR → customer confirms receipt | `COMPLETED` |
| `GET /v1/p2p/orders` | `COMPLETED SELL role CUSTOMER` |
| `GET /v1/wallet/summary` | customer 150 → **50**, merchant 150 → **247** |

The merchant received **97**, not 100, and the platform took **3**. The
journal balances:

```
AVAILABLE   297.000000000000000000
LOCKED        0.000000000000000000
BONDED        0.000000000000000000
EXTERNAL   -300.000000000000000000
REVENUE       3.000000000000000000
```

That is PRD §15's first done-condition, met on testnet, through the routes
the screens call.

A buy followed, over the same routes with the sides reversed — the customer
submits the UTR and the **merchant** confirms receipt:

| Step | Result |
|---|---|
| `POST /v1/p2p/quotes` side BUY | 20 USDT for ₹1998.20 at ₹99.91 |
| accept → customer UTR → merchant confirms | `COMPLETED` |
| balances | customer 50 → **70**, merchant 247 → **227** |

The customer asked for 20 USDT and received exactly 20. The merchant fee was
`0.000000000000000000`, because `quote.buyFeeBps` defaults to 0 — "zero until
the business sets it", blocked on commercial decision D-01 (PRD §18). So PRD
§15's second done-condition is only half shown here: the buy-side maths is
exact, but the fee leg carries no value at the default setting. The leg
itself is covered by `settlement.service.spec.ts`.

### Not verified

- **The click-through itself.** The browser could not be driven from the
  session that produced this page, so steps 5–8 of §2 were exercised over
  HTTP with the screens' own routes, headers and idempotency keys — not by a
  person using the screens. The screens' own behaviour is covered by
  `auth-v1`, `wallet-v1`, `orders-v1` and `merchant-v1` tests.

---

## 5. A hazard found while running this

The first attempt was run with `JOBS_ENABLED` unset, so nothing credited. On
enabling it, `SweepService` swept 150 USDT out of **both** deposit addresses
and into the hot wallet, while `DepositWatcherService` credited **neither** —
its cursor starts at the finalized head, so the blocks holding those two
transfers had already passed and were never scanned.

`SweepService.sweepOnce` decided purely on an address's on-chain balance. It
did not ask whether that balance was ever recorded as a deposit or credited
to a journal. Whenever the watcher was behind, newly initialised, or was off
while a deposit landed, a customer's USDT was taken into the treasury and
never appeared in their balance.

The second run — with the watcher already live before the transfers landed —
credited both correctly, which is the run recorded above.

### Fixed, 2026-12-06

Two changes, because the obvious one does not reach the case above.

**The sweep now has a precondition.** It reads `chain_cursor` before it reads
any balance. A cursor behind the finalized head costs that pass and logs why;
no cursor at all — a watcher that has never completed a scan — throws, in the
same spirit as the gas-floor check. Sweeping is housekeeping, and it may only
move what the ledger already knows about.

**The watcher no longer opens at the head on a database holding funds.**
`cursor()` defaulted to `finalized - 1n`, which is exactly how the deposits
above ended up behind the cursor forever — and that default looks *current* to
the precondition, so the sweep guard alone would still have swept them. It now
refuses to pick a start block while any deposit address holds a balance it has
never scanned, naming `BSC_START_BLOCK` as the way to say where to begin.
Credits are idempotent per transfer (`deposit:{txHash}:{logIndex}`), so
re-scanning from too far back cannot double-credit.

Worth recording, since the original note implied otherwise: this was never
undetectable. `ReconciliationService` counts the hot wallet *and* every
deposit address against the ledger, so an uncredited deposit shows as positive
drift and the 3am job logs it. What the sweep destroyed was attribution — once
pooled into the hot wallet, the address no longer identifies the owner.

---

## 6. The customer UI round-trip (customer slice, Task 9)

The customer screens rebuilt on the v1 engine (auth, authenticator, wallet,
deposit, receive, withdraw, payment methods, buy, sell, orders) are driven
end to end with a **seeded merchant as the counterparty**. There is no
customer-facing merchant UI: the merchant side is an operator script,
`api/scripts/seed-accept-merchant.ts`.

> **Honest status.** The procedure below is complete and the script is
> written, type-checked and linted. The live testnet run itself was **not
> executed** in the session that wrote this section: it needs a running API
> with `JOBS_ENABLED=true`, a funded BSC testnet faucet (`BSC_HD_SEED`,
> `USDT_CONTRACT_ADDRESS`, a NodeReal RPC key), the chain watcher and a
> database, and none of those were configured there (no `api/.env`, no
> `DATABASE_URL`, no RPC key). So this section records **no figures from a
> run**. Section 4 above is the last real testnet record; the fill-in table
> in 6.3 is to be completed by whoever performs the run.

### 6.1 The counterparty script

```bash
# once, with the API running and api/.env configured as in section 1
npm run demo:seed --workspace api        # customer@demo.test + merchant@demo.test,
                                         # desk opened via POST /v1/p2p/merchant/desk,
                                         # 150 test USDT to each, by real deposit
npm run seed:merchant --workspace api    # serve the merchant feed until Ctrl-C
npm run seed:merchant --workspace api -- <orderId>   # or handle one order and exit
```

It signs in as `merchant@demo.test` (password and `OTP_STATIC_DEV` code as
printed by `demo:seed`; override with `MERCHANT_EMAIL`, `MERCHANT_PASSWORD`,
`SPINE_API`), makes sure the desk is open, then polls
`GET /v1/p2p/merchant/feed` and for each order:

| Side | Merchant script does | Customer does on `/customer/orders/:id` |
|---|---|---|
| SELL | `POST .../accept`, then `POST .../utr` ("paid the rupees") | confirms receipt, `POST .../confirm` |
| BUY | `POST .../accept` (locks the merchant's USDT), waits for `PAYMENT_SUBMITTED`, then `POST .../confirm` | submits the UTR, `POST .../utr` |

Accept and confirm carry a fresh `Idempotency-Key`. Money is only ever a
string in the script; nothing is computed.

### 6.2 The walk, screen by screen

Start `npm run dev:api`, `npm run dev:web`, then run `seed:merchant` in a
second terminal. In the browser at http://localhost:5173:

| # | Screen | Do | Figure to record |
|---|---|---|---|
| 1 | `/register`, `/verify-otp` | sign up a fresh customer, enter the emailed code (`OTP_STATIC_DEV`) | none |
| 2 | `/mfa/enroll` | scan the secret, confirm a code; money screens redirect here until done | none |
| 3 | `/customer/wallet/deposit` | copy the derived address; send test USDT from the faucet | address; after 15 confirmations the wallet shows the credit: AVAILABLE |
| 4 | `/customer/wallet` | read the buckets | AVAILABLE, LOCKED, BONDED, PENDING, each separately (no total, PRD §5.1) |
| 5 | `/customer/payment-methods` | add a bank or UPI payee (required to sell, else `422 NO_PAYMENT_METHOD`) | the payee shown |
| 6 | `/customer/sell` | amount, quote, place order | quote: USDT, INR, rate, platform fee; order id |
| 7 | `/customer/orders/:id` | wait for ACCEPTED then PAYMENT_SUBMITTED (script accepted and submitted its UTR); press the one offered action, confirm receipt | status `COMPLETED`; wallet AVAILABLE down by the sold USDT |
| 8 | `/customer/buy` | amount, quote, place order | quote USDT, INR, rate; order id |
| 9 | `/customer/orders/:id` | after the script accepts, submit the UTR; the script then confirms | status `COMPLETED`; wallet AVAILABLE up by exactly the bought USDT |
| 10 | `/customer/orders` | list | both orders `COMPLETED` |
| 11 | `/admin/dashboard` | staff account | escrow locked 0, orders by status |

No screen should offer an action the order's state forbids: on a SELL the
customer has no UTR field, on a BUY they have no confirm button.

### 6.3 Proof that money round-trips and the ledger balances

After both orders complete, against the same database:

```sql
-- every journal nets to zero
SELECT transaction_id FROM ledger_entry GROUP BY transaction_id
 HAVING SUM(CASE WHEN direction='CREDIT' THEN amount ELSE -amount END) <> 0;
-- expect 0 rows

-- platform revenue
SELECT COALESCE(SUM(CASE WHEN direction='CREDIT' THEN amount ELSE -amount END),0)::text
  FROM ledger_entry WHERE account_type = 'REVENUE';
```

Expected shape, from section 4: on a sell the merchant receives the sold
amount less the platform fee and the customer's AVAILABLE falls by the full
amount; on a buy the customer receives exactly the quoted USDT (merchant fee
0 while `quote.buyFeeBps` is 0, decision D-01). To be filled in by the
person who runs it:

| Item | Value |
|---|---|
| Sell: quote USDT / INR / rate / fee | _not yet run_ |
| Sell: customer AVAILABLE before / after | _not yet run_ |
| Buy: quote USDT / INR / rate | _not yet run_ |
| Buy: customer AVAILABLE before / after | _not yet run_ |
| Unbalanced journals | _not yet run_ (expect 0) |
| Platform revenue | _not yet run_ |

### 6.4 What was run in the authoring session

See section 7.

---

## 7. What was and was not run while authoring section 6

Run for real, in the worktree, with a throwaway PostgreSQL 16 container
(`ff-task9-pg`, port 55433, migrated with `MIGRATE_TARGET=test`) standing in
for the compose database:

| Gate step | Result |
|---|---|
| `npm run lint` | exit 0 (warnings only, none in the new script) |
| `npm run typecheck` | exit 0 |
| `npm test` (api jest with `--watchman=false`, then web vitest) | api **56 suites, 589 tests passed**; web **12 files, 142 tests passed** |
| `npm run test:e2e --workspace api` (`--watchman=false`) | **5 suites passed, 75 tests passed; 1 suite skipped (14 tests)** |
| `npm run build` | exit 0 |

The skipped suite is `api/test/wallet-v1.e2e-spec.ts`: it needs a custody
seed and RPC configuration (`isChainConfigured()`), absent here, so the
deposit-address paths were not exercised end to end.

**Not run, and why:**

- **The live testnet buy and sell (section 6.2) and the ledger figures
  (6.3).** No `api/.env`, no BSC RPC key, no faucet seed, no running chain
  watcher. Nothing in 6.3's table was observed.
- **`npm run seed:merchant` against a live API.** It was started once; it
  reached whatever was listening on `localhost:3001`, which was not this
  API (`POST /auth/login -> 404: Cannot POST /api/v1/auth/login`), so it
  could not sign in. The script is therefore verified only by type-check
  and lint, not by a run.
- The compose stack's own containers (`fundfusion-postgres`,
  `fundfusion-redis`) were already running but publish no host ports in this
  environment, so `docker compose up` could not be used; the throwaway
  container above was used instead.

Also note that the route names in section 2's table (`/enrol-authenticator`,
`/customer/wallet/payment-methods`) predate the customer-slice router; the
current paths are `/mfa/enroll` and `/customer/payment-methods`, as in 6.2.

---

## 8. The admin screens (INT-6)

The operator console reads the v1 engine. Every figure on the live columns
below is a string the ledger produced; nothing on these screens sums, scales
or rounds money, and no admin control writes a balance.

| Screen | Live, from the engine | Still demo mock |
|---|---|---|
| `/admin/dashboard` | `GET admin/overview` — escrow locked, bonded, cumulative revenue (all via `dp2`), open disputes, orders by status | 24h volume, net-fee rupee approximation, growth percentages, settlement and merchant queues |
| `/admin/users` | `GET admin/users` — identity, status, email-verified and authenticator-enrolled timestamps | KYC tier, vault balance, total settled, Suspend, Reset password/2FA, balance correction |
| `/admin/orders` | `GET admin/orders` — order id, side, status, USDT and INR amounts, customer rate, platform fee, buyer and desk names | rail/UTR column, emergency contract overrides |
| `/admin/ledger`, `/admin/transactions`, `/admin/security` | `GET admin/ledger` and `GET admin/audit` — journal entries newest-first with direction, account type and memo; audit rows with actor, action, entity and reason | — |
| `/admin/disputes` | `GET admin/disputes` — the queue, including `UNDER_REVIEW`; `POST admin/disputes/:id/resolve` — a `SUPER_ADMIN` rules `RELEASE` or `REFUND` and the engine posts the journal (INT-7) | `SPLIT` and `REFUND_WITH_PENALTY` (no control on the confirmed screen), the "paid via" rail and the trade chat transcript |
| `/admin/settings` | — | the whole screen. `GET/PUT admin/settings` exist, but the engine's setting model and this screen's fields do not line up; wiring it would have meant inventing fields. INT-7 pruned the unused adapter call rather than leave dead surface behind a live route |
| `/admin/merchants`, `/admin/settlements`, `/admin/wallets`, `/admin/support`, `/admin/gift-cards` | — | out of PRD §3 or unbacked in v1; client-side mock under the 2026-11-28 UI exception |

**The role gate.** The admin surface admits `SUPPORT` and `SUPER_ADMIN`,
mirroring the server's `StaffGuard`; a customer or merchant who deep-links
into it is sent to their own dashboard. Writes stay narrower than reads — a
dispute resolution is `SUPER_ADMIN` only, enforced by `AdminGuard` on the
server, not by the screen. A read that is refused renders "Admin / staff
access required", never an empty list: an operator must never read a 403 as
"nothing to see".

**Ruling on a dispute (INT-7).** The two controls on an active case post to
the engine with an `Idempotency-Key` minted when the modal opens, so a retry
of the same ruling replays rather than paying twice. The party each control
names is derived from the order's side, because `RELEASE` runs the settlement
that would have happened — paying the merchant on a SELL and the customer on a
BUY — while `REFUND` returns the escrow to whoever escrowed it. A `SUPPORT`
account sees the queue and no ruling control, mirroring the server's
`AdminGuard`; a refusal (403, or 409 on an already-resolved case) is shown in
the modal, which stays open. On success the queue and the dashboard's open
count refetch, and both parties are notified inside the resolution
transaction.

**Mock controls do not claim success.** Suspend, Reset password/2FA, the
killswitches and maintenance mode toast "Demo only — not wired to the
engine". Balance correction is mock by design and stays that way: it uses a
JavaScript number and writes no journal, so it can never go live as written
(PRD §5 rules 1 and 3).

**Signing in as an operator.** `npm run seed:accounts --workspace api`
creates three sign-in-ready accounts — customer, merchant and a
`SUPER_ADMIN` — and prints their credentials and authenticator secrets.
`demo:seed` does not: it creates only the two trading accounts, so the admin
screens cannot be reached with it alone.

**Not run:** the admin screens were exercised by their own vitest suites
against a mocked `api()`, not by an operator clicking through a live
engine.

---

## 9. The notification centre (M6)

The bell reads the engine. `web/src/lib/notifications.ts` no longer holds a
seeded array — the hook's shape is unchanged, so the centre page, the services
menu badge and the mobile layout badge were not touched, but everything behind
it is a server read.

| Event | Who is told | Email |
|---|---|---|
| A deposit is credited (15 confirmations, finalized head) | the depositor | yes |
| An order settles | both parties | yes |
| A dispute is resolved | both parties | yes |

**The row commits with the journal.** `NotificationService.post(input, tx)`
takes the caller's transaction handle, the way `PostingService.post` does, and
is called from inside the transactions that already existed in
`SettlementService`, `ResolutionService` and the deposit watcher. A receipt
cannot outlive a rolled-back journal, and a credit cannot happen silently.
The deposit path additionally skips the notification when the posting replays,
so re-scanning a block does not tell anyone twice.

**Delivery is an outbox, not a queue product.** The email leg lives in columns
on `notification` (`email_state`, `attempts`, `next_attempt_at`,
`delivered_at`). `JobsService.deliverNotifications` claims a bounded batch with
`FOR UPDATE SKIP LOCKED`, counts the attempt and pushes the backoff *inside the
claiming transaction*, then sends. A process that dies mid-send therefore
retries after its backoff with the attempt already counted — delivery is **at
least once**, which is the honest guarantee for any outbox. After five failures
a row becomes `FAILED`: a dead letter an operator can query, not a queue that
spins. One row failing never stops the pass.

No Redis and no BullMQ. Neither is installed; Redis runs in compose unused.
They are the upgrade path for a second API instance, and the write side — the
part that cannot be retrofitted — does not change when they arrive.

**Email, and what it can reach.** `EMAIL_SENDER` is bound once for the whole
process (`EmailModule`), chosen by environment: with no `RESEND_API_KEY` the
message goes to the application log, which is the right binding for testnet —
the seeded demo accounts are not real mailboxes. With a key set, mail goes
through Resend.

Until the client supplies a **domain**, `MAIL_FROM` stays unset and mail is
sent as `onboarding@resend.dev`, Resend's shared sender. That address delivers
**only to the address that owns the API key**; every other recipient is
refused with a 403. The system treats that correctly rather than hopefully:
`ResendEmailSender` raises `PermanentEmailError` for any 4xx that is not a
429, and the outbox dead-letters such a row on its **first** attempt instead
of spending five tries and an hour of backoff rediscovering the same answer.
A 429 or a 5xx is still transient and still retried, and sends are paced to
Resend's two-per-second limit inside the adapter, so a drained batch does not
walk into a wall of rate-limit errors.

The in-app channel is unaffected by any of this — it was delivered when it
committed.

**Removed:** the seeded notification array, including the "Amazon Voucher
Delivered" row, which advertised a gift-card feature PRD §3 excludes from v1.
An empty centre is now the honest state for a new account.

---

## 10. The merchant surfaces, and what stays mock (phase-1 close)

| Screen | Live, from the engine | Still demo mock |
|---|---|---|
| `/merchant/notices` | `GET v1/notifications` — the same durable rows the bell reads; mark one read, mark all read | — |
| `/merchant/profile` | `GET v1/p2p/merchant/desk` — desk name and status; `GET v1/wallet/payment-methods` — settlement accounts | pausing a desk and per-desk trading limits (no engine route; both toast "not wired"), rating and tier |
| `/merchant/earnings` | — | the whole screen, by the client's answer in round `phase1-close-2026-12-06`. Its engine read exists — `GET v1/p2p/merchant/stats` — and is integrated later |

**`GET v1/p2p/merchant/stats`** returns `completedTrades`, `settledUsdt`,
`settledInr`, `platformFeesPaidUsdt` and today's figures, scoped to the
caller's own assignments. PostgreSQL does the addition and the sums cross the
boundary as strings, because a browser may not add money (PRD §5.1).

There is deliberately **no merchant commission figure**. The merchant's margin
is their own spread, realised in rupees outside the system (PRD §6.4) — on a
buy the merchant *pays* the platform a fee. The mock earnings screen still
shows a "1.50% commission" and converts USDT at a hardcoded 91.5 in
JavaScript; that is why it carries a demo badge.

---

## 10b. The store, slice 3 — the vault and the third tier

What a reviewer can see, and what is still mock.

**Three tiers, and a customer cannot tell which served them.** A purchase
names an option (`<brandSlug>:<faceValueInr>`), and `buy()` tries our own
vault first, the provider second, and merchant desks third. The response
carries no field saying which — deliberately, decision rule 2. The only
visible difference is timing: a vault sale returns `COMPLETED` immediately,
a provider order sits at `PENDING` until the engine settles it, and a
sourced one sits at `SOURCING` until a desk delivers.

**The vault is live on the admin screen.** `GET /v1/admin/store/vault` is
**`SUPPORT`-readable, without the money columns** — a support agent needs to
see which card served which order to answer a ticket, and does not need to
see what we paid for it (rule 18). A `SUPER_ADMIN` gets the same rows plus
`costInr`, `priceInr`, the margin and a totals strip. The `INVENTORY` tab on
`AdminGiftCardsPage.tsx` reads all of it: the list is paged and filtered by
the API (a sealed code is not in the browser to search, so the box searches
brands), every figure on the screen is a server-computed string, the stock
tile is the response's own `summary`, and loading, voiding, revealing and the
low-stock threshold are the real routes. At `SUPPORT` the money columns, the
totals strip and every mutation are simply absent — a complete screen, not a
broken one.

**The reveal is privileged and it leaves a mark.** `POST
/v1/admin/store/vault/:id/reveal` requires a typed reason, writes an audit
row naming the admin, and stamps `exposed_at` on the card — permanently. The
admin list never decrypts; it renders a stored mask.

**Tier 3 is off.** `giftcard.tier3Enabled` is `0` and no desk holds
`GIFT_CARD_SOURCE`, so an out-of-stock card refuses exactly as it did before
(`DEPENDENCIES.md` §5.4.8). To demonstrate it: grant the capability to a desk
through `POST /v1/admin/capabilities/grant`, set the switch to `1`, and buy a
denomination neither source holds. Nothing is charged until the customer
re-submits with `sourcing: true`.

**Nothing on the merchant side is built.** The routes exist and are tested;
`web/src/features/merchant/` has no gift card screen. The contract for
building them is `docs/API-TIER3-MERCHANT-SOURCING.md`.

## 11. The M7 pass — what is enforced, and what a soak must still prove

### Enforced now

| Baseline (PRD §13.5, §13.3) | Where |
|---|---|
| API rate limiting | `ThrottlerGuard` as an `APP_GUARD`; 120 requests a minute |
| OTP / credential rate limiting | `@Throttle` on register, login, their verify routes, and MFA begin/confirm — 10 a minute |
| Limits bucketed by the real caller | `TRUST_PROXY_HOPS`; 0 trusts no `X-Forwarded-For`, 1 is right behind one balancer |
| Request traceable end to end | `RequestContextMiddleware` — a request id on every response, the `Idempotency-Key` in the log line, no body, no token, no amount |
| No API documentation in production | `shouldMountDocs()`; `api/docs` is development only |
| Tests never reach a live provider | `jest.setup.ts` blanks `RESEND_API_KEY`; the suite was posting to Resend on every registration |
| Runbook | [`RUNBOOK.md`](RUNBOOK.md) |

### Where the definition of done (PRD §15) is proven

| # | Requirement | Evidence |
|---|---|---|
| 1 | Sell-side math exact | `p2p/settlement.service.spec.ts` — "100 USDT at ₹97 yields ₹9,700 … 97.00 to the merchant and 3.00 to revenue" |
| 2 | Buy-side math exact, fee from the merchant | same file — "the platform fee posts from the merchant in the settlement journal" |
| 3 | Only the obligation is bonded | `p2p/assignment.service.spec.ts` — "bonds exactly the obligation, not the buffer" |
| 4 | Five accept, one wins | `p2p/concurrency.spec.ts` — "yields exactly one winner", "tells the other four ORDER_ALREADY_ASSIGNED" |
| 5 | Receiver timeout escalates, never releases | `p2p/timeout.service.spec.ts` — "receiver silence escalates to DISPUTED and never releases escrow" |
| 6 | A reorged deposit is reversed by journal | `chain/reversal.service.spec.ts` — "reverses by compensating journal, never by deleting the original" |
| 7 | **Seven clean reconciliation days on staging** | **Not provable by any commit.** The job, its drift report and its tests exist; the seven days have to elapse on a deployed environment |

Alongside these, `ledger/invariant.spec.ts` runs random sequences of deposits,
locks, bonds, releases, settlements and refunds and asserts every journal sums
to zero with no negative balance — the layer PRD §13.4 calls the highest-value
one. Every ledger and matching test runs against real PostgreSQL; none mock it.

### Known gaps, carried as release gates

1. **The seven-day soak** (§15.7) — starts when staging is deployed with
   `JOBS_ENABLED=true`.
2. **Provider key rotation** before Rooter leaves `DRY_RUN` or A1Topup is
   pointed at its live URL.
3. **No alert transport.** The five §13.3 signals are log lines; routing them
   to a pager or Sentry is deployment work, and error tracking is not wired.
4. **No hot wallet ceiling threshold.** No setting holds the figure, so it is
   a manual check today.
5. **No restore drill has been run** (§13.2).
6. **Sessions live in `localStorage`.** Standard for this shape of app and
   exposed to XSS; moving to httpOnly cookies is a change to every call site
   and a decision the client has not been asked for.
7. **`SPLIT` and `REFUND_WITH_PENALTY`** are API-only — no control on the
   confirmed arbitration screen (round 13 Q2).
