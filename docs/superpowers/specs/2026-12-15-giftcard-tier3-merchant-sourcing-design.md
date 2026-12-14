# Tier 3 — merchant sourcing for gift cards

**Date:** 2026-12-15
**Status:** design, approved to build
**Supersedes:** `docs/decisions/2026-12-10-own-inventory-enters-the-store.md` rule 12
("two tiers, not three") and the tier-3 non-goal in
`docs/superpowers/specs/2026-12-10-gift-cards-and-the-vault-design.md`.
**Grilling:** rounds `giftcard-tier3-merchants-r1-2026-12-15` and `-r2-` in
`questions/data.js`, summarised in `docs/decisions/grilling.md`.

## Intent

Today a customer who wants a card nobody has stock of meets a wall:
`purchase.service.ts:248` throws `409 out of stock` and the sale is lost. The
client's words: *"a customer who wants to buy should not meet an out-of-stock
wall."* Tier 3 replaces that one throw with an offer — we can go and get it —
and, if we fail to, with the customer's money back.

The wall is replaced, not hidden. Nothing about tier 3 may make the failure
case worse than the wall it replaces: today the customer keeps their money and
knows immediately. Tier 3 must still return every rupee, on a clock the
customer was shown before they agreed to anything.

## Goals

1. An out-of-stock card becomes an offer to source it, which the customer
   accepts before any money moves.
2. The accepted order reaches every desk trusted to source vouchers; the first
   to take it wins, exactly once, under contention.
3. The winning desk delivers a real code, PIN and expiry, and is paid from the
   customer's locked funds in one balanced journal.
4. A desk that misses either clock costs the customer nothing: the order
   cancels and the full locked amount returns.
5. A dead code remains the supplying desk's problem for a complaint window
   after delivery, not the platform's.

## Non-goals

- **The commission.** Deferred by the client: *"will discuss the fee and
  commission in a later part, you just focus on operation."* The split is built
  and the number is zero. See **The fee, set to zero** below.
- **Game top-ups.** Vouchers only (r2 Q4). `requiresUid` routes past tier 3
  exactly as it routes past the vault.
- **Brands the catalogue does not carry.** Tier 3 is reachable only where a
  product exists and is priced (r2 Q5). A request-for-quote marketplace is a
  different product and must not arrive disguised as a fallback tier.
- **The customer cancelling mid-wait** (r2 Q2). The two clocks are the only
  exit.
- **Any UI.** API only, by instruction. The merchant and customer screens are
  handed to the UI partner as a written contract — see **What the UI partner
  gets**.
- **Extracting a shared merchant-work engine.** Approach C below, rejected.

## Anti-goals — failure even if it works

- A customer whose money is locked with no clock running on it.
- An order delivered and cancelled, or paid twice.
- Two desks holding the same order.
- A desk paid for a code that was already spent, with nothing left to reach.
- A merchant seeing who the customer is (r2 Q6).

## Constraints

Everything in `CLAUDE.md` and PRD §5 applies unchanged. The ones this feature
leans on hardest:

- The ledger is the only truth. Every movement here is a balanced journal;
  nothing writes a balance.
- Every money operation is atomic, idempotent, auditable.
- A timeout may return funds to where they started but may **never** advance
  them to someone's benefit (PRD §6.9). Tier 3's clocks only ever refund.
- Money crosses the boundary as strings. A JavaScript `number` never holds it.
- Never mock PostgreSQL in a ledger or matching test.

## Approaches

**A. Make a tier-3 order a P2P order.** Reuse `p2pOrder` and
`merchantAssignment` literally. Rejected: a P2P order is a USDT↔INR trade built
on a quote, a frozen rate, a payee bank account and a payment proof, none of
which a voucher sourcing has. Every one of those columns goes nullable,
`ORDER_STATES` starts meaning two things, and `timeout.service.ts` — which
walks money-critical clocks today — grows a branch for a flow it was never
shaped for.

**B. A sourcing table beside the gift card order. Chosen.** One new table owns
the merchant relationship and all three clocks. The race is the P2P *pattern*
— select `FOR UPDATE`, refuse if taken, refuse self-dealing, bond, write —
copied deliberately rather than shared, because the two flows differ in bond
sizing, eligibility, settlement legs and clock lengths. Costs one table, two
enum values, one capability, five settings and one sweep.

**C. Extract a shared merchant-work engine.** Pull broadcast/race/bond/timeout
out of P2P so both callers use it. Rejected: it refactors a working,
money-critical, fully-tested engine to serve a second caller that differs in
nearly every detail, and the shared core becomes a shell with two sets of
branches. If a third caller appears, extract it then, with two real examples
in hand.

