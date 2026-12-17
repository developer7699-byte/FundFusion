# Design — The digital store: gift cards, game top-ups, and our own vault

Date: 2026-12-10
Status: **approved** 2026-12-10
Phase: 2. Nothing here is built in phase 1.
Settled in: `questions/data.js` rounds `giftcard-inventory-r1..r5` and
`giftcard-build-r1..r3` — 41 decisions, all answered.
Amends: [`docs/decisions/2026-12-05-phase-2-store-and-recharge.md`](../../decisions/2026-12-05-phase-2-store-and-recharge.md),
whose rule 10 said own inventory was "a second fulfilment source nobody has
asked for". The client has now asked for it. See
[`docs/decisions/2026-12-10-own-inventory-enters-the-store.md`](../../decisions/2026-12-10-own-inventory-enters-the-store.md).

## Intent and why

PandaPay sells digital goods for USDT. Until now the plan was to resell one
provider's catalogue (Rooter) and keep no stock. The client wants a second
source they control: an **inventory of vouchers we buy in advance and hold
ourselves**, tried before the provider on every purchase.

Two reasons it is worth the weight. It carries brands the provider does not
sell — Apple Store is in the client's own mock stock and Rooter does not list
it. And it keeps the shop partly alive when the provider is not: on the morning
this document was written, the Rooter deployment returned
`404 Application not found` on every path for the entire session, which is
exactly the failure a second source exists to survive.

The cost is that owned stock carries risk rented stock does not. A code we hold
can be read by an admin, stolen in a database dump, expire unsold, or turn out
dead after we have already taken the money. Most of this document is about
those four.

## Goals

1. A customer buys a gift card with USDT and gets a working code, whether it
   came from our vault or from the provider — and cannot tell which.
2. A customer tops up a game account with USDT.
3. An admin loads, prices, audits and retires our own stock.
4. The ledger remains the only truth about money, and no screen shows a figure
   the engine cannot produce.

## Non-goals

- **Recharge and utilities.** A second provider (A1Topup) behind the same port,
  decided 2026-12-05, built after this.
- ~~**Tier 3, forwarding an order to an OTC merchant desk.**~~ **NO LONGER A
  NON-GOAL, 2026-12-15.** It turns an instant purchase into an open-ended wait
  on a human and needs its own order states, timeouts and customer messaging —
  all of which it now gets. The client asked for it; the wait is put to the
  customer before any money moves, and the clocks are theirs (4 minutes to be
  accepted, 5 to be delivered). Note that what the confirmed admin screen draws
  is a *different* feature — one desk auto-assigned, an admin typing the code —
  and is superseded, not implemented. Design:
  [`2026-12-15-giftcard-tier3-merchant-sourcing-design.md`](2026-12-15-giftcard-tier3-merchant-sourcing-design.md).
- **Own inventory of game top-ups.** Impossible, not deferred: a top-up is an
  action performed on a live game account via a player ID, not a string that
  can be held in a table. **The vault is vouchers only, permanently.**
- **A vault P&L reporting tab.** Margin appears as columns where the stock is.
  A reporting surface is worth building once someone has run the vault for a
  quarter and knows which cut of it they read.
- **S3 or any object storage for brand artwork.** Files live in the repository
  for now; the client has said S3 comes later.

## Anti-goals — things that would make this a failure even if it worked

- A customer debited more than the screen quoted.
- A code sold twice, or sold after an admin read it and spent it.
- Money stuck in `LOCKED` with no mechanism to release it.
- The provider's cost book, our purchase cost, or any provider credential
  reaching a browser.
- A gift card price that moves because of something the customer cannot see.

## Constraints

From `CLAUDE.md` and PRD §5, none of which this feature may bend:

- The ledger is the only truth. Balances derive from balanced double-entry
  journals; no code writes a balance column. A correction is a compensating
  journal entry.
- Every money operation is atomic, idempotent and auditable. Money mutations
  require an `Idempotency-Key`.
- USDT is `NUMERIC(38,18)`, INR is `NUMERIC(20,2)`. Money crosses the boundary
  as strings and is computed with a decimal library. A JavaScript `number`
  never holds money.
- Never mock PostgreSQL in a ledger or matching test.
- Secrets are not settings (`platform-settings.ts`). No provider key, seed or
  credential appears in `system_setting` or on any screen.
