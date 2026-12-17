# Tier 3 — merchant sourcing: the API contract

**For the UI partner.** Written from the shipped routes, not from a plan.
Backend is complete and tested; no screens exist yet.

Design and the decisions behind it:
[`docs/superpowers/specs/2026-12-15-giftcard-tier3-merchant-sourcing-design.md`](superpowers/specs/2026-12-15-giftcard-tier3-merchant-sourcing-design.md).

## What this adds, in one paragraph

A customer taps buy on a card. Our own vault has none and the provider has
none. Instead of refusing the sale, the API answers **"we can go and get it —
shall we?"** and charges nothing. If the customer says yes, their USDT locks
and the order is broadcast to merchant desks. The first desk to take it puts
up a bond equal to what it will be paid, goes and buys the card, and pastes
the code back. If nobody takes it in four minutes, or the desk that took it
does not deliver within five, the order is cancelled and the customer is
refunded in full.

**Two screens are needed and neither exists today.** The customer's
offer-and-wait, and the desk's feed-and-deliver.

---

## Screen 1 — the customer

### The offer

`POST /v1/store/orders` behaves exactly as it does now, except that an
out-of-stock card may answer **409** with this body instead of a plain
refusal:

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "code": "SOURCING_AVAILABLE",
  "message": "Amazon Gift Card ₹500 is out of stock, but we can try to source it for you in about 9 minutes. Nothing has been charged. If nobody can supply it in time the order is cancelled and you are refunded in full.",
  "optionId": "amazon:500.00",
  "priceInr": "495.00",
  "usdtAmount": "4.950000000000000000",
  "etaSeconds": 540
}
```

**This is a refusal, not an order.** No money has moved, nothing is written.
Show it as an offer: the price, the wait (`etaSeconds` — both clocks added,
the honest worst case), and two buttons.

- **Buy anyway** → re-send the same request with `"sourcing": true`.
- **Cancel** → nothing to call. There is no order to abandon.

> Treat `message` as a fallback, not the design. It is written to be safe to
> display verbatim if you have nothing better, but the three figures are
> there so you can write your own copy.

### Agreeing to wait

```http
POST /v1/store/orders
Idempotency-Key: <uuid>

{ "optionId": "amazon:500.00", "sourcing": true,
  "shownPriceInr": "495.00", "shownUsdt": "4.950000000000000000" }
```

**201** with an order at `"status": "SOURCING"`, `"source": "MERCHANT"`. The
customer's USDT is now locked.

### The waiting view

Poll `GET /v1/store/orders`. The order moves:

| `status` | what to show |
|---|---|
| `SOURCING` | "Finding your card…" with the clock |
| `COMPLETED` | the code is ready — link to the reveal route |
| `CANCELLED` | "We could not source it. You have been refunded in full." |
| `MANUAL_REVIEW` | a complaint is with our team |

**The customer cannot cancel while waiting.** This was a deliberate decision
(round `-r2` Q2): once a desk is out buying the card, cancelling would leave
them holding a voucher for a sale that no longer exists. There is no route
for it and adding a button that calls nothing would be worse than having
none. The waiting screen must therefore be honest — show the clock, and say
plainly that a refund follows automatically if it runs out.

### The code

`GET /v1/store/orders/:id/code` — unchanged, owner only. A sourced card
reveals exactly like a vault or provider card. The customer cannot tell which
tier served them, and that is by design.

### "This code doesn't work"

```http
POST /v1/store/orders/:id/complaint
```

**200** `{ "underReview": "<orderId>" }`. The order moves to `MANUAL_REVIEW`
and the supplying desk's bond is frozen for an admin.

Only inside the complaint window (24h from delivery by default). Outside it:
**409 `COMPLAINT_WINDOW_CLOSED`** — the copy should send them to support.
Show the button only while the window is open; the API is the authority, so
handle the 409 anyway.

---

## Screen 2 — the merchant desk

Per round `-r2` Q6 these belong on the **existing desk screens**: gift card
rows as a second kind of row on the feed, and the paste-the-code step on the
order detail screen desks already use.

Every route below requires the **`GIFT_CARD_SOURCE`** capability. A desk
without it gets **403 "This desk is not approved to source gift cards."** —
that is a legitimate state for most desks, not an error. Hide the gift card
section entirely rather than showing an empty feed that 403s.

### The feed

`GET /v1/merchant/giftcard/feed`

```json
{ "data": [{
  "id": "6f1c…",
  "brandSlug": "amazon",
  "productName": "Amazon Gift Card",
  "faceValueInr": "500.00",
  "packLabel": "₹500",
  "payoutUsdt": "4.950000000000000000",
  "secondsLeft": 173
}] }
```

**There is no customer on this payload and there will not be one.** A desk
buys a card and pastes a code; it never needs to know who it is for. Do not
design a row that has a name on it.

`payoutUsdt` is both what the desk will be paid **and** what it must bond to
accept — say so on the row, because a desk needs to know the money is leaving
its balance before it taps.

Polling is fine for the first cut. `secondsLeft` is computed server-side at
request time; count down locally between polls.

### Taking one

```http
POST /v1/merchant/giftcard/:id/accept
Idempotency-Key: <uuid>
```

**200** `{ "accepted": "<id>" }`. The bond moves from the desk's `AVAILABLE`
to `BONDED` and the five-minute delivery clock starts.

| status | code | what happened |
|---|---|---|
| 409 | `SOURCING_ALREADY_TAKEN` | another desk was first — remove the row |
| 409 | `SOURCING_EXPIRED` | the accept clock ran out |
| 403 | `SELF_DEALING_REFUSED` | it is this desk's own order |
| 403 | — | the desk lacks `GIFT_CARD_SOURCE` |
| 400 | — | no `Idempotency-Key` |

An insufficient balance also refuses, from the ledger, before the row is
touched. Surface it as "you do not have enough available USDT to bond this".

### Delivering

```http
POST /v1/merchant/giftcard/:id/deliver
Idempotency-Key: <uuid>