## Where it sits

Tier 3 lands **after** slice 3 Task 8, which is what first makes `buy()` a
router at all. Building it against today's provider-only `buy()` would mean
writing the router twice.

```
after Task 8   vault ──miss──► Rooter ──miss──►  409 out of stock
after tier 3   vault ──miss──► Rooter ──miss──►  409 SOURCING_AVAILABLE
                                                  └─ customer accepts ─► tier 3
```

## The flow

```
  ┌─ buy(), unchanged through every existing guard ─────────────┐
  │  replay · capability · option · top-up rules · price · rate │
  └─────────────────────────────────────────────────────────────┘
                              │
            vault claim ─miss─► provider pack ─out of stock─┐
                                                            ▼
                                        tier3Enabled? desks available?
                                                   │ no → 409 out of stock (today's wall)
                                                   │ yes
                                                   ▼
                       409 SOURCING_AVAILABLE { priceInr, usdtAmount, etaSeconds }
                       nothing charged, nothing written
                                                   │
                       customer re-submits with sourcing: true
                                                   ▼
  ┌──────────────────────── one transaction ─────────────────────────┐
  │ JOURNAL 1  giftcard:<idem>    customer AVAILABLE DR / LOCKED CR  │
  │ gift_card_order   source MERCHANT   status SOURCING              │
  │ gift_card_sourcing  status BROADCAST, accept + deliver deadlines │
  └──────────────────────────────────────────────────────────────────┘
                                                   │
                        ┌──────────────────────────┴───────────┐
                        ▼                                      ▼
            a desk accepts in time                   accept clock expires
  ┌───────────────────────────────────────┐   ┌──────────────────────────────┐
  │ JOURNAL 2  merchant AVAILABLE DR      │   │ JOURNAL 5  LOCKED DR         │
  │            merchant BONDED    CR      │   │            AVAILABLE CR      │
  │ sourcing ACCEPTED, merchant frozen    │   │ order CANCELLED, refunded    │
  └───────────────────────────────────────┘   └──────────────────────────────┘
                        │
         ┌──────────────┴───────────────┐
         ▼                              ▼
  delivers in time              deliver clock expires, or desk cancels
  ┌──────────────────────────┐  ┌───────────────────────────────────────┐
  │ JOURNAL 3                │  │ JOURNAL 5' LOCKED DR / AVAILABLE CR   │
  │  customer LOCKED    DR   │  │            BONDED DR / AVAILABLE CR   │
  │  merchant AVAILABLE CR   │  │ customer refunded, bond returned      │
  │  platform REVENUE   CR   │  │ order CANCELLED                       │
  │ code+pin+expiry sealed   │  └───────────────────────────────────────┘
  │ order COMPLETED          │
  │ BOND STAYS BONDED        │
  └──────────────────────────┘
         │
         ├─ complaint window passes in silence ─► JOURNAL 4  BONDED DR / AVAILABLE CR
         │
         └─ customer complains inside it ─► order MANUAL_REVIEW, bond frozen,
                                            admin resolves: refund from the bond
                                            (JOURNAL 6) or dismiss (JOURNAL 4)
```

## What gets built

### The schema

`gift_card_order_status` gains **`SOURCING`** and **`CANCELLED`**. The enum's
doc comment says it mirrors the provider's states one for one; that comment is
amended, because these two have no provider counterpart by construction —
tier 3 has no provider. `source` gains `'MERCHANT'` beside `'PROVIDER'` and
`'VAULT'`.

**`gift_card_sourcing`** — one row per tier-3 order, written at broadcast, not
at accept. Every tier-3 timestamp lives here so the sweep is one query:

| column | why |
|---|---|
| `orderId` unique FK | one sourcing per order, enforced by the index |
| `merchantUserId`, `merchantAccountId` | null until a desk wins |
| `payoutUsdt`, `bondUsdt` | frozen at accept, never recomputed |
| `status` | `BROADCAST` → `ACCEPTED` → `DELIVERED` / `CANCELLED` |
| `acceptDeadlineAt`, `deliverDeadlineAt`, `complaintWindowEndsAt` | the three clocks |
| `bondReleasedAt`, `cancelReason` | |

**The race is an UPDATE, not an INSERT.** The row already exists, so winning is
`UPDATE gift_card_sourcing SET merchant_user_id = $1 ... WHERE order_id = $2
AND merchant_user_id IS NULL`, taken under `SELECT ... FOR UPDATE` on that row.
Exactly one desk can move it off null. This is the same guarantee
`assignment.service.ts:59` gets from `FOR UPDATE` plus the assignment lookup,
with the uniqueness carried by a column rather than a second table.

