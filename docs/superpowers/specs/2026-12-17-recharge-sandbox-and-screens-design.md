# Recharge: the sandbox, and the screens — design

Date: 2026-12-17
Status: **accepted** — approved 2026-12-17
Amends: `docs/superpowers/specs/2026-12-15-mobile-recharge-a1topup-design.md`
Contract: `docs/vendor/a1topup/OBSERVED-API.md` (rewritten 2026-12-17 from
observed responses)
Rounds: `recharge-sandbox-and-ui-2026-12-17`,
`recharge-sandbox-observed-2026-12-17`, `recharge-ui-shape-2026-12-17`

## Intent

Two things the 2026-12-15 slice deliberately left undone, now unblocked.

A working sandbox token arrived on 2026-12-17, so the adapter can stop being a
thing that has never spoken to its provider. And the client asked for the
screens in the same breath, reversing the Q2 decision of 2026-12-15 that
another team would wire them.

## Why now

The 2026-12-15 slice shipped **built and tested against the mock, never once
having spoken to A1Topup**, and said so in its own Blocked section. That gap
closed the moment the token worked, and closing it immediately found a
divergence that would have hung every recharge in production — see
[What the sandbox actually said](#what-the-sandbox-actually-said). The cost of
waiting was already being paid.

## Goals

- Every documented A1Topup state **observed**, not assumed.
- A customer can recharge a prepaid mobile or a DTH subscription from the app,
  see what it costs in USDT before they commit, and find the order afterwards.
- The money rules survive contact with a free-form amount field.

## Non-goals

- **Electricity, bill payment, FASTag, postpaid, landline, gas, insurance.**
  `UtilityFlow` keeps serving those four tiles as client-side demo mock under
  its Demo badge, per the 2026-11-28 UI exception. Only mobile prepaid and DTH
  become real.
- **The live prefix.** `A1TOPUP_BASE_URL` stays on `/sandbox`. Release gate
  5.4.4 is unchanged and still shut.
- **The dispute API.** Still documented, still unbuilt, for the reasons the
  2026-12-15 doc gives.
- **A plan catalogue.** A1Topup has no endpoint for one. The customer types an
  amount.

## Anti-goals

Unchanged from 2026-12-15, and one of them got closer to happening:

- Charging a customer more than the recharge is worth.
- **Refunding a recharge that later succeeds.** The sandbox exposed a live
  path to exactly this; see [Transaction not found](#transaction-not-found).
- Letting the unsigned callback settle money.
- **New:** money arithmetic in a browser. PRD §5.1 says a JavaScript number
  never holds money, and a free-form rupee field is the first place in this
  app where a screen is tempted to divide.

## What the sandbox actually said

Eight recharges, read-only probes either side, from a machine with **no IP
whitelist** — confirming the vendor's claim that the sandbox needs none.
Full table in the vendor file. What matters here:

**Confirmed as documented.** Both pending paths are reachable (`…7` resolves
to `Failure`, `…8` to `Success`), so the pending-then-settle path can be
exercised. DTH is accepted with `circlecode=0`. `Invalid Amount` below ₹10 and
`Duplicate orderid` on a replay both arrive as `Failure` with the reason in
`opid` and `txid` `"0"`. Error strings are exact literals, vendor typo
included.

**Corrected.** Pending takes **several minutes, not the documented ~1 minute**.
Both pending orders were still `Pending` four minutes in. Any test that waits
a minute and asserts will flake.

**Diverged.** `commission=1` with `format=json` returned **no `commission`,
`debited` or `balance` field on any call** — not `/api`, not `/status`, not
JSON, not the comma-separated form, not for mobile and not for DTH. Six fields
every time. The published guide documents the block, and a re-fetch of the
guide on 2026-12-17 confirmed we had read it correctly, so the divergence is
the sandbox's. The likeliest reading: the sandbox is a stub with no float to
take a commission from, and live does return the block. Unverifiable — live is
behind gate 5.4.4.

**Observed, not inferred.** `operatorcode=ZZZ` answered `Success`. The sandbox
validates no operator code at all, so it cannot catch a typo in `operators.ts`.
All 11 codes were therefore re-verified byte-for-byte against the vendor's
published table (not against our own transcription, which would only catch
drift between two of our files): **all 11 identical, no extras, no duplicates,
no omissions.**

## Approaches

### Showing a USDT figure for a free-form rupee amount (round `recharge-ui-shape` Q1)

This is the only thing that genuinely blocked the screen, and it is a money
rule problem, not a UI problem. A gift card screen never does arithmetic:
`GET /v1/store/catalogue` hands back a server-computed `usdtAmount` per pack
as a string. A recharge has no packs, and `POST /v1/recharge/orders` demands a
`shownUsdt` it then checks within 50bps.

1. **`GET /v1/recharge/quote?amountInr=299` — the server computes, the screen
   prints.** ✅ **(Q1)**
2. Add a decimal library to `web/` and divide in the browser.
3. Fixed amount presets, each quoted by the server.

Option 1 is roughly forty lines beside the existing operators route and reuses
the exact `referenceRate()` the purchase path already compares `shownUsdt`
against — so the figure on screen and the figure the server checks come from
one source by construction, not by two implementations agreeing.

Option 2 would be the first money arithmetic in a browser in this codebase, in
the one screen where a wrong figure is a wrong debit. Every float division in
`web/` today is in a demo mock against a hardcoded rate — `91.5` in the very
`UtilityFlow` screen this replaces. Note that a float would in fact land
inside the 50bps band: the tolerance is not what rejects option 2, the rule
is.

Option 3 is cheapest and wrong for this product: the presets would be our
invention, and a customer wanting to put ₹250 on a phone could not.

### What a Success with no cost figure should do (round `recharge-sandbox-observed` Q1)

1. **Treat a missing figure as zero commission.** ✅ **(Q1)**
2. Re-read a few times, then settle at zero and flag for an admin.
3. Leave it as it is — funds stay locked, an admin resolves each by hand.

Option 3 is today's behaviour and it is correct for a one-off gap: the
`COMPLETED` journal splits `LOCKED` into `EXTERNAL` (the cost) plus `REVENUE`
(the remainder), and with no `debited` there is nothing to split on. The code
comment says the next sweep will carry the block. Against this sandbox it
never does, so every successful recharge holds a customer's USDT forever.

Option 1 never overstates anything. The customer paid the amount, the phone
received the amount, and we book no margin. Understated revenue is recoverable
as a compensating journal entry, which the money rules already treat as the
normal way to correct a ledger; stuck customer funds are not recoverable by
anything except a human noticing. Option 2 is option 1 with a delay that buys
nothing once the field is known never to arrive.

What was never on the table: guessing a commission rate. A made-up margin in a
real journal is worse than a missing one.

### `Transaction not found`

1. **Treat it as a fault for a grace period, then refund.** ✅ **(Q2)**
2. Refund straight away, as it does now.
3. Never refund on it — hold at `MANUAL_REVIEW` every time.

`/status` for an `orderid` the vendor never saw answers `Failure` /
`Transaction not found` / `txid` `"0"`. That string is not in `FAULT_REASONS`,
so today it reads as a genuine rejection and refunds. Right when `place` never
reached A1Topup; wrong in one window — a submission in flight or not yet
recorded gets read back as "not found", the refund lands, and the recharge
lands after it. The customer keeps both. That is the named anti-goal, and the
three-phase claim exists to prevent precisely it.

The asymmetry decides it: waiting too long holds a customer's funds a few
extra minutes in the rare case where nothing was placed; refunding too early
is money gone. Option 3 is safe and makes an admin the settling path for an
ordinary vendor hiccup.

## The design

### `GET /v1/recharge/quote`

```
GET /v1/recharge/quote?amountInr=299
→ { amountInr: "299", rateInr: "91.50", usdtAmount: "3.267759562841530054", minAmountInr: "10" }
```

Authenticated, not money-gated: it moves nothing and reads nothing belonging
to the caller. It reuses `RechargeService`'s existing private
`referenceRate()` and `usdtForInr()`, promoted to a public `quote()` method —
the same two functions `buy()` uses, so the screen's figure and the server's
check cannot drift. Stateless: no quote is stored and none expires, because
`buy()` already re-checks `shownUsdt` within 50bps. Refuses an amount below
the floor with the same message `buy()` gives — `The smallest recharge is
₹${MIN_RECHARGE_INR}.`, reusing the constant `recharge.service.ts:373` already
validates against — so the screen learns the floor before the customer commits
rather than after.

**Builder's call, made here:** `RechargeController.operators()` currently
returns `minAmountInr: '10'` as a literal while the service validates against
`MIN_RECHARGE_INR`. Both routes should serve the constant. Two places that
must agree about a vendor floor should not be a literal and a constant.

A dead rate feed answers 503, and the screen renders the amount with no USDT
figure and a disabled pay button — the same posture `GiftCardsPage` takes when
`usdtAmount` is null.

### Settling a Success with no reported cost

In `RechargeSettlementService.complete()`, when `costInr` is null after
checking both the observed response and the row:

```
EXTERNAL = the whole locked amount        REVENUE = nothing (dropped by nonZero)
provider_cost_inr stays NULL
```

The journal is `LOCKED DEBIT total` / `EXTERNAL CREDIT total` — balanced, two
legs, and `nonZero` already drops a zero revenue leg, so the existing posting
code needs no new shape.

**`provider_cost_inr` is deliberately left NULL rather than written as the
full amount.** Writing the amount would make an unreported commission
indistinguishable from a genuine zero-commission recharge. Left null, the
column keeps its documented meaning — what the vendor actually took, null
meaning they never said — and the reconciliation query is exactly:

```sql
SELECT * FROM recharge_order WHERE status = 'COMPLETED' AND provider_cost_inr IS NULL;
```

No new column, no migration. The log line at `error` level says the same thing
for anyone watching the logs instead.

The existing guard above it is untouched: a reported cost *above* what the
customer paid still refuses the journal and holds at `MANUAL_REVIEW`, because
that is the vendor's arithmetic being wrong rather than absent.

### The `NOT_FOUND` grace

`A1TopupAdapter` maps `Transaction not found` to `RechargeFault` with reason
`NOT_FOUND`, joining the whose-fault-is-it table rather than the rejection
list. `advance()`'s existing fault handler gains the one time-box in this
design. It already holds `claim.row` in scope, so `claim.row.submittedAt` is
reachable without restructuring the phases:

- `now - submittedAt <= 10 minutes` → stay non-terminal, funds stay `LOCKED`,
  the next sweep asks again.
- beyond that → fail and refund on the ordinary path.

Ten minutes because it is comfortably past the several-minute pending window
observed on the sandbox and still bounded. The decision lives in the
settlement service, not the adapter, because `submitted_at` is the settlement
service's column and the adapter has no business reading a clock.

`Duplicate orderid` stays a rejection and is **not** given the grace: our
`orderid` is the row id, which exists once, so a duplicate means a resubmit
that `submitted_at` should already have prevented — a bug to be found, not a
condition to wait out.

One comment moves with the code. The `RechargeRejection` branch in `advance()`
currently lists "an orderid they have no record of" among the things that
refuse permanently. That case is precisely what gains the grace, so the
comment stops being true when this lands and must be corrected in the same
change — a stale comment about refund behaviour is worse than none.

### The screens

Three, all customer-side, all under the existing `/customer/utilities` tree.
`UtilityFlow` stops serving `mobile-recharge` and `dth` and keeps serving
`electricity` and `bill-payment` on mock, Demo badge intact.

**`/customer/utilities/mobile-recharge` and `/customer/utilities/dth`** — one
component, the service type from the route. The operator picker is built from
`GET /v1/recharge/operators` filtered to that service: never hardcoded, which
is the whole reason the route exists. Six mobile codes, not four buttons —
BSNL is two products and Vi is still two networks, and only the customer knows
which.

```
┌─────────────────────────────────┐
│ ‹  Mobile Recharge              │
├─────────────────────────────────┤
│ OPERATOR                        │
│ ┌────┐┌──────┐┌──────────────┐  │
│ │Jio ││Airtel││Vi (Vodafone) │  │
│ └────┘└──────┘└──────────────┘  │
│ ┌───────────┐┌──────┐┌────────┐ │
│ │Vi (Idea)  ││BSNL  ││BSNL    │ │
│ │           ││Top-up││Spcl Tff│ │
│ └───────────┘└──────┘└────────┘ │
│                                 │
│ MOBILE NUMBER        ← per op   │
│ ┌─────────────────────────────┐ │
│ │ 98765 43210                 │ │
│ └─────────────────────────────┘ │
│                                 │
│ AMOUNT (₹)          min ₹10     │
│ ┌─────────────────────────────┐ │
│ │ 299                         │ │
│ └─────────────────────────────┘ │
│ ─────────────────────────────── │
│ You pay          ≈ 3.26 USDT    │
│ Rate              ₹91.50        │
│                                 │
│ [     Pay with USDT      ]      │
└─────────────────────────────────┘
```

The number field's label comes from the selected operator's `numberLabel` and
is never a word we pick: the five DTH brands call their identifier five
different things — viewing card number, smart card number, subscriber ID,
customer ID — and "DTH number" is wrong for all of them.

Validation splits the way the server's does: a mobile number is checked
strictly, and a DTH identifier loosely, because the five brands issue
different lengths and the brand is the authority.

The USDT line is whatever `GET /v1/recharge/quote` returned, printed
untouched. It refreshes on a debounce as the amount is typed. Below the floor,
or with the feed down, the pay button is disabled and says why.

**The receipt** — where the customer lands after paying, and what the pending
wait looks like. Polls `GET /v1/recharge/orders/:id` every 3 seconds and stops
at a terminal status. Not a blocking modal: the wait runs to minutes, a modal
over that reads as a hang, and the worst outcome available is a customer who
believes it broke and recharges again.

```
┌─────────────────────────────────┐
│          ◐  In progress         │
│                                 │
│  ₹299 to 98765 43210 (Jio)      │
│                                 │
│  3.26 USDT is held while the    │
│  operator confirms. This takes  │
│  a few minutes.                 │
│                                 │
│  You can leave this screen —    │
│  we'll notify you.              │
│                                 │
│  [  View my recharges  ]        │
└─────────────────────────────────┘
```

Held funds are named as held. A customer who does not want to watch a spinner
can leave; the existing `RECHARGE` notification tells them how it ended. On
`COMPLETED` the operator reference appears; on `FAILED` the customer-safe
`errorCode` appears with the refund stated, never the vendor's `opid`, which
can name our float or our IP.

**`/customer/utilities/recharges`** — the customer's own history, from
`GET /v1/recharge/orders`, newest first, linked from the recharge screen. Its
own screen rather than folded into wallet activity: that feed is built from
ledger journals, and a pending recharge deliberately writes no journal, so it
would be invisible there during exactly the window a customer most wants to
look it up.

### Where the code goes

Mirroring the store slice: `web/src/features/recharge/recharge-adapter.ts`
holds the typed mirror of the API and every `api()` call; the screens live in
`web/src/features/customer/` beside `GiftCardsPage.tsx`. The adapter carries
no money arithmetic — it is types and fetches.

The `Idempotency-Key` is held per intent and rotated when the operator,
number or amount changes, or when a purchase resolves — the lifecycle
`GiftCardsPage` already uses, for the reason its comment gives: a POST that
timed out in flight may already have locked the customer's USDT, and a fresh
key would make the retry a second debit.

## Testing

Unit and component tests as the repo does them, plus one thing the mock cannot
give:

**The mock keeps its commission block, and a new case covers its absence.**
`MockRechargeAdapter` always returns a `debited` on a resolved success, which
is why 76 tests passed against a shape the real host does not produce. The
mock is not changed to match the sandbox — live is still expected to send the
block — but a settlement test now covers `costInr: null` on a Success and
asserts the full-amount `EXTERNAL` journal and the null `provider_cost_inr`.

**A sandbox integration test, skipped without a token.** `A1TOPUP_TOKEN`
present runs it against `/sandbox`; absent skips. It places the four outcome
digits and asserts the observed shapes. Pending assertions allow **minutes**,
per the correction above.

Never mocked: PostgreSQL in any ledger or settlement test (money rule 4).

## What is left to the builder

- Exact debounce interval on the quote; anything in the 250–500ms range.
- The mobile-number regex, as long as it matches the server's strictness and
  the DTH path stays loose.
- Whether the receipt is a route or a step within the recharge screen.
- Copy, within the constraint that no vendor `opid` and no cost figure ever
  reaches the browser.

## Open, and deliberately not blocking

Whether live returns the commission block. Unknowable until gate 5.4.4 opens.
If it does, the zero-commission path becomes the rare case it was designed to
be; if it does not, the reconciliation query above is how revenue gets booked,
and that is a conversation with the client about A1Topup's own statements
rather than a code change.
