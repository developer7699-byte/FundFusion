# Recharge API — the contract

For the team wiring the screens. Nothing here requires reading our source.

Mobile prepaid and DTH, fulfilled by A1Topup. Round
`recharge-a1topup-r2` settled the decisions; the design is in
[`superpowers/specs/2026-12-15-mobile-recharge-a1topup-design.md`](superpowers/specs/2026-12-15-mobile-recharge-a1topup-design.md)
and the vendor's own contract in
[`vendor/a1topup/OBSERVED-API.md`](vendor/a1topup/OBSERVED-API.md).

> **Status, 2026-12-15.** Every example below is the shape the API returns
> today, taken from the passing test suite. The adapter behind it is the
> **mock** — the token the client supplied does not authenticate, and a real
> one is expected 2026-12-16. The mock reproduces A1Topup's sandbox digit
> rules exactly, so the contract will not change when the token lands; only
> the money becomes real.

## Three things that will bite if you skip them

1. **Never hardcode the operator list.** `GET /v1/recharge/operators` exists
   because a hardcoded list goes wrong silently. **BSNL is two codes** (`BT`
   top-up, `BR` special tariff) and **Vi is still two** (`V` Vodafone, `I`
   Idea) years after the merger. A single button for either brand cannot say
   which the customer meant, and the vendor will happily recharge the wrong
   product.

2. **Label the number field from `numberLabel`.** Every DTH brand names its
   identifier differently — viewing card number, smart card number, subscriber
   ID, customer ID. A screen that says "Mobile number" above a Tata Play field
   is how a customer types the wrong thing.

3. **A recharge is not instant.** `POST` returns `PENDING` and the money is
   *locked*, not spent. Poll the order, or let the customer leave — it settles
   within about a minute. Never show "success" off the back of the POST.

## Authentication

Every route takes the ordinary v1 bearer token. The money routes also need the
money gate, the same as deposits and withdrawals.

`POST /v1/recharge/orders` additionally requires an **`Idempotency-Key`**
header. Without one it is a 400. Reuse the same key when retrying the same
recharge and you get the original order back rather than a second recharge.

Every response is the house envelope:

```json
{ "success": true, "data": … , "meta": { "simulated": true } }
```

---

## `GET /v1/recharge/operators`

What to put in the picker. Authenticated; no money gate.

```json
{
  "success": true,
  "data": {
    "operators": [
      { "code": "RC",  "name": "Jio",                  "service": "MOBILE", "numberLabel": "Mobile number" },
      { "code": "A",   "name": "Airtel",               "service": "MOBILE", "numberLabel": "Mobile number" },
      { "code": "V",   "name": "Vi (Vodafone)",        "service": "MOBILE", "numberLabel": "Mobile number" },
      { "code": "I",   "name": "Vi (Idea)",            "service": "MOBILE", "numberLabel": "Mobile number" },
      { "code": "BT",  "name": "BSNL Top-up",          "service": "MOBILE", "numberLabel": "Mobile number" },
      { "code": "BR",  "name": "BSNL Special Tariff",  "service": "MOBILE", "numberLabel": "Mobile number" },
      { "code": "ATV", "name": "Airtel Digital TV",    "service": "DTH",    "numberLabel": "Viewing card number" },
      { "code": "STV", "name": "Sun Direct",           "service": "DTH",    "numberLabel": "Smart card number" },
      { "code": "TTV", "name": "Tata Play",            "service": "DTH",    "numberLabel": "Subscriber ID" },
      { "code": "VTV", "name": "Videocon d2h",         "service": "DTH",    "numberLabel": "Customer ID" },
      { "code": "DTV", "name": "Dish TV",              "service": "DTH",    "numberLabel": "Viewing card number" }
    ],
    "circles": [
      { "code": "0", "name": "Detect automatically" },
      { "code": "1", "name": "Punjab" },
      { "code": "2", "name": "West Bengal" }
    ],
    "minAmountInr": "10"
  }
}
```

`circles` is truncated above — 26 entries, `0` first.

**Circle is optional and mostly pointless to ask for.** `0` means "let the
operator work it out", and the vendor does. Mobile number portability broke
prefix-to-circle mapping years ago, so a dropdown here mostly invites a wrong
answer. Offer it only if you want the power-user affordance.

**Never send a circle for a DTH operator** — a dish has no telecom circle, and
it is a 400 rather than being silently ignored.

---

## `POST /v1/recharge/orders`

```http
POST /v1/recharge/orders
Authorization: Bearer <token>
Idempotency-Key: 6f1c8b40-2a7e-4f3c-9f51-9c2a0a3c1f22
Content-Type: application/json
```

