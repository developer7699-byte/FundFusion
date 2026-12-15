# Runbook — operating the v1 engine

PRD §14 M7. What runs, what fails quietly, and what to do when it does.

This document assumes the engine is deployed and a person is on call. For
getting it running on a laptop see [`RUNNING.md`](RUNNING.md); for driving the
screens see [`DEMO.md`](DEMO.md).

---

## 1. What is running

Every clock lives in `JobsService` and **none of them run unless
`JOBS_ENABLED=true`**. That default is deliberate: a migration must never
start watching a chain by accident. It is also the single most expensive
thing to get wrong, because nothing errors when it is off.

| Job | Interval | What stops if it does not run |
|---|---|---|
| `deposits` | 5 s | **Deposits are never credited.** A customer sends USDT and the balance never moves. |
| `orders` | 30 s | Order windows never expire. Escrow stays locked and merchants hold bonds against orders nobody will complete (PRD §6.9). |
| `sweeps` | 5 min | Deposits stay on their derived addresses. Withdrawals eventually fail for want of hot-wallet balance (PRD §8.3). |
| `notifications` | 15 s | The email leg never sends. The in-app centre is unaffected — it was written inside the money transaction. |
| `otp-purge` | daily 04:00 | `otp_challenge` grows without bound. No user-visible effect for a long time. |
| `reconciliation` | daily 03:00 | **Nobody is asking whether the ledger still matches the chain** (PRD §13.1). |
| `store-orders` | 60 s | Gift card orders that the engine's signed callback never reached stay PENDING, with the customer's USDT locked. This is a **safety net, not the settling path** — see §3 below. |

A job that throws is logged and the next tick runs; a job already running is
skipped rather than stacked.

**First question on any incident: is `JOBS_ENABLED` true on this instance?**

---

## 2. The five alerts (PRD §13.3)

### Hot wallet ceiling

*Symptom:* hot-wallet balance above the policy ceiling.

**No setting holds this figure and nothing emits this alert yet** — PRD §13.3
asks for it and v1 ships without it, so today it is a manual check of the hot
wallet's balance against whatever the business decided to hold. When it is
breached, more is held hot than a few days of payouts need, so more is
exposed to a key compromise than planned. Move the excess to cold: a
loss-limiting action, not an outage, done in business hours with two people.

The reconciliation report already reads the hot wallet's balance, so this is
the natural place to add the threshold when the figure is decided.

### Gas wallet floor

*Symptom:* gas wallet below `wallet.gasFloorBnb`.

**This fails quietly.** `SweepService` refuses to sweep without gas rather
than broadcasting a transaction that cannot be mined: it logs
`The gas wallet holds … below the … floor. Sweeping stops here` and stops.
No request errors, so nobody finds out from a user. Top the gas wallet up; sweeps resume on the
next 5-minute tick. If withdrawals are also stalled, check the hot wallet's
own gas, which is the same failure one address along.

### Reconciliation drift

*Symptom:* `ERROR [ReconciliationService] Reconciliation drift: ledger …,
chain …, drift …`.

This is the alert that matters, because its two sides are produced by
independent systems (PRD §13.1).

1. Read `unbalancedJournals` in the same line. **Non-zero means the ledger
   itself is wrong** — stop money movement and investigate before anything
   else. A balanced ledger with drift is an accounting question; an
   unbalanced one is a correctness bug.
2. Drift **negative** (chain holds less than the ledger says): an
   unauthorised withdrawal, or a sweep that moved funds somewhere unexpected.
   Treat as a security incident.
3. Drift **positive** (chain holds more): a missed credit — most often the
   deposit watcher being behind, stopped, or started at the wrong cursor. It
   usually resolves itself once the watcher catches up; if it does not, the
   deposit needs crediting through the watcher, never by hand. There is no
   route that writes a balance, and there must not be: a correction is a
   compensating journal (PRD §5 rule 1).

Never "fix" drift by editing a balance. There is no balance column to edit.

### Watcher lag

*Symptom:* the deposit watcher's cursor falling behind the finalized head.

**Also fails silently.** Deposits stop being credited and no request errors.
Check the RPC endpoint first — a dead or rate-limited node is the usual
cause, and `JobsService` logs `Scheduled job "deposits" failed`. The watcher
reads at the finalized head and advances a cursor, so it catches up on its
own once the node answers; it never needs to be rewound by hand, and must not
be rewound past a credited deposit.

