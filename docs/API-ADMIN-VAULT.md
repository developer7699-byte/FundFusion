# The admin vault: the API contract

**Status: built.** The in-house voucher stock behind the admin gift card
screen's `INVENTORY` tab. The tab reads these routes —
`web/src/features/admin/AdminGiftCardsPage.tsx`, with the calls in
`admin-adapter.ts` and the screen's behaviour pinned in
`admin-vault.test.tsx`. This document stays as the contract they are held to.

Design:
[`docs/superpowers/specs/2026-12-10-gift-cards-and-the-vault-design.md`](superpowers/specs/2026-12-10-gift-cards-and-the-vault-design.md).
Tier 3's own contract is
[`API-TIER3-MERCHANT-SOURCING.md`](API-TIER3-MERCHANT-SOURCING.md).

## What the vault is

Our own voucher codes, bought from a distributor in bulk and sold before the
provider on every purchase. One row per physical code. The code is never in a
column in the clear — it is sealed with AES-256-GCM, and the list you render
shows a stored mask, never a decryption.

**The tab keeps its confirmed layout.** The brand filter, the search box and
the table all stay. Four things change: three money columns and a totals
strip, the add-stock form becoming a batch paste, the eye icon calling a real
privileged reveal, and the trash icon voiding rather than deleting.

---

## The one rule that governs this whole screen

**Rule 18: what we paid a distributor never reaches a browser that should not
see it.** The API enforces it; your job is to not fight it.

`GET /v1/admin/store/vault` is readable by **`SUPPORT` and `SUPER_ADMIN`
alike**, but the money fields are attached **only** for a `SUPER_ADMIN`:

| field | SUPPORT | SUPER_ADMIN |
|---|---|---|
| `costInr`, `priceInr`, `marginInr` per card | **absent** | present |
| `totals` strip | **absent** | present |
| everything else | present | present |

`withMoney` is **not a parameter.** There is no query string, header or body
field that turns it on — it is derived server-side from the caller's own
role. A `?withMoney=true` will be ignored, and that is deliberate: it is
exactly the leak the rule exists to prevent.

**So the screen must render correctly with those fields absent**, not merely
blank them. If `totals` is missing, do not draw the strip at all. If a card
has no `costInr`, do not draw the column. A support agent opening this tab
should see a complete, sensible screen — not a broken one with gaps where the
money was.

**Compute nothing.** `marginInr` and every figure in `totals` are
server-computed strings. Do not derive margin in the browser, do not sum the
column to build your own total, and do not parse any of these into a
JavaScript number. They are decimal strings and they stay strings.

---

## The list

`GET /v1/admin/store/vault?brandSlug=&status=&q=&limit=&offset=` — all
optional.

- `brandSlug` — exact, from the brands route below.
- `status` — one of `AVAILABLE`, `SOLD`, `VOIDED`, `EXPIRED`. Anything else
  is a **400**. **Omitting it hides voided cards**; it does not show
  everything. To see voided stock you must ask for it.
- `q` — matches brand name or slug. **Never a voucher code** — codes are
  sealed, and no search can reach them. Say "search brand" on the box.
- `limit` — default **50**, capped at **200**. Above the cap is capped, not
  refused; anything that is not a whole number above zero is a **400**.
- `offset` — default 0. Negative or fractional is a **400**.

**The list is always paged, whether you ask or not.** Order is newest first,
tie-broken by id — a whole pasted batch shares one `createdAt`, so without
that tiebreaker paging would show you one card twice and another never.
`summary.count` is how many rows your filter matched, so pages = ceil(count /
limit).

```json
{ "data": {
  "cards": [{
    "id": "9b2e…",
    "brandSlug": "amazon",
    "brandName": "Amazon Gift Card",
    "faceValueInr": "500.00",
    "codeMasked": "AMZN--------",
    "hasPin": true,
    "expiresAt": "2027-06-30T00:00:00.000Z",
    "status": "AVAILABLE",
    "exposedAt": null,
    "soldOrderId": null,
    "createdAt": "2026-12-14T19:00:00.000Z",

    "costInr": "450.00", "priceInr": "480.00", "marginInr": "30.00"
  }],
  "summary": { "count": 137, "faceValueInr": "68500.00" },
  "totals": { "costInr": "4500.00", "priceInr": "4800.00", "marginInr": "300.00" }
} }
```

`totals` and the per-card money fields are the SUPER_ADMIN-only ones.
**`summary` is not** — face value is on every card a SUPPORT agent already
reads, so the stock tile ("N vouchers · face value ₹X") renders at either
role. Both of its figures describe **every row the filter matched**, not the
page you were handed, and both are summed by Postgres: `faceValueInr` is a
decimal string like all the others and is never added up in the browser.

**`exposedAt` deserves a visible marker.** It is set the moment anybody
reveals that code and is never cleared. A card that is still `AVAILABLE` with
`exposedAt` set is stock whose balance we can no longer vouch for — the claim
query does not check it, so nothing stops it being sold except an operator
voiding it. Make it obvious in the row.

