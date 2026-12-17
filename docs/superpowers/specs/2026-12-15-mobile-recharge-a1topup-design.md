# Mobile recharge on A1Topup — design

Date: 2026-12-15
Status: **accepted** — round `recharge-a1topup-r2` answered 2026-12-15
Spec: `docs/decisions/2026-12-05-phase-2-store-and-recharge.md`, PRD §3 / §707
Contract: `docs/vendor/a1topup/OBSERVED-API.md`

## How this document came to be written

Written ahead of the answers, then corrected by them. Three rounds went onto
the questions page on 2026-12-15, were consolidated into
`recharge-a1topup-r2`, and were answered the same day.

Nine of the ten answers took the recommendation. **Q3 did not, and then
changed.** It was first answered "every tile A1Topup can serve", which was
built — 131 operator codes and the `value1`/`value2` plumbing the bill tiles
need — and revised within the hour to mobile prepaid plus DTH once the
consequences were laid out. The 120 extra codes and the biller-field plumbing
were removed rather than left dormant; see
[What is left out and why](#what-is-left-out-and-why).

## Intent

A customer with USDT in the wallet recharges an Indian prepaid mobile number
or a DTH subscription. The rupees come out of their USDT balance at a locked
rate; A1Topup puts the value on the phone or the dish; A1Topup's commission is
our revenue.

## Goals

- `POST /v1/recharge/orders` moves money through the ledger and nowhere else.
- Every state A1Topup can produce is reachable and tested, including
  pending-then-success and pending-then-failure.
- A published, example-backed contract the UI team builds against without
  reading our source.

## Non-goals

- **No UI.** Another team wires the screen (client, 2026-12-15). Nothing under
  `web/` is touched; `UtilityFlow` keeps its Demo badge until they replace it.
- **Postpaid, landline, gas, electricity, FASTag, insurance.** The vendor's
  table carries all of them — 120 further codes, 88 of them electricity
  boards. Out of scope (Q3, revised).
- No bill *fetch*. Nothing in the vendor's recharge endpoint does it.
- No dispute screen. The dispute API is documented and deliberately unbuilt —
  see [What is left out and why](#what-is-left-out-and-why).

## Anti-goals

Things that would make this a failure even if it worked:

- Charging a customer more than the recharge is worth. A ₹299 recharge costs
  the customer ₹299 of USDT and not a paisa more.
- Refunding a recharge that later succeeds. That is paying twice, and it is
  the single most expensive mistake available here.
- Letting the unsigned callback settle money.

## Constraints

From PRD §5 and the 2026-12-05 rules, none of them negotiable: the ledger is
the only truth; money mutations are atomic, idempotent and auditable under an
`Idempotency-Key`; INR is `NUMERIC(20,2)` and crosses the boundary as a
string; no provider cost field ever reaches a browser.

From the vendor: minimum ₹10; one `orderid` per recharge, ever; errors arrive
as **HTTP 200 with a plain-text body**; a 60-second timeout must be read as
pending, never as failure.

## Approaches

### How recharge reaches the provider

1. **A second `RechargeProvider` port beside `FulfilmentProvider`.** ✅ **(Q4)**
2. Bend recharge through the existing `FulfilmentProvider`.
3. No port — call A1Topup from the service.

2026-12-05 rule 1 says "two providers, two adapters, one `FulfilmentProvider`
port", so option 1 **departs from a written rule** and the departure is the
main thing a reviewer should challenge.

The rule was protecting two properties: the browser never learns which
provider is behind a purchase, and a mock sits behind the same seam so every
test and demo runs the production path. Both survive a second port. What does
not survive contact with reality is the interface itself — `fulfilment.port.ts`
is pack-shaped (`catalogue()`, `packForOrder(packId)`,
`createOrder({packId, productKeyword, amountInr})`) and A1Topup has no
catalogue endpoint and no packs. A recharge is an operator, a circle, a number
and a free amount the customer types.

Option 2 means inventing a synthetic pack id for every rupee amount a customer
might enter and a `catalogue()` that fabricates its return value. That damages
the gift card path — which moves real money today — to honour the letter of a
rule written before the interface existed. Option 3 gives up the mock, which is
the whole test strategy while the sandbox is the only safe environment.

### Where the order lives

1. **Its own `recharge_order` table and its own settlement service.** ✅ **(Q5)**
2. Widen `gift_card_order` with nullable recharge columns.
3. One shared order table, migrating `gift_card_order` into it.

`gift_card_order` carries `product_keyword`, `pack_id`, `pack_label`,
`face_value_inr`, four `secret_*` columns and a vault `source`. A recharge has
none of them, and would arrive with an operator code, a circle code and a
number that gift cards have no use for. Option 2 produces a table where every
row is half nulls and no constraint can say which half.

Option 1 duplicates roughly 150 lines of settlement logic. For money code that
is closer to a feature than a cost: the two journals sit side by side and can
be read against each other. Option 3 is the better end state and a rewrite of
a path that moves real money today — not worth it for the second feature.

### What the customer pays

1. **Exactly the recharge amount; A1Topup's commission is the `REVENUE` leg.** ✅ **(Q6)**
2. Amount plus a visible platform fee.
3. Amount, no margin.

Recharge inverts the gift card economics. A gift card is bought below face
value and sold at `customer_price`, so the margin is a markup. A ₹299 recharge
puts exactly ₹299 on the phone — the operator fixes the price, not us — and
A1Topup pays *us* a commission out of it. Our cost is **below** what the
customer pays, with no markup anywhere.

`commission=1` returns `debited` on the same response that places the recharge,
so the cost is known at purchase and needs no catalogue and no second call.

Option 2 charges more than every other recharge app in India for the identical
product, visibly, on the one screen where comparison is instant.

## The design

### Money

```
purchase    AVAILABLE → LOCKED          usdtAmount = amount / rate, rounded down
Success     LOCKED → EXTERNAL + REVENUE EXTERNAL = debited / rate; REVENUE = the remainder
Failure     LOCKED → AVAILABLE          the exact usdtAmount from the row, never a re-quote
Pending     no journal                  money stays LOCKED, shown as held
```

Identical in shape to `StoreSettlementService`, which is identical to
`withdrawal.service.ts` (2026-12-05 rule 6). `REVENUE` is a **subtraction**,
never a second division: dividing twice and rounding twice is how three legs
stop summing to zero.

`debited > amount` would make the revenue leg negative. The journal is refused,
nothing is written, the funds stay `LOCKED` and it is logged for a human —
copied from the equivalent guard in `settlement.service.ts:complete`.

### Settlement, and why the callback cannot do it

`RechargeSettlementService.advance(orderId)` runs in **three phases, each with
its own transaction**, rather than holding one across the provider call the
way `StoreSettlementService` does:

1. **Claim.** Lock the row, decide whether this is a first submission or a
   read-back, and commit `submitted_at` *before* anything goes out.
2. **Ask.** Talk to the vendor with no transaction open.
3. **Apply.** Lock again, re-check the row is still not terminal, post the
   journal.

Phase 1 exists because **a recharge is not idempotent at the vendor.** They
refuse a repeated `orderid`, so a blind second `place` after a timeout would
come back as a refusal and refund a customer whose phone may well have been
credited. Once `submitted_at` is set — committed on its own, so it survives a
crash — this service only ever reads the order back.

The split also keeps a slow operator from pinning a pooled connection.
`StoreSettlementService`'s own comment concedes it holds the order row for the
length of the provider call; A1Topup asks for a 60-second client timeout, so
the same shape would be worse here.

Journal idempotency keys (`recharge-complete:<id>`, `recharge-failed:<id>`)
are the backstop against two advances racing past the terminal check.

The vendor's callback is `?txid=<our orderid>&status=&opid=` with **no
signature, no secret and no timestamp**, and `txid` is our order id despite
the name. Anyone who guesses an order id can post a `Success`. So the callback
**only schedules an `advance`** — it is a doorbell. `/status` is the authority,
and `pollRechargeOrders` on a 60-second clock is what settles an order whose
callback never came.

This is weaker than Rooter, where HMAC-SHA256 over the raw body is verified.
It is the vendor's design and cannot be fixed from our side; what can be fixed
is never trusting it, which is what this does.

### Faults are not failures

`Low Balance`, `Invalid IP`, `Operator Down` and `Service Unavailable` arrive
as `Failure` with the reason in `opid` — the field that carries the operator's
reference on success. All four are **our** problem, not a rejected recharge.
Refunding on them would refund every in-flight order the moment our float ran
dry or somebody forgot to whitelist an IP.

The adapter raises `RechargeFault` for these and the order stays non-terminal
for the next sweep. This mirrors `TRANSIENT_4XX` in `rooter.adapter.ts`, and
the test for membership is the same: whose fault is it.

A genuine operator rejection — a wrong number, a closed account — is a
`Failure` carrying a real `opid`, and that refunds.

### Operators

`GET /v1/recharge/operators` serves the operator and circle tables from
`operators.ts` — **11 codes**, six mobile prepaid and five DTH. The UI team's
picker is server-driven so it cannot drift.

Three traps the current four hardcoded buttons already fall into. **BSNL is
two codes** (`BT` top-up, `BR` special tariff) and **Vi is still two codes**
(`V` Vodafone, `I` Idea) years after the merger — a single button for either
brand cannot say which was meant. And **every DTH brand names its identifier
differently**: viewing card number, smart card number, subscriber ID, customer
ID. Each operator therefore carries a `numberLabel`, and the caller must label
its input from that rather than picking one word for all five.

Validation follows the same split: strict for a mobile number, which has one
shape nationwide, and loose for a DTH identifier, where the five brands issue
different lengths and the brand is left as the authority.

`circleCode` is optional and defaults to `0`, which the vendor accepts as
unknown and resolves itself (Q8). A DTH subscription has no circle at all, so
a non-zero circle against a DTH operator is refused rather than silently
dropped. `0` is strictly better than any guess we
could make: number portability broke prefix-to-circle mapping years ago, so a
derived circle would be wrong some of the time and wrong in the direction of a
mis-delivered recharge.

### Capability

`UTILITY`, already in the `capability_key` enum and granted to nobody. Granted
to **`CUSTOMER` only** (Q9) — a merchant desk exists to provide liquidity, not
to recharge phones. Per-user `DENY` in `CapabilityService`
already covers a risk hold.

### Routes

| Route | Guard | Purpose |
|---|---|---|
| `GET /v1/recharge/operators` | authed | Operator + circle tables |
| `POST /v1/recharge/orders` | money gate, `Idempotency-Key`, `UTILITY` | Place a recharge |
| `GET /v1/recharge/orders` | authed | The customer's own, paged |
| `GET /v1/recharge/orders/:id` | authed, owner | One order |
| `GET /internal/recharge/callback` | none | The doorbell. Never settles |
| `GET /v1/admin/recharge/balance` | admin | Our float with the vendor |

No cost field appears on any customer-facing response. `providerCostInr` lives
on the row because the journal cannot be split without it, and is projected out
by `publicRechargeOrder` — the same arrangement as `publicGiftCardOrder`.

### The clock

`pollRechargeOrders` runs every **30 seconds**, against `pollStoreOrders`'s 60.
The store sweep is a safety net behind a signed webhook that settles the
ordinary case in about a second; this one has no such callback, so the sweep
*is* how fast a customer learns their recharge landed, and their money sits in
`LOCKED` until it does. Thirty rather than fifteen because a pending recharge
resolves in about a minute at the operator, so a faster clock would only mean
more `/status` calls answering `Pending`.

### Selecting the adapter

By environment, never by build (rule 2): `A1TOPUP_TOKEN` present selects
`A1TopupAdapter`, absent selects `MockRechargeAdapter`. `A1TOPUP_BASE_URL`
defaults to the **sandbox** prefix. Pointing it at `/recharge` is release gate
5.4.4 and stays shut until the token is rotated into the secret manager and
the server IP is whitelisted.

The mock reproduces the sandbox's digit rules, so the same tests describe both.

## What is left out and why

- **The dispute API.** Documented in the vendor file, unbuilt. A dispute can
  turn a `Success` into a `Failure` days after we settled, by which time the
  money has left `LOCKED` — the refund is a compensating journal entry against
  a closed order, which is an admin flow with its own screen and its own
  design pass. Building half of it would be worse than none.
- **Balance alerting.** `/v1/admin/recharge/balance` reads the float on
  demand. A low-float alarm belongs with the existing store alerts.
- **The other 120 operator codes**, and the `value1`/`value2` plumbing they
  need. Postpaid and landline want an STD code; Mahanagar Gas a bill group
  number; MSEDC a billing unit and processing cycle; the two insurance codes a
  policyholder's **date of birth**, which is personal data that would sit in an
  orders table. Built once and removed again when Q3 was revised, rather than
  left dormant: a nullable column nothing writes is the half-null table Q5
  rejected.

  Two things about those tiles are worth recording before anyone adds one.
  **A1Topup has no bill-fetch endpoint** — `api` takes an amount and never
  answers "what do I owe?" (still true for bills; **but see the correction
  below about plans**) — so a customer must already know their exact
  electricity bill and type it in, which every competing app does for them.
  And **88 electricity codes cannot be verified against anything**: there is
  no catalogue endpoint, and a mistyped code pays the wrong board with no
  error from the vendor. Transcribe a section only when its tile is built and
  can be run against the sandbox.

## The answers

| Q | Decision | Reverse by |
|---|---|---|
| Q3 | Mobile prepaid **and DTH** (changed from "every tile") | Adding codes to `operators.ts` |
| Q4 | A second `RechargeProvider` port | — the expensive one to reverse |
| Q5 | Its own `recharge_order` table | — needs a migration |
| Q6 | Customer pays the amount exactly; commission is revenue | Changing one journal split |
| Q7 | Pending holds `LOCKED`, never auto-refunds | — do not reverse this one |
| Q8 | `circleCode` optional, defaults to `0` | Making the DTO field required |
| Q9 | `UTILITY` to `CUSTOMER` only | One seed row |
| Q2 | Backend only; another team wires the screen | — |

## Correction, 2026-12-17

**Where this document says A1Topup has no catalogue endpoint — §Approaches,
§What is left out and why — it is wrong.** The claim was drawn from the
recharge integration guide alone, which documents four endpoints and is silent
about the rest of the vendor's surface. A separate host, `a1planapi.com`,
serves operator-and-circle detection from a mobile number, prepaid plan lists,
DTH channel packs and per-subscriber offers. See
`docs/vendor/a1topup/OBSERVED-API.md`.

What this does **not** change: the free-form amount field was still the right
call for this slice, because the plan host needs credentials nobody has
obtained and the recharge endpoint takes a rupee amount either way. Plans are
a selection aid on top of the same money path, not a different one. What it
does change is that "the customer must type an amount" was presented here as
the vendor's constraint when it was our incomplete reading of their docs.

Bill *fetch* — "what do I owe on this electricity account?" — remains absent,
and the 88 untranscribed electricity codes remain untranscribed.

## Blocked

**The token supplied on 2026-12-15 does not authenticate.** Probed read-only
against both prefixes and both `/balance` and `/status`: every call answers
`Authentication fail! Invalid token`, the same string the host returns for a
token invented for the test. A missing token answers `Paramenter is missing`,
so it is being read and rejected rather than ignored. The IP whitelist is not
the cause — the sandbox needs none, and an unwhitelisted IP answers
`Invalid IP`.

**The client expects the real token on 2026-12-16** (Q1), with the **sandbox**
as the target until then and after — `A1TOPUP_BASE_URL` defaults to
`/sandbox`, and the live prefix stays shut behind release gate 5.4.4.

Until that token lands this slice is **built and tested against the mock,
never once having spoken to A1Topup**. That gap is named here rather than
buried: the mock encodes the documented contract, and a documented contract is
not an observed one. The Rooter integration found two wire-shape assumptions
wrong only by probing; this one has had no such chance yet.

The unblock is one curl, and `docs/vendor/a1topup/probe.sh` wraps it:

```bash
curl -s "https://business.a1topup.com/sandbox/balance?token=$A1TOPUP_TOKEN"
# working → 10000.00
```

Then the sandbox digit tests run against the real host and anything the mock
got wrong surfaces at once.