### Stuck orders

*Symptom:* dispute queue depth rising, or orders sitting in one state past
their window.

Check `orders` is running. If the window genuinely elapsed, the engine
escalates to `DISPUTED` and **never releases escrow on a timeout** — that is
by design (PRD §6.9). The resolution is a person: `/admin/disputes`, a
SUPER_ADMIN, a typed reason, one journal.

---

## 3. Incidents

### A reorg reversed a deposit

The watcher credits at 15 confirmations and reverses a reorged deposit with a
compensating journal (PRD §8.2, §15 item 6). No action unless the compensating
entry is missing, which is a reconciliation drift and is handled above. The
customer sees both the credit and its reversal in their activity; that is the
honest record, not a presentation bug.

### An order will not move

Read the order's state first, then the clock that owns it. Confirm with the
party whose confirmation the state is waiting on — **whoever receives the
rupees confirms them** (PRD §6.8), and no amount of admin action substitutes
for that. If both parties are blocked, open a dispute rather than editing the
order.

### A gift card price looks wrong

Two margins exist and they compound. The **engine owns the gift card margin**
(round `rooter-selfhost-r1-2026-12-13`, Q2): it computes each customer price
from cost plus its own margin — global, or a per-product override — and that
is what the admin panel's margin control edits. Our own
`giftcard.markupBps` platform setting applies a *second* margin on top and
**defaults to zero** so it cannot.

So: check the engine's margin first (`GET /v1/admin/store/margin`), and only
then `giftcard.markupBps`. A deployment where somebody set that key non-zero
before this slice has two margins compounding, and a default is not a
migration — **set it back to 0 by hand**. There is no screen that would warn
you; the price is simply higher than the engine's own figure.

### A gift card order is stuck in PENDING

Settlement has two entry points and they fail differently.

The normal one is the engine's signed callback: it posts to
`STORE_CALLBACK_URL` the moment an order reaches a terminal state, and
`settleFrom` applies it within a second. The `store-orders` sweep is the other,
every 60 s, and it exists for exactly one failure — **a `ROOTER_WEBHOOK_SECRET`
that does not match the engine's.** That mismatch is silent on both sides: we
answer 401 to every callback and the engine records a delivery failure neither
side is watching. Orders still settle, a minute late, which is why the sweep is
never turned off.

In order:

1. **Is `JOBS_ENABLED` true?** If not, nothing settles at all and the callback
   is the only thing that ever did.
2. **Does `ROOTER_WEBHOOK_SECRET` equal the engine's effective signing
   secret** — its `WEBHOOK_SIGNING_SECRET`, or its `WEBSITE_API_SECRET` if that
   is blank? A 401 on `/api/internal/fulfillment/order-callback` in our log is
   this and nothing else.
3. **Does the engine's `ALLOWED_WEBHOOK_HOSTS` admit our host?** If not, it
   never posts at all and our log is silent.
4. **Is the order `MANUAL_REVIEW`?** Then it is not stuck: the engine is
   holding it, the money stays LOCKED on purpose, and it resolves from the
   admin panel's held queue. Refunding a held order that the engine later
   delivers pays twice.
5. **Is the order PENDING with no `provider_order_id`?** The submission has
   not landed. A provider fault retries on the next sweep; a refusal — any 4xx
   except 401, 403, 408 and 429 — has already refunded the customer and the
   order reads FAILED with the engine's own reason in `error_code`.

A 403 from the engine is our credential, not its refusal: `ROOTER_WEBSITE_SECRET`
is wrong, and every order waits, unrefunded, until it is fixed. That is
deliberate — refunding on a rotated key would cancel purchases nobody declined.

### A game top-up is held for review

A top-up is delivered **into a player's game account**, and that cannot be
undone. The engine therefore holds anything it cannot confirm rather than
calling it failed: payment clicked, final confirmation unclear, auto-retry
disabled. The order sits in the panel's held queue with the customer's USDT
**LOCKED**, and the player ID it was sent to is on the row.

Three outcomes reach us, and only the middle one needs a person:

- `FAILED / INVALID_UID` — the ID does not exist. Checked **before** the Pay
  click (`rooter_client.py:1432`), so nothing was spent at the provider and
  nothing was delivered. The customer is refunded automatically.
