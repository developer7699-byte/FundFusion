# Decision — Our own voucher inventory enters the store

Date: 2026-12-10
Status: accepted (client)
Amends: [`2026-12-05-phase-2-store-and-recharge.md`](2026-12-05-phase-2-store-and-recharge.md), rule 10
Settled in: `questions/data.js` rounds `giftcard-inventory-r1..r5`,
`giftcard-build-r1..r3` — 41 decisions
Designed in: [`../superpowers/specs/2026-12-10-gift-cards-and-the-vault-design.md`](../superpowers/specs/2026-12-10-gift-cards-and-the-vault-design.md)

## What changed

2026-12-05 rule 10 read: the admin gift-card screen's own-inventory and
merchant-forward halves stay Demo-flagged, because "own inventory is a second
fulfilment source nobody has asked for".

The client has asked for it. **Own inventory is in.** The merchant-forward half
of that rule is unchanged and stays on its client-side mock.

PRD §3 is untouched: gift cards were never a v1 goal. This is phase 2.

## What it is

A table of vouchers we buy in advance and hold ourselves — code, PIN,
denomination, expiry, brand — tried **before** the provider on every purchase.
The customer sees one tile per brand grouped by category, merging the
catalogue with whatever the vault has in stock, and cannot tell which source
served them.

Two reasons it earns its weight: it carries brands the provider does not sell,
and it keeps part of the shop alive when the provider is not — which stopped
being hypothetical on the day this was written, when the Rooter deployment
returned `404 Application not found` for an entire session.

## The rules this adds

| # | Rule |
|---|---|
| 12 | ~~**Two tiers, not three.** Vault first, provider second. If neither has the card, it cannot be bought. Forwarding to an OTC merchant desk stays a demo.~~ **CHANGED 2026-12-15.** Three tiers. Vault first, provider second, and then the order is broadcast to merchant desks that hold `GIFT_CARD_SOURCE`, on an accept clock and a delivery clock; either clock running out cancels the order and refunds the customer in full. The client asked for it (round `giftcard-tier3-merchants-r1-2026-12-15`): "a customer who wants to buy should not meet an out-of-stock wall." The reason tier 3 was deferred — that it turns an instant purchase into a wait on a stranger — is answered rather than ignored: the customer is shown the wait and agrees to it before any money moves. Design: [`docs/superpowers/specs/2026-12-15-giftcard-tier3-merchant-sourcing-design.md`](../superpowers/specs/2026-12-15-giftcard-tier3-merchant-sourcing-design.md). |
| 13 | **The vault is vouchers only, permanently.** A game top-up is an action on a live game account via a player ID, not a string that can be stocked. |
| 14 | **A vault sale is one transaction and never enters `LOCKED`.** Lock the card row, post `AVAILABLE → REVENUE`, mark it sold, create the order `COMPLETED`. No `EXTERNAL` leg: the card is already ours. |
| 15 | **Codes are AES-256-GCM encrypted**, key from the hosting secret manager with a key id per row. A keyed HMAC fingerprint with a unique index catches duplicates, which ciphertext cannot. The API will not start without both keys. |
| 16 | **Revealing an unsold code is a privileged action** — `SUPER_ADMIN`, a typed reason, an audit row, and the card flagged exposed. The flag does not block the sale; it follows the card onto the order. |
| 17 | **A vault card's price defaults to the provider's `customer_price`** for the same brand and denomination, face value only where the provider does not carry it, and may be lowered but never raised above the provider's price. |
| 18 | **The rupees we pay a distributor never enter the ledger.** Cost is metadata on the inventory row; margin is a report, not a journal. |
| 19 | **Sold rows are never removable** — a customer's code lives there. Unsold rows are voided. Both are soft deletes. |
| 20 | **Stock sells earliest-expiry-first**, and nothing within 30 days of expiry sells. Cards without an expiry sort last. |
| 21 | **A dead code is replaced from stock**; if nothing matches, a compensating journal refunds at the rate frozen on the original order. There are no returns for a change of mind. |
| 22 | **The provider's endpoint and API key leave the admin screen** and become environment configuration, extending the existing rule that secrets are not settings. |
| 23 | ~~**We never hold the provider's admin secret.**~~ **SUPERSEDED 2026-12-13** — see below. |

> **Rules 22 and 23 were written while the fulfilment engine was a third
> party's deployment. It is ours as of 2026-12-13**
> ([`2026-12-13-the-engine-comes-in-house.md`](2026-12-13-the-engine-comes-in-house.md)).
> Rule 22 stands and is now enforced. **Rule 23 does not**: we hold the
> engine's admin secret, it stays server-side behind our own `SUPER_ADMIN`
> proxy, and a held order resolves in our own panel. Read as written, rule 23
> would have an operator leave a customer's money locked while waiting for a
> second control plane that no longer exists.

## Build order

Three slices, each shippable on its own:

1. **The provider path** — capability, catalogue proxy, customer screen on real
   packs, order, journals, mock and Rooter adapters, plus the minimum
   read-only `MANUAL_REVIEW` queue. Without it the slice can hold a
   customer's money with nothing even reporting that it is held.
2. **Game top-ups** — the same path plus a player ID and a confirmation step.
   Closes the client's own gate: one voucher and one top-up verified before
   `DRY_RUN` is switched off.
3. **The vault** — everything above.

The vault cannot come first: its default price is the provider's price.

## Decisions taken against the recommendation

Recorded because they will look surprising later.

1. **The tile shows the price of whichever source serves it** (round 2 Q2), so
   a customer can be quoted one price on Tuesday and another on Thursday. The
   round 4 default — our price starts at the provider's — makes this rare
   rather than routine, and the round 3 bound makes the dear case impossible.
2. **`GIFT_CARD` covers game top-ups too** (build round 2 Q5), rather than a
   separate `GAME_TOPUP` key. A per-user risk hold therefore stops vouchers and
   top-ups together; it cannot stop only the irreversible one. Splitting them
   later is a migration.
3. **Brand logos are fetched from the internet** and committed (build round 3
   Q2), rather than rendering a coloured initial until an approved logo pack
   arrives. Trademark provenance is the client's risk, recorded in
   `DEPENDENCIES.md` §5.4.6.
