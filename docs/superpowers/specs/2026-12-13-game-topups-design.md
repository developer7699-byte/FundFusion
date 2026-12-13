# Design — Game top-ups (store slice 2)

**Status:** awaiting approval. Nothing is built from this document until the
client has approved it.

**Decided in:** `questions/data.js` rounds `store-slice2-topups-r1..r4-2026-12-13`,
recorded with their reasoning in [`../../decisions/grilling.md`](../../decisions/grilling.md).
Round 1 Q1 is superseded by round 4 and marked **Changed** there.

**Extends:** [`2026-12-10-gift-cards-and-the-vault-design.md`](2026-12-10-gift-cards-and-the-vault-design.md)
§"Slice 2 — game top-ups", and the engine integration in
[`2026-12-13-rooter-self-hosted-integration-design.md`](2026-12-13-rooter-self-hosted-integration-design.md).

---

## Intent

A gift card and a game top-up are delivered in opposite directions. A voucher
comes back to us as a code we encrypt and the customer reveals. A top-up goes
*into* a player's game account — Free Fire diamonds, BGMI UC — so the provider
must be told which account, and nothing comes back to reveal.

That single difference is the whole slice: collect the player ID, freeze it
onto the order, carry it to the engine, and settle an order that has no code
without treating the missing code as a fault.

It also closes a gate the client already set: one real voucher and one real
top-up verified before the engine leaves `DRY_RUN`. The voucher half is done.

## Why now

The engine's catalogue already carries both products, live and in stock:
`free-fire-diamonds` (8 packs, from ₹80, label "Free Fire Player UID") and
`bgmi-uc-purchase` (10 packs, from ₹75, label "BGMI Character ID"). Our API
filters them out of every response, so the only thing between a customer and a
top-up is this slice. The client has supplied a real Free Fire player ID, which
makes the verification order concrete for the first time.

## Goals

1. A customer buys a top-up from the existing gift card screen: picks a pack,
   types their player ID, confirms the ID on its own, pays in USDT.
2. The ID is frozen onto the order and is what the engine is told.
3. A delivered top-up settles with the same journals as a voucher and no code.
4. An ambiguous top-up holds with the money LOCKED and resolves from the
   existing held queue.
5. An invalid ID or a failed payment refunds the customer in full.
6. The two products stay invisible until one real top-up has verified a real
   ID, and become visible by flipping one setting.

## Non-goals

- A saved-player-IDs table, a naming flow, or more than one ID per game.
- A separate top-up route, screen, order table, or capability.
- Any backend behind the utilities/BBPS mock, which keeps the "Game Top-up"
  tile it has today and stays client-side (`CLAUDE.md` scope line, decision
  `2026-11-28-keep-out-of-prd-ui-on-mock.md`).
- Any restyling, re-layout or copy change on the gift card screen beyond the ID
  field and the confirm step.
- The vault (slice 3), own-stock top-ups (impossible — a top-up cannot be
  stocked), and a second margin of our own.

## Anti-goals

Things that would make this a failure even if it shipped:

1. **A top-up that holds forever because it has no code.** Today's guard
   (`settlement.service.ts:338`) refuses to settle a `COMPLETED` order with no
   voucher code. A delivered top-up is exactly that shape — the engine answers
   `COMPLETED` with `code: None` and `delivery_type: DIRECT_TOPUP`
   (`rooter_client.py:1941`). Left alone, every top-up would hold with the
   customer's USDT locked.
2. **A player ID silently dropped.** An ID posted against a voucher pack, or a
   top-up submitted without one, must be refused loudly, never ignored.
3. **A tile a customer can tap but not complete.** Visibility and buyability
   turn on together.
4. **Diamonds sent to a stranger.** A valid-but-wrong ID is not an error
   anywhere in the chain. The confirm step is the only defence, and it is not
   optional.

## Constraints

- **Money rules (PRD §5).** The ledger is the only truth; journals are
  balanced; INR is `NUMERIC(20,2)` and USDT `NUMERIC(38,18)`, crossing the
  boundary as strings; a JavaScript `number` never holds money. Ledger and
  settlement tests run against real PostgreSQL.
- **The UI is fixed.** The only additions are an ID field and a confirm step on
  the existing gift card screen, driven by the catalogue's own `uidLabel`
  rather than invented copy.
- **One capability.** `GIFT_CARD` covers top-ups deliberately (build round 2
  Q5): a risk hold stops vouchers and top-ups together and cannot stop only
  the irreversible one.
- **The provider cannot validate an ID.** There is no validation endpoint. A
  nonexistent ID is caught during order creation, before the Pay click
  (`rooter_client.py:1432`, `FAILED / INVALID_UID`), so nothing is spent. A
  wrong-but-real ID is undetectable.