- `MANUAL_REVIEW` — ambiguous. This section.
- `COMPLETED` with no code — normal for a top-up. The delivery *was* the
  credit, so there is nothing to reveal; `delivery_type: DIRECT_TOPUP`.

What to do, in order:

1. **Read the player ID off the held row** and check the engine's own view:
   `GET /api/v1/admin/orders?limit=20` with the admin secret, or the Rooter
   order id on the row.
2. **Establish whether the currency landed.** The provider's shop shows the
   order; the player's account shows the balance. Until one of those says
   yes or no, do not resolve.
3. **Resolve from the panel.** `COMPLETED` recognises the money as revenue
   and takes the customer's locked USDT; `FAILED` refunds it in full. There
   is no third option and no undo — a wrong choice is reversible only by a
   hand-written compensating journal (PRD §5.1).

A top-up resolution takes **no code** — the route refuses one, because there
is nothing to seal and nothing to reveal. A voucher resolution still requires
one. Both rules live in `StoreController.resolveHeldOrder`, which can tell
the two apart by the player ID on the row; `ResolveHeldOrderDto` cannot, and
no longer tries.

**Do not turn on `STRICT_TOPUP_MANUAL_REVIEW`** without a reason to. It does
not mean "hold the uncertain ones" — ambiguity already holds, unconditionally.
It means *every* top-up waits for an admin, verified ones included
(`rooter_client.py:1940`), which is the kind of queue people learn to click
through.

### A gift card order reads COMPLETED at the engine but holds no code

The engine can report an order COMPLETED and carry no voucher code with it.
Two paths reach that state. The first is an idempotency replay: every *create*
response is serialised with `include_secrets=False`
(`core/order_engine.py:229`), so a retried submission of an order the engine
has already finished answers COMPLETED with no `code` key at all. The second
is an admin resolving a held order as delivered without typing one —
`resolve_manual_review` sets the column only `if code`, then marks the order
COMPLETED and fires its webhook regardless.

Settlement refuses to seal that. No journal is written, the customer's USDT
stays LOCKED, and the log line names the order:

```
Gift card order <id> reached COMPLETED at the provider with no voucher code to seal.
```

Sealing it would be the worse outcome — the customer would be debited, the
money recognised as revenue, and the reveal route would answer `{code: null}`
**terminally**, because COMPLETED is terminal and neither the sweep nor a
re-fired callback returns to it. Only a hand-written compensating journal
could undo it.

**Seen once, it needs nobody.** The order is still non-terminal, so the 60 s
`store-orders` sweep reads it back from `GET /api/v1/orders/{order_id}`, which
passes `include_secrets=True` (`monitor_bot/api_server.py:193`), and settles it
properly a minute later. The replay case repairs itself this way, and
`advance` also re-reads rather than trusting a terminal create reply, so a
purchase whose create response was lost still settles on the same pass.

**Seen repeatedly for the same order, the engine has completed an order it
cannot deliver.** Read it at the engine with the website secret and check
`code`:

```bash
curl -s -H "X-Website-Secret: $ROOTER_WEBSITE_SECRET" \
  http://localhost:8001/api/v1/orders/<provider_order_id> | jq '{status, code}'
```

If the code is genuinely absent, nothing was bought. Resolve the order
**FAILED** from the panel's held queue so the customer is refunded. Do not
hand-settle it and do not touch a balance — a correction is a compensating
journal (PRD §5.1).

The resolve route now refuses a COMPLETED resolution with a missing or blank
code (`ResolveHeldOrderDto`), so an admin can no longer create this state from
the panel or by `curl`. The settlement guard stays because the replay path
does not go through that route.

### Every gift card order parks, or the catalogue will not sync

The engine's Rooter account session has expired. A session is a cookie jar on
a volume, and `shop.rooter.gg` does not tell you politely when it stops
accepting one — it serves an error page or a 500.

Read the **Fulfilment Engine** tab first: `accounts_healthy` is the number
that matters. Zero healthy accounts means no account can buy and every order
parks at `QUEUED_PAUSED` with the customer's USDT **locked**, not refunded.