### The settings

| key | default | why |
|---|---|---|
| `giftcard.tier3Enabled` | `0` | ships dark; one switch to stop handing money to desks, without revoking capabilities one by one |
| `giftcard.tier3AcceptWindowSec` | `240` | the client's "3–4 min, admin configured" |
| `giftcard.tier3DeliverWindowSec` | `300` | the client's "under 5 min" |
| `giftcard.tier3ComplaintWindowHours` | `24` | r2 Q1, "24h to start" |
| `giftcard.tier3CommissionBps` | `0` | the deferred fee |

### The capability

`GIFT_CARD_SOURCE`, granted per desk by an admin (r2 Q3). A desk without it
never sees a sourcing row and is refused at accept. This is deliberately not
`GIFT_CARD`, which is the customer's right to buy one.

### The routes

| route | who | does |
|---|---|---|
| `POST /v1/store/orders` | customer | unchanged, plus `sourcing: true` and the new `409 SOURCING_AVAILABLE` |
| `GET /v1/merchant/giftcard/feed` | desk | open sourcing rows: brand, denomination, payout, seconds left. **No customer identity** |
| `POST /v1/merchant/giftcard/:id/accept` | desk | the race; bonds; needs `Idempotency-Key` |
| `POST /v1/merchant/giftcard/:id/deliver` | desk | code, PIN, expiry; seals, pays, completes |
| `POST /v1/merchant/giftcard/:id/cancel` | desk | gives it up early rather than burning the clock |
| `POST /v1/store/orders/:id/complaint` | customer | inside the window only; order to `MANUAL_REVIEW` |

### The code the desk supplies

Code, PIN, and **expiry date if the voucher has one** — the client's words. The
expiry is not decoration: a sourced card carrying an expiry can be checked
against `giftcard.expiryFloorDays`, the same floor the vault claim already
applies, and a desk handing over a card expiring tomorrow is refused at
delivery rather than discovered by the customer.

**The code is fingerprinted and stored as a `vault_card` row** with status
`SOLD` and `soldOrderId` set, source brand resolved through the registry. This
is reuse, not bookkeeping for its own sake: `vault_card_fingerprint_key` is a
unique index on `CodeFingerprint`'s keyed HMAC, so a desk pasting the same code
to two orders — or a code already sitting in our own vault — is refused **by
the database**, not by a check somebody has to remember to write.

### The fee, set to zero

`giftcard.tier3CommissionBps` defaults to `0`, so `payoutUsdt` equals the
customer's full locked amount and the `REVENUE` leg is zero and dropped by
`nonZero()`. Journal 3 is therefore structurally identical to
`settlement-legs.ts`'s `sellLegs` — customer `LOCKED` debit, merchant
`AVAILABLE` credit, platform `REVENUE` credit — and `tier3Legs` is written
beside it in the same file, in the same style. When the fee is decided it is
one setting, not a re-plumb.

### The sweep

Joins `JobsService` beside the existing ones. Three passes, in order:

1. `BROADCAST` past `acceptDeadlineAt` → cancel, refund.
2. `ACCEPTED` past `deliverDeadlineAt` → cancel, refund, release bond.
3. `DELIVERED` past `complaintWindowEndsAt` → release bond.

Every one of these is idempotent on a key derived from the sourcing id, so a
sweep that runs twice posts once.

## What the UI partner gets

No screens are built. The handover is
`docs/API-TIER3-MERCHANT-SOURCING.md`, written at the end of the build and
containing: every route with request and response shapes, the error codes and
what each means to a customer, the state machine with the clocks, the exact
figures the merchant feed may show (and the customer identity it may not), and
the two screens' required states — the customer's "we can source this, buy
anyway?" prompt and waiting view with its clock, and the desk's feed row,
accept and paste-the-code form.

Known gap to flag in that document: the confirmed merchant UI has nine screens
and none mention gift cards, and the confirmed admin UI's `FORWARDED` tab draws
a **different** feature — one desk auto-assigned, an admin typing the code.
That tab's mock is superseded by this design and should be rebuilt against
these routes, not wired to them as drawn.

## Left to the builder

- Where the sourcing sweep sits in `JobsService`'s existing order.
- The exact notification copy for broadcast, accept, delivery and cancellation
  (follow the existing `GIFT_CARD` notification type).
- Whether the merchant feed is polled or pushed through the existing P2P
  gateway; polling is acceptable for the first cut.
- Response projection details, provided `providerCostInr`, the sealed code and
  the customer's identity never cross the merchant or public boundary.