- **`DRY_RUN=true` cannot verify an ID.** It returns `COMPLETED` one step
  before Pay with a fake payload, so it proves our plumbing and nothing about
  the game account.

## Approaches

**A — extend the existing path in place (chosen).** The player ID rides
through `BuyGiftCardDto` → `PurchaseService.buy` → `CreateOrderRequest.gamingUid`,
which the port already declares. The catalogue's `requiresUid` filter becomes a
setting gate. A nullable `gaming_uid` column freezes the ID. Behaviour that
differs for a top-up is decided from the frozen row, never from the live
catalogue. Cost: the purchase path grows two refusals and settlement grows one
condition. Benefit: one route, one table, one screen, one settlement path, and
the guard interaction above is handled in one place.

**B — a separate route and screen** (`POST /v1/store/topups`,
`/customer/game-topups`). Strongest separation between a refundable product and
an irreversible one. Rejected: price-check, idempotency, locking, journals,
callback settlement and the held queue all exist once already, so this either
duplicates them or makes the second route decoration over a shared service. It
also contradicts two settled decisions — top-ups as a group on the same screen,
and one capability for both — and the frozen UI has no such screen.

**C — A plus an explicit `kind` column** (`VOUCHER | TOPUP`). More legible in
reports. Rejected as a column: its truth is already in the row via
`gaming_uid`, and a second source of one fact is a thing that can disagree with
itself. **Kept as a discipline:** behaviour is decided from the frozen row, not
from the catalogue, which can be re-synced between purchase and settlement.

## The decisions, as decided

| # | Decision | Round |
|---|---|---|
| 1 | `STRICT_TOPUP_MANUAL_REVIEW` stays **off**. Ambiguity already holds unconditionally; a verified top-up completes itself | r4 Q1 (supersedes r1 Q1) |
| 2 | The player ID is stored **plain** in `gift_card_order.gaming_uid`, readable by support and on the held queue, carried in the resolution's audit row | r1 Q2 |
| 3 | The last ID per game is **derived** from the customer's own top-up orders — no saved-IDs table | r1 Q3 |
| 4 | Everything ships, with the two products **behind a setting** until one real top-up verifies a real ID | r1 Q4 |
| 5 | While the setting is off the products are **filtered out entirely** — visibility and buying turn on together | r3 Q2 |
| 6 | The UI gains **only** the labelled ID field and the confirm-twice step, on the existing gift card screen | r3 Q1 |
| 7 | Verification target is **Free Fire diamonds**, cheapest pack, with the real ID the client supplied | r2 Q1 |
| 8 | The real order happens **alongside a real voucher purchase in one sitting**, once release gate 5.4.4 clears | r2 Q2 |
| 9 | The supplied player ID stays **out of the repository** (`DEPENDENCIES.md` §5.4.2) | r2 Q1 |

## The shape

### Schema

One nullable column on `gift_card_order`:

```
gaming_uid text        -- the player ID this top-up was sent to; null for a voucher
```

Nullable is load-bearing: `gaming_uid IS NULL` is how every later decision
knows this order expected a code. Drizzle migration generated, never
hand-written.

### Catalogue

`catalogue.service.ts:113` filters `requiresUid` products unconditionally
today. It becomes a gate on a new platform setting:

```
giftcard.topupsEnabled   INTEGER, default 0, min 0, max 1
```

`INTEGER` because the settings registry has only `INTEGER` and `MONEY_USDT`
kinds (`platform-settings.ts:18`); adding a `BOOLEAN` kind would touch the
service and the admin surface for one flag. `0` filters exactly as today. `1`
serves the products with their existing `requiresUid` and `uidLabel` fields,
which the adapter already maps and the browser's types already declare
(`store-adapter.ts:27-28`).

Each `requiresUid` product also carries `lastGamingUid` — the most recent ID
the **calling** customer used for that product on an order that reached
`COMPLETED`, or null. Completed only, and that is deliberate: an ID that came
back `INVALID_UID` is a known-bad value, and pre-filling it would re-offer the
customer the exact mistake they already made. Derived per request and merged
onto the cached provider products the same way prices already are; the
process-wide catalogue cache holds provider data only and never a user-scoped
field.

### Purchase

`purchase.service.ts:219` currently refuses every `requiresUid` pack. It
becomes three rules, all before any money moves:

1. Setting off and the pack needs an ID → refuse. Pack ids are small
   sequential integers, so a capability holder can post one the screen never
   offered.
2. Pack needs an ID and none was sent → refuse, naming the product's own
   `uidLabel` in the message.
3. An ID was sent for a pack that needs none → refuse. A voucher takes no ID,
   and dropping it silently would hide a client bug.