Known trap, fixed on 2026-12-13 and worth knowing anyway: the engine used to
report an expired session as *healthy*, because it read a `user_auth`
localStorage key that survives expiry without checking the response status.
Catalogue sync then reused the bad session and every read came back HTTP 500.
It now refuses a 4xx/5xx or an error page, never falls back to an unhealthy
session file, and retries the catalogue unauthenticated — public catalogue
pages load fine without cookies, so **a stale catalogue with healthy accounts
is a different incident from a stale catalogue with none.**

What to do:

1. **Catalogue stale, accounts healthy?** Sync one product from the panel's
   Catalogue section and read the engine alerts tab for what it said. A single
   product sync takes seconds; a full sync drives Chromium across every
   product page for minutes.
2. **Accounts unhealthy?** The session must be re-established from a fresh
   login. There is **no screen for this yet** — by decision, not by omission
   (round `rooter-selfhost-r1` Q5): the import takes a credential that can
   spend real money on the provider's shop, and it gets its own design pass.
   Until then it is a direct call against the engine by whoever runs the
   server.
3. **Do not refund the parked orders.** They are queued, not failed. Pausing
   and resuming fulfilment from the panel is how they move once an account is
   healthy again; refunding one the engine later delivers pays twice.

### A product disabled itself

The engine auto-pauses a product after repeated UI drift — the provider
changed their page and the scraper stopped trusting what it read. It shows in
the panel's stock report under **Paused by the engine**, with the reason.

**Enabling the product again is what clears the auto-pause.** There is no
separate control, and an admin looking for one will not find it. Sync that
product first and confirm the packs come back with sane prices; a product
re-enabled while the drift is real will auto-pause again.

### A brand has run out of stock

Two things can mean this, and the fix is different for each.

**The vault is empty but the provider has it.** Nothing is wrong. The router
tries our own stock first and falls through; the customer never knows. The
daily 2 a.m. housekeeping run notifies every `SUPER_ADMIN` once per brand
that has fallen to or below its `lowStockThreshold`, and goes quiet until
stock rises back above it. If you are getting the same warning every morning,
somebody is reloading to exactly the threshold — raise the threshold or load
more.

**Neither has it.** With `giftcard.tier3Enabled` at `0` (the default) the
customer gets `409 ... is out of stock`, nothing is charged, and that is the
end of it. With it at `1` they are offered merchant sourcing instead — see
the next entry.

Load stock with `POST /v1/admin/store/vault/batches`: one code per line,
duplicates rejected by line with a reason, nothing partial. The rejected
lines come back in the response — read them rather than re-pasting the whole
batch, or you will trip the fingerprint index on every line that did load.

### A customer reports a dead voucher code

**Find out where the card came from first.** `gift_card_order.source` decides
which of three paths you are on, and using the wrong one posts the wrong
journal.

- **`VAULT`** — our own stock. `POST /v1/admin/store/orders/:id/replace` with
  a reason. It voids the dead card, claims the next matching one and copies it
  onto the same order. **No money moves**: the customer already paid for what
  they are finally getting. If we have no matching card left it refunds
  instead, **at the rate frozen on the original order** — never today's — and
  marks the order `FAILED` with `DEAD_CODE_NO_REPLACEMENT`. Both outcomes
  write an audit row naming the dead card.
- **`MERCHANT`** — tier 3, sourced by a desk. The replace route refuses it on
  purpose. The customer has 24 hours from delivery (`giftcard.
  tier3ComplaintWindowHours`) to raise it themselves through
  `POST /v1/store/orders/:id/complaint`, which freezes that desk's bond. An
  admin then decides: refund pays the customer out of the bond, dismiss
  releases it. **Past the window there is no bond left to reach** — it was
  released automatically — and this becomes an ordinary support decision
  about whether the platform absorbs it.
- **`PROVIDER`** — not ours. Raise it with the provider; we never held that
  card and have no second one to give.

### A voucher code was revealed by an admin

`vault_card.exposed_at` is set the moment anybody opens a sealed code, and it
is never cleared. On a support ticket it means exactly one thing: **that code
has been outside the vault**, and whether it still has a balance is no longer
something we can assert.

A card with `exposed_at` set that is still `AVAILABLE` should not be sold.
Void it with a reason rather than leaving it in stock — the claim query does
not check `exposed_at`, deliberately (an exposed card is still a card, and
slice 3 chose not to let a reveal silently destroy inventory), so nothing
stops it being sold to a customer except somebody voiding it.