{ "code": "AMZN-4K2P-99XQ", "pin": "4821", "expiresAt": "2027-06-30" }
```

`code` required. `pin` and `expiresAt` optional — the desk supplies them when
the voucher has them (round `-r2` Q6).

**200** `{ "delivered": "<id>" }`. The customer's locked funds pay the desk
in one journal and the order completes immediately.

| status | code | what happened |
|---|---|---|
| 409 | `DUPLICATE_CODE` | that code is already in our system. **Nothing was paid.** |
| 409 | `SOURCING_EXPIRED` | the delivery window closed |
| 400 | — | the voucher expires inside our expiry floor (30 days) |
| 400 | — | the code was blank |
| 403 | — | this order belongs to another desk |

`DUPLICATE_CODE` deserves real copy. It means the code is already recorded
against another order — either a mistake or an attempt to sell one card
twice — and the desk still owes this order a real card.

**The bond is not returned at delivery.** It is held for the complaint window
(24h) and released automatically after. Show it as "held until <time>" rather
than letting a desk think its money has vanished.

### Giving one up

```http
POST /v1/merchant/giftcard/:id/cancel
```

**200** `{ "cancelled": "<id>" }`. For a desk that cannot get the card after
all. The customer is refunded and the bond returned, both within about 30
seconds (the sweep interval) rather than instantly — do not show the desk a
balance that has not moved yet as an error.

---

## The states, end to end

```
                    customer taps buy
                           │
              vault ✗   provider ✗   tier 3 on?
                           │
                  409 SOURCING_AVAILABLE   ← nothing charged
                           │  "buy anyway"
                   order SOURCING, funds LOCKED
                           │
              ┌────────────┴────────────┐
       a desk accepts            4 min passes
      bond → BONDED                    │
              │                   order CANCELLED
    ┌─────────┴─────────┐         customer refunded
 delivers           5 min passes
    │                   │
 order COMPLETED   order CANCELLED
 desk paid         customer refunded
 bond still held   bond returned
    │
    ├── 24h silence ──► bond released
    └── complaint ────► order MANUAL_REVIEW, bond frozen
                              │
                     admin: REFUND → customer paid from the bond,
                                     order CANCELLED
                            DISMISS → bond released,
                                     order COMPLETED
```

## Settings an admin can change

All five are on the existing settings screen.

| key | default | |
|---|---|---|
| `giftcard.tier3Enabled` | `0` | **ships off.** With it off, an out-of-stock card refuses exactly as it always did |
| `giftcard.tier3AcceptWindowSec` | `240` | the accept clock |
| `giftcard.tier3DeliverWindowSec` | `300` | the delivery clock |
| `giftcard.tier3ComplaintWindowHours` | `24` | how long a code stays the desk's problem |
| `giftcard.tier3CommissionBps` | `0` | **zero by instruction** — the desk currently receives the whole price |

The offer never appears while `tier3Enabled` is `0`, **or** while no desk
holds `GIFT_CARD_SOURCE`. Promising to source a card nobody is allowed to go
and buy would lock a customer's money and return it four minutes later, so
the API refuses to make that promise.

## One thing to know before you start

**The confirmed admin UI's `FORWARDED` tab draws a different feature.**
`AdminGiftCardsPage.tsx` shows one desk auto-assigned by the system and an
**admin** typing the voucher code, running on `admin-store.ts`'s client-side
mock. What was built is a broadcast race where the **merchant** supplies the
code. That tab is superseded by this design, not wired to it — rebuild it
against these routes rather than connecting the mock as drawn.

There is no admin screen for the complaint queue yet either. A complaint
lands in the existing `MANUAL_REVIEW` queue (`GET /v1/admin/store/held`), and
`resolveComplaint` is reachable on the service but has no dedicated route —
flag it when you get there and we will add one.