- The confirmed UI is the source of truth for how things look. A missing
  control is raised, never invented. Three were raised and are recorded below.

## Approaches

**A. Provider only.** What 2026-12-05 decided. One adapter, no stock, no
encryption, no inventory admin. Rejected by the client: it cannot sell a brand
the provider does not carry, and it dies entirely when the provider does.

**B. Two tiers — our vault, then the provider. Chosen.** The vault is tried
first on every purchase; the provider is the fallback; if neither has the card
the customer cannot buy it. Costs a new table, a new secret, an encryption
scheme and six admin surfaces. Buys brand independence and partial survival of
a provider outage.

**C. Three tiers — vault, provider, then forward to an OTC merchant desk.**
What the confirmed admin screen actually draws, including a `FORWARDED` tab and
a manual fulfilment modal. Rejected for now: it is a second feature wearing the
same screen, and it changes what a purchase *is* — from an instant delivery to
a wait on a stranger. The tabs stay on their client-side mock.

Within B, the build order was its own choice. **Three slices, each shippable**,
beat one large release and beat bundling the vault with the provider path: the
vault cannot be built first anyway, because a vault card's price defaults to
the provider's price for the same brand.

## The three slices

### Slice 1 — the provider path, end to end

A customer browses the real catalogue and buys a non-UID voucher with USDT.

- `GIFT_CARD` enters the `capability_key` enum and is granted to `CUSTOMER`
  only. Merchant desks get it when somebody asks, which costs one row.
  `capability.spec.ts:80` currently asserts the key is absent and moves with it.
- A catalogue proxy, cached about 60s, no catalogue tables. The provider owns
  its own sync and reports `sync_status.is_stale`.
- The customer screen is driven by the live catalogue, grouped by the
  categories the catalogue gives us, keeping the confirmed screen's layout and
  visual language. The six hardcoded brands, the invented cashback badges and
  the round denominations all go.
- Order creation, the `LOCKED` journal, and both adapters — the Rooter adapter
  and the mock.
- **A read-only `MANUAL_REVIEW` queue**: the held orders, a notification to
  each `SUPER_ADMIN` when one appears, and `JobsService` polling
  `GET /orders/{id}` until the state changes. We do not resolve — see below.

### Slice 2 — game top-ups

Extends the same path with a player ID. Small: a field, a confirmation step and
a different failure story.

Closes a gate already on the books — the client asked for one voucher and one
top-up verified before `DRY_RUN` is switched off, and the voucher half is done.

### Slice 3 — the vault

Everything the five inventory rounds settled: the brand registry, encryption,
bulk loading, reveal with audit, margin columns, low-stock alerts, the rebuilt
ROUTER tab, and the two-tier router in front of slice 1's provider path.

## What the customer sees

**One tile per brand, grouped by catalogue category**, merging the catalogue
with whatever the vault has in stock. Nothing distinguishes a card we own from
one the provider will issue.

**Game top-ups are their own group**, split out of Gaming using the provider's
own `requires_uid` flag rather than an invented category. A customer who taps a
tile in Gaming expecting a code must not meet a player ID form.

**Stock depth is never shown.** A denomination is offered or it is not.
Out-of-stock packs are not offered at all; a paused or stale provider shows one
line and disables buying.

**The price shown is honoured or the sale stops.** The buy request carries the
price the customer was shown. If the engine computes a different one — a rate
tick, or the last vault card taken by somebody else mid-checkout — nothing is
charged; the customer gets a short "the price changed" screen with the new
figure and taps once more.

**A top-up asks twice.** After typing the player ID, it is shown back on its
own in large text with one line saying a top-up sent to the wrong ID cannot be
refunded. The last ID used per game is remembered and offered, because
retyping is where most mistakes come from. There is no way to do better: the
provider has no validation endpoint, and checks the ID during order creation —
an invented ID came back `FAILED / INVALID_UID` after thirty seconds, which is
after the money was taken.

**The code appears once on the success screen, and afterwards in a masked
history** at `/customer/gift-cards/orders` with a reveal button per order,
decrypting that one order for its owner. Today that screen renders every past
code in plain text forever with no re-authentication; that changes.