```json
{
  "operatorCode": "A",
  "circleCode": "0",
  "number": "9876543211",
  "amountInr": "299",
  "shownUsdt": "2.866730584851390220"
}
```

| Field | Required | Notes |
|---|---|---|
| `operatorCode` | yes | From `/operators`. |
| `circleCode` | no | Defaults to `"0"`. Not accepted for DTH. |
| `number` | yes | Mobile number, or the DTH identifier. |
| `amountInr` | yes | **Whole rupees, as a string.** Minimum `"10"`. |
| `shownUsdt` | yes | The USDT figure your screen displayed. |

**Money is always a string.** Never a JSON number — a float cannot hold these
values exactly, and the API refuses anything that does not round-trip.

`shownUsdt` is what the customer agreed to pay. It is compared against the
figure computed server-side within a **0.5% band**: wide enough that a ticking
rate does not bounce a real recharge, narrow enough that a customer is never
debited materially more than the screen promised. Outside the band you get
`PRICE_CHANGED` with the correct figure — re-render and let them confirm.

### 201 — created

```json
{
  "success": true,
  "data": {
    "id": "ad19b33b-e414-4a6e-8208-16406e39e2bb",
    "serviceType": "MOBILE",
    "operatorCode": "A",
    "operatorName": "Airtel",
    "circleCode": "0",
    "number": "9876543211",
    "amountInr": "299.00",
    "rateInr": "104.30",
    "usdtAmount": "2.866730584851390220",
    "status": "PENDING",
    "operatorRef": null,
    "errorCode": null,
    "createdAt": "2026-12-15T18:30:00.000Z",
    "updatedAt": "2026-12-15T18:30:00.000Z"
  }
}
```

`PENDING` means **the money is locked and the vendor has not been called
yet.** A background clock submits it within 30 seconds. This is deliberate:
it means a crash between taking the money and placing the recharge is always
recoverable.

### Statuses

| Status | What it means | The money |
|---|---|---|
| `PENDING` | Accepted; not yet sent to the operator | Locked |
| `PROCESSING` | With the operator, outcome unknown | Locked |
| `COMPLETED` | Done. `operatorRef` is the operator's receipt | Spent |
| `FAILED` | Did not happen. `errorCode` says why | **Refunded in full** |
| `MANUAL_REVIEW` | Something needs a human | Locked |

`PENDING` and `PROCESSING` are both "in progress" — do not show the customer
the difference. `MANUAL_REVIEW` should read as *held*, never as failed.

**A pending recharge is never auto-refunded**, however long it takes.
Refunding one that later succeeds would pay for it twice. If a customer asks,
the honest answer is that the money is held and will either complete or come
back in full.

### Errors

| Status | Code | When |
|---|---|---|
| 400 | — | Missing `Idempotency-Key` |
| 400 | — | Unknown operator, bad number shape, paise, under ₹10, circle sent for DTH |
| 400 | `PRICE_CHANGED` | `shownUsdt` outside the band — body carries `usdtAmount` |
| 400 | — | Insufficient balance |
| 403 | — | Account lacks the `UTILITY` capability |

Validation messages are written to be shown to a customer as-is, and name the
field in the operator's own words — *"Viewing card number for Tata Play should
be the 8 to 16 digit number printed on your card."*

**Every refusal happens before any money moves.** A 400 from this route means
nothing was charged, and the message says so.

---

## `GET /v1/recharge/orders`

The caller's own, newest first. `?limit=` (default 25, max 100) and
`?offset=`. Same object shape as above.

## `GET /v1/recharge/orders/:id`

One order. **Someone else's id is a 404, not a 403** — the row carries a phone
number, and a 403 would confirm the id exists.

Poll this after a purchase. Every 5 seconds for the first two minutes is
plenty; it is normally settled inside one.

## `GET /v1/admin/recharge/balance`

Admin only. Our float with A1Topup.

```json
{ "success": true, "data": { "balanceInr": "10000.00" } }
```

Worth a dashboard tile: when this hits zero every recharge starts failing, and
the vendor reports it in a way that looks like an operator outage.

---

## What you will not find here

**No cost or margin field, anywhere.** The customer pays exactly the recharge
amount; our margin is the vendor's commission and never crosses the boundary.
There is nothing to hide on the client because nothing is sent.

**No bill fetch.** A1Topup has no "what do I owe?" call, which is why this
slice is mobile and DTH — both are amounts the customer chooses — and not
electricity or gas, which are amounts the customer would have to already know.

**No `value1`/`value2`.** The vendor's bill tiles need extra fields (STD
codes, bill group numbers). No in-scope operator does, so they do not exist.