`GET /v1/admin/store/vault/brands` — for the filter. Returns `id`, `slug`,
`name`, `category`, `colour`, `productId` (null for a brand only we carry),
`lowStockThreshold` and `sellable`. No money field, at any role.

`sellable` is what a customer could buy of that brand **right now** —
`AVAILABLE` and outside the expiry floor, the same predicate the purchase
claim and the low-stock warning use, so the number beside a threshold control
can never disagree with what the store would actually serve. It is a count,
not money: render it as a plain integer.

---

## Loading stock

`POST /v1/admin/store/vault/batches` — **SUPER_ADMIN only.**

```json
{
  "brandSlug": "amazon",
  "brandName": "Amazon Gift Card",
  "brandCategory": "Shopping",
  "faceValueInr": "500.00",
  "costInr": "450.00",
  "priceInr": "480.00",
  "expiresAt": "2027-06-30",
  "codes": "AMZN-1111\nAMZN-2222\nAMZN-3333"
}
```

`codes` is **one code per line** — this replaces the mock's single add-stock
field. `brandName` and `brandCategory` are used only when `brandSlug` names a
brand we have never seen; for an existing brand they are ignored, so the form
cannot rename a brand behind the registry's back.

`priceInr` is optional. Omitted, it defaults to rule 17's figure, and
whatever is supplied is capped at the provider's current price for the same
brand and denomination — a vault card is never the dearer option on a shared
brand.

`expiresAt` is optional. Absent is a card that does not expire.

### The report is the point

```json
{ "data": {
  "batchId": "7c1a…",
  "loaded": 2,
  "priceInr": "480.00",
  "rejected": [{ "line": 3, "reason": "this code is already in the vault" }]
} }
```

**Render `rejected` line by line.** A paste of 200 codes where three were
duplicates must show *which three and why* — the operator's next action is to
fix those three, and an operator who cannot see which they were will re-paste
the whole batch and have 197 more rejections to read.

`loaded` and `rejected` always agree with what actually happened: nothing is
partial in a way the report hides.

---

## Voiding

`POST /v1/admin/store/vault/:id/void` — **SUPER_ADMIN only.**

```json
{ "reason": "distributor confirmed this batch was double-sold" }
```

Rule 19's soft delete. **This replaces the mock's `deleteInventoryItem`,
which removed the row outright.** The row stays, with `status: 'VOIDED'`,
`voidedAt` and the reason. A blank reason is a **400**.

**A `SOLD` card cannot be voided** — it is a **409**. Do not offer the control
on a sold row; the row belongs to a customer's order. (For a sold card whose
code turned out to be dead, the operation is the replacement route in the
runbook, not this one.)

---

## Revealing a code

`POST /v1/admin/store/vault/:id/reveal` — **SUPER_ADMIN only.**

```json
{ "reason": "customer ticket #4821, verifying the code we sent" }
```

Returns `{ "code": "...", "pin": "..." }`.

Three things happen that the screen must be honest about:

1. An **audit row** is written naming the admin and their reason.
2. **`exposedAt` is stamped on the card, permanently.**
3. From that moment the card's balance is no longer something we can assert.

So: require the reason in the UI before enabling the button, say plainly what
revealing does, and do not cache or re-display the code after the modal
closes. A blank reason is refused by the API anyway.

This is the one read on the whole screen that decrypts anything. The list
never does.

---

## The low-stock threshold

`PATCH /v1/admin/store/vault/brands/:slug` — **SUPER_ADMIN only.**

```json
{ "lowStockThreshold": 10 }
```

Below or at this many sellable cards, the daily 2 a.m. housekeeping run
notifies every `SUPER_ADMIN` once and then goes quiet until stock recovers.
"Sellable" means exactly what a customer could buy right now — `AVAILABLE`
and outside the expiry floor — so the warning can never disagree with what
the store would actually serve.

---

## What left the mock

`admin-store.ts`'s `addInventoryItem`, `deleteInventoryItem` and
`availableInventoryCount` went with this tab. The `giftCardInventory` rows
themselves stay for one reason only: the dispatch **SIMULATOR**'s tier-1 path
still reads them. **`FORWARDED` and `SIMULATOR` are untouched** — the
`FORWARDED` tab is superseded by tier 3's design and should be rebuilt from
[`API-TIER3-MERCHANT-SOURCING.md`](API-TIER3-MERCHANT-SOURCING.md), not from
this document.

## Errors worth real copy

| status | when |
|---|---|
| 400 | a bad `status` filter, a `limit`/`offset` that is not a whole number, a blank reason, an unparseable rupee figure |
| 403 | a SUPPORT account attempting any mutation, or any reveal |
| 409 | voiding a `SOLD` card |
| 503 | the price could not be confirmed against the provider while loading |

A **403 on this screen is a role problem, not a session problem.** A SUPPORT
agent is *meant* to be able to read this tab. Do not log them out or send
them to sign in; hide the controls they cannot use and say so if they reach
one anyway.