**No returns.** Revealing the code completes the sale, and the buy screen says
so before the money moves. A revealed code cannot be un-revealed or resold.

## What the admin sees

The confirmed screen's five tabs, changed in three places.

**INVENTORY** gains three columns — paid, sells for, margin — and a totals
strip, all `SUPER_ADMIN` only. Loading stock is a bulk paste validated line by
line with a report of what was rejected. Each row can be revealed, which is a
privileged action, and voided, which is a soft delete.

**ROUTER** loses its `endpoint` and `apiKey` inputs, which become environment
configuration — an editable endpoint lets anyone who can retype it point our
orders at a server they control, and `platform-settings.ts` already forbids the
key half in writing. It keeps timeout and retry and gains what 2026-12-05 rule
10 named: the provider's margin, pause and resume, trigger a sync, resolve a
`MANUAL_REVIEW`, plus provider reachability.

**FORWARDED and SIMULATOR** stay exactly as drawn, on their client-side mock.

A `SUPPORT` account sees brands, stock levels, expiry and order outcomes, and
no money-in figures. What we paid a distributor has no bearing on any ticket.

## Money

**The customer pays USDT. Rupees are display only.** A ₹100 card at 104.3 is
0.95877 USDT, and the rate is frozen onto the order row.

**Which rate.** A new `giftcard.markupBps` setting, default 0, bounded like
every other entry in that registry. P2P's `rate.markupBps` is not reused: on a
provider card the margin is already inside `customer_price`, and on a vault
card it is face minus what we paid, so charging 3% on top charges twice. The
rate is locked **at submit**, not when the tile is drawn.

**What a vault card costs.** The admin records what we paid and what it sells
for, per batch. The sell price **defaults to the provider's `customer_price`
for the same brand and denomination**, falling back to face value only for
brands the provider does not carry, and may be lowered but never raised above
the provider's price. Face value as the default was tried and rejected: Rooter
sells below face, so defaulting to face made our own stock the dearer tile on
every shared brand while the router steered every customer to it.

**The journals.**

| | |
|---|---|
| Provider sale, submitted | `AVAILABLE → LOCKED` |
| Provider sale, `COMPLETED` | `LOCKED → EXTERNAL + REVENUE` |
| Provider sale, `FAILED` | `LOCKED → AVAILABLE`, reversing the exact USDT debited |
| Provider sale, `MANUAL_REVIEW` | stays in `LOCKED`, shown as held, **never auto-refunded** |
| **Vault sale** | one transaction: lock the card row `FOR UPDATE SKIP LOCKED`, post `AVAILABLE → REVENUE`, mark the card sold, create the order already `COMPLETED` |

A vault sale has no `LOCKED` step and no `EXTERNAL` leg. Nothing leaves the
platform — the card is already ours — and a `LOCKED` state entered and left in
the same breath is a state nothing can observe and a crash can strand.

**The rupees we spend buying stock never enter the ledger.** They are paid to a
distributor from a company bank account, off-platform. Cost lives on the
inventory row as metadata; margin is a report. A journal invented for money the
platform never held would be fiction in the one place that must contain none.

## Owning stock: the four risks

**Read.** Codes are AES-256-GCM encrypted in the application. This is written
here among the risks of owning stock, but it is not deferred to slice 3: a
provider code also has to survive until the customer reveals it from history,
so the encryption lands in **slice 1**. Only the duplicate fingerprint below is
vault-specific, because only stock is loaded in bulk. The key comes
from the hosting secret manager — never `system_setting`, never a screen,
because a key an admin can read leaks with an admin account. Every encrypted
row carries a **key id**, so a rotation is a background migration rather than
an outage; the first rotation is coming regardless, since the provider key
rotation is already a release gate. The API refuses to start if the gift card
module is enabled and the key is absent.

A `SUPER_ADMIN` may reveal an unsold code with a typed reason and an audit row,
and the card is flagged exposed. Exposed is a flag, not a block: the honest
reason to reveal is checking a code that was typed wrong, and quarantine would
punish exactly that. The flag follows the card onto the order, so a dead-code
complaint starts with who read it and why.

