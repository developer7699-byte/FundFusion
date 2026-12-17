# Gift card tier 3 — merchant sourcing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When neither the vault nor the provider has a card, offer to source it from merchant desks; the first desk to accept bonds and delivers a real code inside a clock, and either clock running out cancels the order and refunds the customer in full.

**Architecture:** One new table, `gift_card_sourcing`, owns the merchant relationship and all three clocks. The race is the P2P pattern copied — `SELECT ... FOR UPDATE` on the sourcing row, then an `UPDATE ... WHERE merchant_user_id IS NULL` — not the P2P engine shared. Settlement is a `tier3Legs` function beside `sellLegs`, with the commission at zero.

**Tech Stack:** NestJS, Drizzle, PostgreSQL, Jest. No new dependencies.

**Spec:** [`docs/superpowers/specs/2026-12-15-giftcard-tier3-merchant-sourcing-design.md`](../specs/2026-12-15-giftcard-tier3-merchant-sourcing-design.md)

## Global Constraints

- **Depends on slice 3 Task 8.** `buy()` must already be a vault→provider router before Task 5 here. Do not start Task 5 until Task 8 of `2026-12-14-store-slice3-the-vault.md` is committed.
- **API only.** No web work in this plan. The UI contract is Task 10's document.
- **Minimal tests, by client instruction (2026-12-15).** One focused test per task, not the full matrix. The exception is non-negotiable: **every journal-posting path gets a real-PostgreSQL test** — CLAUDE.md money rule 4, never mock the database in a ledger test. Where a task posts no journal, a single happy-path test is enough.
- Money crosses the boundary as strings, computed with `Decimal`. A JavaScript `number` never holds money. INR `NUMERIC(20,2)`, USDT `NUMERIC(38,18)`.
- Every money mutation is idempotent on a key derived from the sourcing or order id, so a replayed call or a twice-run sweep posts one journal.
- A clock may only ever refund. No timeout advances money to anyone's benefit (PRD §6.9).
- `providerCostInr`, the sealed code and the customer's identity never cross the merchant or public boundary.
- Commit messages: one line, conventional, no `Co-Authored-By` (CLAUDE.md).

## Review Focus

Five things the spec implies that no task's happy path exercises. Each has its test pinned to the task that owns the code.

1. **Two desks accept the same sourcing in the same instant** — exactly one wins, the loser is refused and bonds nothing. Task 6.
2. **The sweep runs twice over the same expired row** — one refund journal, not two. Task 9.
3. **A desk delivers a code already in `vault_card`** — refused by the unique index, order untouched, money unmoved. Task 7.
4. **A desk delivers a card expiring inside `giftcard.expiryFloorDays`** — refused at delivery, clock keeps running. Task 7.
5. **A desk accepts with less USDT than the bond** — refused before the sourcing row is touched. Task 6.

---

## Task 1: The sourcing table and the two new order states

**Files:**
- Modify: `api/src/db/schema/enums.ts`, `api/src/db/schema/store.ts`, `api/src/db/schema/schema.spec.ts`
- Create: migration via `npx drizzle-kit generate`

**Interfaces:**
- Produces: `schema.giftCardSourcing`; `giftCardOrderStatus` values `'SOURCING'` and `'CANCELLED'`; `capabilityKey` value `'GIFT_CARD_SOURCE'`.

Columns on `gift_card_sourcing`: `id` uuid pk; `orderId` uuid not null unique FK → `giftCardOrder.id`; `merchantUserId` uuid FK → `user.id` (null until won); `merchantAccountId` uuid FK → `walletAccount.id`; `payoutUsdt` usdt; `bondUsdt` usdt; `status` text not null default `'BROADCAST'`; `acceptDeadlineAt`, `deliverDeadlineAt`, `complaintWindowEndsAt`, `bondReleasedAt` timestamptz; `cancelReason` text; `createdAt`, `updatedAt` not null.