Every reveal carries the admin's id and their typed reason in `audit_log`.
If a customer says their code was already spent and `exposed_at` predates
their purchase, that is the whole answer and it is in the audit row.

### A dispute cannot be resolved

`POST admin/disputes/:id/resolve` is SUPER_ADMIN only, needs an
`Idempotency-Key`, and refuses a second resolution of the same dispute with a
409. If the screen shows a 403 the account is SUPPORT: escalate, do not widen
the role. `SPLIT` and `REFUND_WITH_PENALTY` have no screen control yet and
are reachable by API only.

### Mail is not arriving

The outbox drains from `notifications`; the in-app centre is unaffected. Check
`RESEND_API_KEY` and `MAIL_FROM` — on the shared `onboarding@resend.dev`
sender every recipient except the key owner is refused, and each one
dead-letters on first sight. A permanently refused message is marked `FAILED`
and does not block the queue.

### Someone is flooding sign-in

The credential routes allow 10 requests a minute and everything else 120
(PRD §13.5). A flood collects 429s.

**Check `TRUST_PROXY_HOPS` matches the deployment.** The limiter buckets by
client IP, which behind a load balancer is only recoverable from
`X-Forwarded-For`. Set to 0 behind a balancer, every request looks like the
balancer and ten bad attempts lock out the whole platform — the symptom is
users reporting 429s they did nothing to earn. The `otp_challenge` row holds who asked
and how many attempts failed — that is the brute-force signal, and it is why
the challenge lives in PostgreSQL rather than in a cache that forgets.

---

## 4. Release gates

These are **not** code tasks. Nothing merges them away.

1. **Seven clean reconciliation days on staging** (PRD §15.7). Starts when
   staging is deployed with `JOBS_ENABLED=true`, not before.
2. **Provider credential rotation.** Narrowed on 2026-12-13 when the engine
   came in-house: the Rooter *website* key is our own environment variable now,
   ours to generate. What is still a gate is the **Rooter shop account
   sessions** the engine drives a browser with, and the A1Topup token — both
   arrived through a chat window and are compromised. The engine must not be
   switched to `DRY_RUN=false`, and A1Topup must not be pointed at its live
   base URL, until the account sessions are re-established from a fresh login,
   the A1Topup token is in the hosting secret manager, and the server IP is
   whitelisted. See
   [`decisions/2026-12-05-phase-2-store-and-recharge.md`](decisions/2026-12-05-phase-2-store-and-recharge.md),
   [`decisions/2026-12-13-the-engine-comes-in-house.md`](decisions/2026-12-13-the-engine-comes-in-house.md)
   and `DEPENDENCIES.md` §5.4.4.
3. **`OTP_STATIC_DEV` must be absent in production.** The API refuses to boot
   with it set under `NODE_ENV=production`, so this gate enforces itself.
4. **A restore drill** (PRD §13.2). An untested backup is a belief, not a
   capability. Restore to a scratch instance and run reconciliation against
   it.

---

## 5. What v1 does not have

Named here so nobody goes looking for it at 3 a.m.

- **No alert transport.** Every signal above is a log line. Routing them to a
  pager, Sentry or a channel is deployment work, and §13.3's error tracking
  is not wired.
- **No hot wallet ceiling threshold** (above).
- **No restore drill has been run** (PRD §13.2).
- **No admin balance-correction route**, deliberately. A correction is a
  compensating journal, and the screen for it is demo-flagged until that
  route exists.
- **No screen for importing a Rooter account session.** Deliberate (round
  `rooter-selfhost-r1` Q5): it takes a credential that can spend real money on
  the provider's shop. Until it gets its own design pass, that import is a
  direct call against the engine by whoever runs the server — which is also
  the one recovery task that currently needs a shell.

---

## 6. Things that are true and worth remembering at 3 a.m.

- **No code writes a balance.** Every correction is a journal entry. If an
  instruction tells you to update a balance, the instruction is wrong.
- **Money crosses every boundary as a string.** A figure that arrived as a
  number has already lost precision; do not carry it further.
- **The quote snapshot is law.** An order settles at its quoted rate however
  far the market moved. Nothing is ever recomputed at a current rate — not
  for a receipt, not for a report, not for a dispute.
- **A timeout never releases escrow.** It escalates.
- **Two silent failures own most incidents:** the gas wallet floor and
  watcher lag. Neither raises a 500. Check them early.