**Duplicate.** AES-GCM uses a fresh nonce per encryption, so the same code
encrypted twice produces different ciphertext and a unique index sees nothing.
Each row therefore carries an **HMAC-SHA256 fingerprint** of the code — one
more secret from the same manager — with a unique index on it. A plain SHA-256
would also work and would let anyone with the database test guesses against it.
Without this, a bulk paste that times out and is pasted again creates a second
row of a code already sold, and the next buyer gets a dead card: we would be
manufacturing the exact failure the replacement path exists to clean up.

**Expire.** Cards sell **earliest expiry first**, to clear stock while it is
still worth something. Nothing within **30 days** of expiry sells — a platform
setting with bounds, default 30. Cards with no expiry are supported and sort
last. Stock that crosses the threshold unsold is marked, not destroyed; an
admin may still be able to return or use it.

**Dead on arrival.** Support voids the dead card and delivers the next matching
card — same brand and denomination, earliest expiry first — with an audit row
and no money movement, because the customer already paid for what they are
finally getting. If nothing matches, a compensating journal refunds the USDT
**at the rate frozen on the original order**, never today's.

## Deletion

Sold rows can never be removed by anyone: a customer reveals their code from
order history months later, and that code lives in the row the order points at.
Unsold rows are **voided** — a typed reason, an audit row, kept out of every
sale. Both are **soft deletes**: the row never physically leaves the table, the
admin list hides it, and a sold card's reveal path ignores the flag entirely so
no amount of admin tidying can break a customer's history. The confirmed
screen's trash icon today calls `deleteInventoryItem`, which removes the row
outright; that is a live defect, not a preference.

## Brand identity and artwork

A vault card and a catalogue product cannot currently be the same thing:
inventory `brand` is free text, and the catalogue has product ids and different
names — product 11 is `Amazon Fresh Gift Cards`, and the mock vault holds
`Amazon Pay`. A **brand registry** fixes it: one row per brand, carrying the
catalogue product id where there is one, plus category and colour. Vault rows
pick a brand; they never type one.

**The catalogue carries no artwork of any kind** — no image, logo or colour,
only `product_id`, `keyword`, `name`, `category` and pricing. So logos and
brand colours are **fetched from the internet once, at build time, committed to
the repository**, and mapped brand → asset. Later they move to S3; the client
has said not now.

Two calls made rather than asked, both for safety: the fetch is a one-time
build step, because a payment backend reaching out to the open internet during
a purchase is an availability and SSRF problem; and the map is a static file
rather than a table, so slice 1 still needs no admin surface. A brand with no
asset renders its initial on its colour, so a brand the provider adds next
month is never blank.

**Raised, not resolved by engineering:** brand logos are trademarks, and
fetching them from the open internet means unknown provenance per file. This is
normal practice for a gift card marketplace and usually defensible as nominative
use — selling that brand's actual product — but it is the client's risk to
carry, and it is recorded here rather than buried.

## When the provider is not there

Not a hypothetical: `worker-production-33e2ae79.up.railway.app` returned
Railway's own `404 Application not found` on every path and every retry on
2026-12-10, the day this was written. Yesterday it answered everything. That is
the platform reporting no deployment, not the application reporting an error.

The last good catalogue is served for a **30 minute grace period** with buying
from the provider disabled, after which provider brands drop off the screen
entirely. Vault brands are unaffected throughout, and the admin screen shows
the provider as unreachable from the first failed fetch. Serving a stale
catalogue indefinitely and failing at order time is the worst available
outcome — it takes a customer's money to `LOCKED` against a provider that
cannot be reached.

This is also the argument for building the **mock adapter first**: the provider
being gone cannot be allowed to stop development.

## Notifications

Reusing the M6 `notification` table — per user, in-app always, email optional.

- Each `SUPER_ADMIN` gets an in-app notification when a brand crosses its
  **per-brand low-stock threshold**. The threshold is per brand because five
  Apple cards is low and five Amazon cards is nothing. A vault nobody restocks
  degrades into the provider path with nobody deciding that.
- Each `SUPER_ADMIN` gets one when an order enters `MANUAL_REVIEW`.
- The customer gets one when their order completes. It says the card is ready
  and links to it. **It never contains the code or PIN** — that is the same
  reasoning that put the code behind encryption.

There is no role broadcast in the table, so "every `SUPER_ADMIN`" means one row
each.

## Capabilities