The trimmed ID is written in the same insert as everything else the purchase
freezes. `BuyGiftCardDto` validates shape only — the pack is not known at
validation time — and the requirement lives in the service, which does know.

### Submission and settlement

Submission passes `gamingUid: row.gamingUid ?? undefined` into
`CreateOrderRequest`; the engine answers 422 without one for a top-up product
(`order_engine.py:245`).

Settlement changes in exactly one way: the "no code to seal" refusal applies
only to orders that expected a code. Both entry points — the sweep's `advance`
and the callback's `settleFrom` — converge on the same `complete()`, so the
condition is written once, as `row.gamingUid === null && !observed.code`. A
top-up settles with `secret_*` all null and **identical** journals: `LOCKED`
splits into `EXTERNAL` (the provider's cost) plus `REVENUE` (the margin).

Everything else already behaves correctly and is left alone: `MANUAL_REVIEW`
holds with the money locked, `FAILED` refunds, a provider fault retries, a
terminal order is never re-settled.

### Reading an order

`publicGiftCardOrder` gains `gamingUid`, so the success screen and the history
row can show which account the top-up went to instead of a code. The route is
already scoped to the owner.

`GET /v1/store/orders/:id/code` answers `409` for a top-up with a message
saying a top-up has no code and naming the account it was delivered to, rather
than the current "has not finished settling yet", which would be a lie.

### The admin side

The held queue gains `gaming_uid`, because an operator resolving an ambiguous
top-up needs to know which account to check, and the resolution's audit row
carries it.

**One correction to this morning's work.** `ResolveHeldOrderDto` now requires a
code for any `COMPLETED` resolution. That would make a held *top-up*
unresolvable as delivered, since there is no code to type. The DTO cannot tell
which kind of order it is, so the DTO keeps shape validation only — a code, if
present, must be non-blank — and the route enforces the requirement after
loading the row: a voucher resolved `COMPLETED` needs a code, a top-up must
not carry one. `store.dto.spec.ts` moves with it.

### The UI addition

On the existing gift card screen, nothing else touched:

- When the selected product has `requiresUid`, one field labelled with the
  product's own `uidLabel` ("Free Fire Player UID", "BGMI Character ID"),
  pre-filled with `lastGamingUid` when there is one.
- A confirm step that shows the ID back on its own in large text with one line:
  a top-up sent to the wrong ID cannot be refunded. Paying is the second tap.
- The success and history views show the ID where a voucher shows its code, and
  no reveal button.

### The engine

No engine change. `STRICT_TOPUP_MANUAL_REVIEW` stays `false` in `engine/.env`
(decision 1), and `DRY_RUN` stays `true` until gate 5.4.4 clears.

### Operations

`RUNBOOK.md` §3 gains one incident: a held top-up. What ambiguous means, how to
check the Rooter order and the game account, and the rule that resolving
`FAILED` refunds while resolving `COMPLETED` recognises the money — so an
operator must establish whether the diamonds landed before choosing, and a
top-up resolved wrongly cannot be undone except by a compensating journal.

## Verification

- Unit and integration: real PostgreSQL, no mocked database in any settlement
  or ledger test. A top-up settles with no code and posts the same journals; a
  voucher with no code still holds; an ambiguous top-up holds with USDT locked;
  `INVALID_UID` refunds in full; a missing ID is refused before any journal; an
  ID on a voucher pack is refused; the setting off hides the products and
  refuses a directly posted pack id.
- End to end on `DRY_RUN=true`, by script: buy a Free Fire pack with an ID,
  settle from the signed callback, see the order show the ID and no code.
- The real proof, once gate 5.4.4 clears: one real Free Fire top-up with the
  client's own ID, in the same sitting as one real voucher purchase, after
  `api/scripts/rooter-demo-preflight.sh` is green.

## What is left to the builder

- Exact validation for the ID field: a length band and a character class.
  Both games use digits today, but the engine passes the string to a web form
  and the provider could widen it; the band should refuse obvious nonsense
  without inventing a format the provider does not document.
- The `lastGamingUid` lookup's own shape — one grouped query against the
  caller's own orders versus a small per-product read — chosen for the index
  that already exists on `(user_id, created_at)`.
- Error codes and messages for the three new refusals, consistent with
  `PRICE_CHANGED`'s existing shape so the screen can branch on a code rather
  than on prose.
- Test names and file placement, following the existing store suites.

## Open dependency

`DEPENDENCIES.md` §5.4.2 narrows but does not close: the client supplied a real
**Free Fire** player ID, so the verification target is known. It stays open
until a real order reaches `COMPLETED`, which needs `DRY_RUN=false`, which
needs gate 5.4.4 — the Rooter shop account sessions re-established from a fresh
login. BGMI remains unverified; nobody has supplied a Character ID.