Carry the design's reasoning into doc comments, in the style `store.ts` already uses — in particular why the row is written at broadcast rather than at accept (all three clocks in one place, so the sweep is one query), and why `merchantUserId` being null is the race's own lock.

Amend `giftCardOrderStatus`'s doc comment: it says the enum mirrors the provider's states one for one; `SOURCING` and `CANCELLED` have no provider counterpart by construction, because tier 3 has no provider.

- [ ] **Step 1: Write the failing schema test** in `schema.spec.ts`, in the style of the rows already asserted there: `gift_card_sourcing` exists with a unique index on `order_id`, and `gift_card_order_status` carries `SOURCING` and `CANCELLED`.
- [ ] **Step 2: Run and watch it fail.** `cd api && npx jest schema`
- [ ] **Step 3: Add the enum values and the table.**
- [ ] **Step 4: Generate the migration** — `npx drizzle-kit generate` — and read the SQL before committing it.
- [ ] **Step 5: Run `npx jest schema` and watch it pass.**
- [ ] **Step 6: Commit** — `feat(store): the sourcing table and its two order states`

---

## Task 2: The five settings

**Files:**
- Modify: `api/src/settings/platform-settings.ts`, `api/src/settings/platform-settings.service.spec.ts`

**Interfaces:**
- Produces: setting keys `giftcard.tier3Enabled` (INTEGER, default `0`, min 0, max 1), `giftcard.tier3AcceptWindowSec` (default `240`, min 30, max 1800), `giftcard.tier3DeliverWindowSec` (default `300`, min 60, max 3600), `giftcard.tier3ComplaintWindowHours` (default `24`, min 1, max 168), `giftcard.tier3CommissionBps` (default `0`, min 0, max 1000).

Each description says what an admin changing it actually changes. `tier3Enabled`'s says the feature ships off and that turning it on starts handing customer money to desks. `tier3CommissionBps`'s says the fee is deliberately zero until the client decides it, and that zero means the desk receives the whole price.

- [ ] **Step 1: Write the failing test** — one `describe('tier 3 settings')` asserting the five defaults and that `tier3Enabled` refuses `2`.
- [ ] **Step 2: Run and watch it fail.** `npx jest settings`
- [ ] **Step 3: Add the five entries.**
- [ ] **Step 4: Run `npx jest settings` and watch it pass.**
- [ ] **Step 5: Commit** — `feat(settings): the tier 3 sourcing clocks and switch`

---

## Task 3: The journal shapes

**Files:**
- Create: `api/src/store/tier3-legs.ts`, `api/src/store/tier3-legs.spec.ts`

**Interfaces:**
- Consumes: `PostingLine`, `leg`, `platformLeg`, `nonZero` — follow `api/src/p2p/settlement-legs.ts`, which is the model for this file.
- Produces:

```ts
export function bondLegs(merchantAccountId: string, bondUsdt: string): PostingLine[];
export function deliveryLegs(p: {
  customerAccountId: string; merchantAccountId: string;
  lockedUsdt: string; payoutUsdt: string;
}): PostingLine[];
export function bondReleaseLegs(merchantAccountId: string, bondUsdt: string): PostingLine[];
export function cancelLegs(p: {
  customerAccountId: string; lockedUsdt: string;
  merchantAccountId: string | null; bondUsdt: string | null;
}): PostingLine[];
export function complaintRefundLegs(p: {
  customerAccountId: string; merchantAccountId: string; bondUsdt: string;
}): PostingLine[];
```

`deliveryLegs` is `sellLegs`'s shape without the bond return: customer `LOCKED` DEBIT `lockedUsdt`, merchant `AVAILABLE` CREDIT `payoutUsdt`, platform `REVENUE` CREDIT the remainder — computed by subtraction, never by a second division, for the reason `purchase.service.ts`'s `usdtFor` comment gives. The bond is released by its own journal because of the complaint window.

`cancelLegs` takes a null merchant: the accept clock can expire before any desk bonded.