`GIFT_CARD` and `UTILITY` both enter the `capability_key` enum in the phase-2
migration, so recharge needs no second migration. `GIFT_CARD` is granted to
`CUSTOMER` only. Staff get neither; staff do not buy.

**`GIFT_CARD` covers game top-ups too** — the client's decision, against the
recommendation. A third `GAME_TOPUP` key would have let a risk hold stop
top-ups, the irreversible leg, without closing the whole store for that
account. As decided, a per-user `DENY` on `GIFT_CARD` stops both. Adding the
key later is a migration, taken at whatever moment somebody urgently needs it.

## Details settled on the builder's behalf

Read back as the builder who has to implement this, the document left seven
things unanswered. Six are settled here; the seventh is in **Open client
dependencies** because only the client can answer it.

1. **Nothing the provider writes for display reaches the browser.** A Flipkart
   pack's `label` *and* `denomination` both read `"10 ₹9.75 ₹10 -2.5%"` — that
   ₹9.75 is our cost. The adapter builds its own label from `face_value` and
   `customer_price`, and the order read path gets the same treatment, because
   the order response repeats `rooter_payable_price`, `margin_percent` and
   `net_profit` (2026-12-05 rule 3 and its first finding).
2. **The router matches on brand plus face value.** A catalogue pack carries
   both a display denomination (`"12 Months"`) and a numeric `face_value`
   (899.0); only the number is reliable. A denomination we hold and the
   provider does not simply appears as an extra option on that brand's tile —
   the customer sees the union.
3. **The buy request echoes both numbers**, the rupee price and the USDT
   amount shown. A difference in either stops the sale and shows the
   price-changed screen. Echoing only the rupee price would let a rate tick
   through silently, which is the half of the problem the customer feels.
4. **An `Idempotency-Key` is required on the purchase endpoint**, as on every
   money mutation (PRD §5 rule 2), and capability is checked at submit, not
   when the screen was drawn.
5. **The catalogue cache and the 30 minute grace live in Redis**, already
   provisioned and in use. No new infrastructure.
6. **Slice 1's `MANUAL_REVIEW` queue goes on the existing `AdminGiftCards`
   screen** as one section, leaving its other tabs on their client-side mock.
   A second admin page for one list would be a surface to delete later.

## What is left to the builder

- Table and column names, module layout, DTO shapes.
- Which palette the brand colours come from, and which source the logos are
  fetched from — one consistent source, not ad hoc scraping.
- The exact cache and retry mechanics of the catalogue proxy within the 60s
  cache and 30 minute grace already fixed here.
- The hash function mapping a brand name to a colour in slice 1, before the
  registry exists.
- Test seams, beyond the standing rule that PostgreSQL is never mocked in a
  ledger or matching test.

## Open client dependencies

1. **A held order is resolved by the client, not by us** — an operational
   dependency rather than a blocker. 2026-12-05 rule 6 releases a
   `MANUAL_REVIEW` through `POST /api/v1/admin/orders/{order_id}/resolve`,
   which rule 11 puts behind the client's own control plane; our key returns
   `403` there, verified by probe. Settled in round `giftcard-build-r4`: we
   never hold the admin secret. Our panel shows the held order and notifies;
   **somebody at the client has to act on their Rooter panel before that
   customer's money moves**, and nothing we build can shorten that. Whoever
   operates the store needs to know this on day one.
2. **The Rooter deployment is down.** Nothing can be verified against the real
   provider until it is back, or until a new URL arrives.
3. **A real player UID**, and which of the two games it belongs to — BGMI UC
   Purchase or Free Fire Diamonds. It goes in the manual testing doc, never in
   this repository. The UID is only provable by a real order reaching
   `COMPLETED`; there is no validation endpoint.
4. **The webhook signing secret and signature scheme**, still outstanding from
   2026-12-05 rule 9. Until it arrives, polling is the only safety net; an
   unverified public endpoint that can mark an order `COMPLETED` is never
   shipped.
5. **Both provider secrets are compromised** and rotation is deferred to
   production cut-over. The release gate stands: Rooter must not leave
   `DRY_RUN=false` and A1Topup must not point at its live base URL until both
   are rotated into the secret manager.
6. **Approved brand logos**, if the client would rather supply them than have
   them fetched.