- [ ] **Step 1: Write the failing test** — pure functions, no database. One test per function asserting the legs sum to zero and that `deliveryLegs` with a zero commission emits no `REVENUE` leg (`nonZero` drops it).
- [ ] **Step 2: Run and watch it fail.** `npx jest tier3-legs`
- [ ] **Step 3: Implement the five functions.**
- [ ] **Step 4: Run and watch them pass.**
- [ ] **Step 5: Commit** — `feat(store): the tier 3 journal shapes`

---

## Task 4: The capability, and who may source

**Files:**
- Modify: `api/src/capability/capability.types.ts`, `api/src/capability/capability.spec.ts`

**Interfaces:**
- Produces: `'GIFT_CARD_SOURCE'` as a `CapabilityKey`.

No new admin route: `POST /v1/admin/capabilities/grant` (`v1.controller.ts:148`) already takes any `CapabilityKey`, so adding the enum value in Task 1 plus the type here is the whole grant path. Granted to no role by default — a desk gets it one row at a time, which is the point of r2 Q3.

`capability.spec.ts:80` asserts the shape of the key list; it moves with this change.

- [ ] **Step 1: Write the failing test** — `GIFT_CARD_SOURCE` is a known key and is granted to no role by default.
- [ ] **Step 2: Run and watch it fail.** `npx jest capability`
- [ ] **Step 3: Add the key to the type and fix the list assertion.**
- [ ] **Step 4: Run `npx jest capability roles` and watch them pass.**
- [ ] **Step 5: Commit** — `feat(capability): GIFT_CARD_SOURCE, granted desk by desk`

---

## Task 5: The third tier in the router

**Files:**
- Modify: `api/src/store/purchase.service.ts`, `api/src/store/store.dto.ts`, `api/src/store/purchase.service.spec.ts`
- Create: `api/src/store/tier3-offer.spec.ts` (real PostgreSQL)

**Interfaces:**
- Consumes: Task 2's settings, Task 8 of the slice-3 plan's `optionId` router.
- Produces: `BuyGiftCardInput.sourcing?: boolean`; the `409 SOURCING_AVAILABLE` body `{ statusCode, error, code: 'SOURCING_AVAILABLE', message, priceInr, usdtAmount, etaSeconds }`.

Replaces the `out of stock` throw that today lives at `purchase.service.ts:248` and after Task 8 lives at the router's third branch. Two shapes, one branch:

- `sourcing` absent or false → `409 SOURCING_AVAILABLE` when `tier3Enabled` is on, at least one desk holds `GIFT_CARD_SOURCE`, and the pack is not `requiresUid`; otherwise today's plain `409 out of stock`, unchanged. Nothing is written either way.
- `sourcing: true` → the existing `AVAILABLE → LOCKED` journal and order insert, with `source: 'MERCHANT'`, `status: 'SOURCING'`, `providerCostInr: '0.00'`, and a `gift_card_sourcing` row at `BROADCAST` with `acceptDeadlineAt = now + tier3AcceptWindowSec`, in the same transaction.

`etaSeconds` is `tier3AcceptWindowSec + tier3DeliverWindowSec` — the honest worst case, which is what the customer is agreeing to.

A top-up never reaches here: `requiresUid` falls through to the plain refusal (r2 Q4).

- [ ] **Step 1: Write the failing tests** (real PostgreSQL)

```ts
// tier3-offer.spec.ts
it('offers to source an out-of-stock card, charging nothing', ...)       // 409 SOURCING_AVAILABLE, no order, no journal
it('refuses as out of stock when tier3Enabled is off', ...)              // today's wall, unchanged
it('locks the money and broadcasts when the customer agrees', ...)       // journal + order SOURCING + sourcing row BROADCAST
it('never offers to source a game top-up', ...)                          // rule 13 / r2 Q4
```

- [ ] **Step 2: Run them and watch them fail.** `npx jest tier3-offer`
- [ ] **Step 3: Add `sourcing` to the DTO and the branch to `buy()`.**
- [ ] **Step 4: Run `npx jest store` — the whole store suite, not only the new file.**
- [ ] **Step 5: Commit** — `feat(store): offer to source a card nobody has in stock`

---

## Task 6: The race, and the bond

**Files:**
- Create: `api/src/store/sourcing.service.ts`, `api/src/store/sourcing-accept.spec.ts` (real PostgreSQL, two live transactions, in the style of `api/src/store/vault-claim.spec.ts`)
- Modify: `api/src/store/store.module.ts`

**Interfaces:**
- Consumes: Task 3's `bondLegs`, Task 2's settings, `PostingService`, `AccountService`, `AuditService`.
- Produces:

```ts
export interface SourcingRow { id: string; orderId: string; brandName: string;
  faceValueInr: string; payoutUsdt: string; secondsLeft: number; }
class SourcingService {
  feed(merchantUserId: string, now: number): Promise<SourcingRow[]>;
  accept(sourcingId: string, merchantUserId: string, idempotencyKey: string, now: number): Promise<SourcingRow>;
  cancel(sourcingId: string, merchantUserId: string, now: number): Promise<void>;
}
```

`accept` in one transaction, in this order — each refusal before anything it would have to undo:

1. `SELECT ... FOR UPDATE` the sourcing row.
2. Refuse if `merchantUserId` is not null (`SOURCING_ALREADY_TAKEN`), if `status` is not `BROADCAST`, or if `now` is past `acceptDeadlineAt`.
3. Refuse if the desk lacks `GIFT_CARD_SOURCE` (`ForbiddenException`).
4. Refuse if the desk is the customer (`SELF_DEALING_REFUSED`) — `assignment.service.ts:87` is the precedent and the reason.
5. `lockForUpdate` the desk's account, post `bondLegs` under `giftcard-bond:<sourcingId>`. An insufficient balance refuses here, before the row is touched.
6. `UPDATE ... SET merchant_user_id = $1, status = 'ACCEPTED', deliver_deadline_at = now + tier3DeliverWindowSec WHERE id = $2 AND merchant_user_id IS NULL`.

The winner retrying its own key returns its own row rather than a refusal, the way `assignment.service.ts:78` treats a winner's retry.

`bondUsdt` equals `payoutUsdt`: the bond exists to cap how many orders one desk can sit on (r1 Q4), so it is sized at what the desk stands to be paid.

`cancel` moves `ACCEPTED` → `CANCELLED` and hands the order to Task 9's refund path; it does not refund inline, so there is one refund path and not two.

`feed` returns rows at `BROADCAST` whose deadline has not passed, for a desk holding the capability — **brand, denomination, payout, seconds left, and nothing identifying the customer** (r2 Q6).

- [ ] **Step 1: Write the failing tests** (real PostgreSQL)

```ts
// sourcing-accept.spec.ts
it('gives one sourcing to exactly one of two concurrent accepts', ...)   // Review Focus #1
it('bonds the winner and refuses the loser without moving its money', ...)
it('refuses a desk without GIFT_CARD_SOURCE', ...)
it('refuses a desk that cannot cover the bond', ...)                     // Review Focus #5
it('shows the feed no customer identity', ...)
```

- [ ] **Step 2: Run them and watch them fail.** `npx jest sourcing-accept`
- [ ] **Step 3: Implement `SourcingService` and register it in `store.module.ts`.**
- [ ] **Step 4: Run `npx jest sourcing store` and verify.**
- [ ] **Step 5: Commit** — `feat(store): one sourcing to one desk, bonded on accept`

---

## Task 7: The delivery

**Files:**
- Modify: `api/src/store/sourcing.service.ts`
- Create: `api/src/store/sourcing-deliver.spec.ts` (real PostgreSQL)

**Interfaces:**
- Consumes: Task 3's `deliveryLegs`, `SecretBox`, `CodeFingerprint`, `BrandRegistryService`, `NotificationService`.
- Produces: `deliver(sourcingId, merchantUserId, input: { code: string; pin?: string; expiresAt?: Date }, idempotencyKey, now): Promise<void>`

One transaction:

1. `FOR UPDATE` the sourcing row; refuse unless `ACCEPTED`, owned by this desk, and inside `deliverDeadlineAt`.
2. Refuse an `expiresAt` inside `giftcard.expiryFloorDays` — the same floor `VaultService.claim` applies, because a card that cannot be sold from our own vault cannot be sold from a desk either.
3. Seal `{ code, pin }` with `SecretBox`; fingerprint the code with `CodeFingerprint`.
4. Insert a `vault_card` row: brand from the order's registry brand, `status: 'SOLD'`, `soldOrderId` the order, `costInr` the payout in rupees, `expiresAt` as supplied. **A duplicate code is refused here by `vault_card_fingerprint_key`**, and `isUniqueViolation` turns it into a `409 DUPLICATE_CODE` — nothing else in this task has to remember to check.
5. Post `deliveryLegs` under `giftcard-tier3:<orderId>`.
6. Order → `COMPLETED` with the sealed secret copied onto it; sourcing → `DELIVERED`, `complaintWindowEndsAt = now + tier3ComplaintWindowHours`. **The bond is not released here.**
7. Notify the customer inside the same transaction, as `NotificationService` requires.

- [ ] **Step 1: Write the failing tests** (real PostgreSQL)

```ts
// sourcing-deliver.spec.ts
it('pays the desk from the locked funds and completes the order', ...)   // one journal, zero REVENUE at 0 bps
it('leaves the bond BONDED until the complaint window passes', ...)
it('lets the owner reveal the code through the existing route', ...)
it('refuses a code already in the vault', ...)                           // Review Focus #3
it('refuses a card expiring inside the expiry floor', ...)               // Review Focus #4
it('refuses a delivery after the clock ran out', ...)
```

- [ ] **Step 2: Run them and watch them fail.** `npx jest sourcing-deliver`
- [ ] **Step 3: Implement `deliver`.**
- [ ] **Step 4: Run `npx jest sourcing store` and verify.**
- [ ] **Step 5: Commit** — `feat(store): a desk delivers, and is paid in one journal`

---

## Task 8: The merchant and customer routes

**Files:**
- Modify: `api/src/store/store.controller.ts`, `api/src/store/store.dto.ts`, `api/src/store/store.controller.spec.ts`, `api/src/store/store.dto.spec.ts`

**Interfaces:**
- Consumes: Tasks 6 and 7.
- Produces: `GET /v1/merchant/giftcard/feed`, `POST /v1/merchant/giftcard/:id/accept`, `POST /v1/merchant/giftcard/:id/cancel`, `POST /v1/merchant/giftcard/:id/deliver`, `POST /v1/store/orders/:id/complaint`.

Both mutating merchant routes require `Idempotency-Key`, refused with the same message shape `buy()` uses. The deliver DTO validates `code` non-empty, `pin` optional, `expiresAt` an optional ISO date — no format guess on the code itself, the same decision `42eda2c` already took for the vault loader.

`complaint` is the customer's, owner-only, refused outside `complaintWindowEndsAt`; it moves the order to `MANUAL_REVIEW` and notifies every `SUPER_ADMIN`, reusing the held-order queue rather than the P2P dispute machinery. The bond stays `BONDED` and an admin resolves it in Task 9's second half.

- [ ] **Step 1: Write the failing tests** — one per route: authorised call succeeds, a desk without the capability is refused, a mutating call without `Idempotency-Key` is refused, and a complaint outside the window is refused.
- [ ] **Step 2: Run them and watch them fail.** `npx jest store.controller store.dto`
- [ ] **Step 3: Add the DTOs and the five routes.**
- [ ] **Step 4: Run `npx jest store` and verify.**
- [ ] **Step 5: Commit** — `feat(store): the sourcing routes for desks and complaints`

---

## Task 9: The clocks

**Files:**
- Modify: `api/src/store/sourcing.service.ts`, `api/src/jobs/jobs.service.ts`, `api/src/jobs/jobs.module.ts`, `api/src/store/store.controller.ts`
- Create: `api/src/store/sourcing-sweep.spec.ts` (real PostgreSQL)

**Interfaces:**
- Consumes: Task 3's `cancelLegs`, `bondReleaseLegs`, `complaintRefundLegs`.
- Produces: `sweep(now: number): Promise<{ cancelled: string[]; released: string[] }>`; `resolveComplaint(orderId, actorId, outcome: 'REFUND' | 'DISMISS', reason): Promise<void>`.

`sweep` runs three passes in order, each idempotent on a key derived from the sourcing id so a second run posts nothing:

1. `BROADCAST` past `acceptDeadlineAt` → `cancelLegs` with a null merchant, order `CANCELLED`, customer refunded.
2. `ACCEPTED` past `deliverDeadlineAt`, and any sourcing a desk cancelled → `cancelLegs` with the merchant, customer refunded and bond returned in one journal.
3. `DELIVERED` past `complaintWindowEndsAt` → `bondReleaseLegs`, `bondReleasedAt` set.

Registered on `@Interval(30_000)` through `JobsService.run`, which already serialises a job against itself.

`resolveComplaint` is the admin's, on the existing `POST /v1/admin/store/orders/:id/resolve` surface: `REFUND` posts `complaintRefundLegs` — the customer made whole out of the desk's bond, which is what the bond is for — and `DISMISS` posts `bondReleaseLegs`. Either way the order leaves `MANUAL_REVIEW` and the audit row names the admin and the reason.

- [ ] **Step 1: Write the failing tests** (real PostgreSQL)

```ts
// sourcing-sweep.spec.ts
it('refunds in full when no desk accepted in time', ...)
it('refunds and returns the bond when the desk missed the delivery clock', ...)
it('releases the bond once the complaint window passes in silence', ...)
it('posts one refund when the sweep runs twice', ...)                    // Review Focus #2
it('pays a sustained complaint out of the desk’s bond', ...)
```

- [ ] **Step 2: Run them and watch them fail.** `npx jest sourcing-sweep`
- [ ] **Step 3: Implement `sweep` and `resolveComplaint`, and register the job.**
- [ ] **Step 4: Run `npx jest sourcing store jobs` and verify.**
- [ ] **Step 5: Commit** — `feat(store): the sourcing clocks, and a complaint against the bond`

---

## Task 10: The UI contract

**Files:**
- Create: `docs/API-TIER3-MERCHANT-SOURCING.md`
- Modify: `docs/DEPENDENCIES.md`

The handover document for the UI partner, written from the routes as built, not from this plan. It carries: every route with request and response shapes and status codes; what each error code means to a customer in plain words; the state machine with all three clocks; the exact figures a merchant feed row may show, and the customer identity it may not; and the required states of the two screens — the customer's "we can source this, buy anyway?" prompt and the waiting view with its clock and its promise of a refund, and the desk's feed row, accept, and paste-the-code form with code, PIN and optional expiry.

It must also record the gap: the confirmed merchant UI has nine screens and none mention gift cards, and the confirmed admin UI's `FORWARDED` tab draws a *different* feature — one desk auto-assigned, an admin typing the code. That tab is superseded by this design and is to be rebuilt against these routes, not wired to them as drawn.

`DEPENDENCIES.md` gains one row: tier 3 cannot be switched on until desks exist that hold `GIFT_CARD_SOURCE`, which is a client decision about who is trusted to source vouchers.

- [ ] **Step 1: Write the document from the shipped routes.**
- [ ] **Step 2: Check every route, status code and field name against the controller rather than against this plan.**
- [ ] **Step 3: Commit** — `docs(store): the tier 3 API contract for the UI partner`
