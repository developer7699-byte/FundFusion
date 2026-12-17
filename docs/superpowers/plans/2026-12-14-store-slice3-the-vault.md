# Store slice 3 — the vault Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sell vouchers we bought in advance and hold ourselves — stocked, priced, encrypted, and tried **before** the provider on every purchase — without the customer being able to tell which source served them.

**Architecture:** Two new tables (`store_brand`, `vault_card`) and one new secret (an HMAC fingerprint key) sit behind the store module that already exists. `CatalogueService.browse` merges vault stock into the provider catalogue as a union of denominations per brand; `PurchaseService.buy` resolves an option to the vault first and falls through to slice 1's provider path untouched. A vault sale is **one transaction and never enters `LOCKED`**: claim the card `FOR UPDATE SKIP LOCKED`, post `AVAILABLE → REVENUE`, mark the card sold, write the order already `COMPLETED` with the card's sealed code copied onto it — so `GET v1/store/orders/:id/code` needs no change and a customer's history survives any later admin tidying.

**Tech Stack:** NestJS 11, Drizzle, PostgreSQL (never mocked in a ledger or matching test), node `crypto` (AES-256-GCM already; HMAC-SHA256 new), `decimal.js` through `api/src/money/money.ts`, React 19 + TanStack Query v5, jest + supertest, Vitest + Testing Library.

**Spec:** [`docs/superpowers/specs/2026-12-10-gift-cards-and-the-vault-design.md`](../specs/2026-12-10-gift-cards-and-the-vault-design.md) — slice 3. Decision and rules 12–23: [`docs/decisions/2026-12-10-own-inventory-enters-the-store.md`](../../decisions/2026-12-10-own-inventory-enters-the-store.md). Rounds `giftcard-inventory-r1..r5`.

## Global Constraints

- **The ledger is the only truth, and a JavaScript `number` never holds money** (PRD §5). Every figure crosses the boundary as a string; sums are computed by PostgreSQL or by `Decimal`, never by the browser.
- **Rule 18 — the rupees we pay a distributor never enter the ledger.** Cost is metadata on the inventory row. Margin is a report, never a journal.
- **Rule 14 — a vault sale is one transaction and never enters `LOCKED`.** No `EXTERNAL` leg: the card is already ours.
- **Rule 13 — the vault is vouchers only, permanently.** No `requires_uid` product, no player ID, ever.
- **Rule 15 — codes are AES-256-GCM sealed with a key id per row** (`SecretBox`, slice 1) **plus a keyed HMAC-SHA256 fingerprint with a unique index.** Both keys come from the hosting secret manager; the API does not start without them.
- **Rule 17 — a vault card's sell price defaults to the provider's `customer_price`** for the same brand and face value, face value only where the provider does not carry it, and **may be lowered but never raised above the provider's price.**
- **Rule 19 — sold rows are never removable; unsold rows are voided.** Both are soft deletes; the reveal path ignores the flag entirely.
- **Rule 20 — earliest-expiry-first, and nothing within `giftcard.expiryFloorDays` (default 30) of expiry sells.** Cards with no expiry sort last.
- **Rule 16 — revealing an unsold code is `SUPER_ADMIN`, a typed reason and an audit row**, and flags the card exposed. Exposed never blocks a sale.
- **Nothing the provider writes for display reaches the browser**, and no cost figure appears on any read path a customer or a `SUPPORT` account can reach (2026-12-05 rule 3).
- **UI visual freeze** (CLAUDE.md 2026-11-28): the confirmed `AdminGiftCardsPage` INVENTORY tab is wired to the engine, not redrawn. A figure the engine cannot produce is raised as a question, never invented.
- **No new dependency, and no new infrastructure.** Cache stays in process memory (`CatalogueService`).
- Commits: one line, conventional-commit shaped, no attribution trailer.

## Review Focus

1. **Two purchases racing for the last card of a denomination** — exactly one may win it; the loser must fall through to the provider or be refused, never receive the same code. Owned by Task 7.
2. **A bulk paste re-submitted after a timeout** — every code already loaded is rejected as a duplicate, so no second row of a code that has already been sold. Owned by Task 5.
3. **A sell price above the provider's price for the same brand and face value** — refused at load, and capped again at render where the provider's price has since fallen, or the router makes our own stock the dearer tile on every shared brand (rule 17). Owned by Tasks 4 and 9.
4. **A `SUPPORT` account reading the inventory list** — brands, stock levels, expiry and outcomes, and **no** paid/sells-for/margin figure. Owned by Task 6.
5. **A card crossing the expiry floor between two daily housekeeping runs** — the claim query must exclude it on its own, not rely on the job having marked it. Owned by Task 7.

## Already satisfied, do not rebuild

The spec's slice 3 list includes "the rebuilt ROUTER tab". **It landed in slice 2** ([`CHANGELOG.md`](../../../CHANGELOG.md) 0.4.0): the engine's margin, pause, resume, sync, held-order resolve, alerts and reachability are live on that tab, and its `endpoint` and `apiKey` inputs are already gone (rule 22 — verified: neither string appears in `AdminGiftCardsPage.tsx`). Nothing in this plan touches it.

`GIFT_CARD` is already in the capability enum and granted to `CUSTOMER`; `SecretBox` and the per-row key id already seal provider codes. This slice adds the fingerprint, not the encryption.

---

## File structure

**Created**

| File | Responsibility |
|---|---|
| `api/src/store/code-fingerprint.ts` | Keyed HMAC-SHA256 of a voucher code; fails closed on a missing key |
| `api/src/store/vault.port.ts` | `VaultStockReader` — the one interface `CatalogueService` consumes, so the catalogue does not depend on the vault service |
| `api/src/store/vault-pricing.ts` | Rule 17: the default sell price, and the ceiling |
| `api/src/store/brand-registry.service.ts` | One row per brand; catalogue `keyword` → brand, category, colour, low-stock threshold |
| `api/src/store/vault.service.ts` | Load, list, void, reveal, claim, stock levels |
| `api/src/store/replacement.service.ts` | Rule 21: a dead code replaced from stock, or refunded at the frozen rate |
| `api/src/auth/v1/roles.ts` | `hasRole(db, userId, name)` — field-level redaction needs the role, and the guards do not stamp it |

**Modified**

| File | Change |
|---|---|
| `api/src/db/schema/enums.ts` | `vaultCardStatus` enum |
| `api/src/db/schema/store.ts` | `storeBrand`, `vaultCard` |
| `api/src/settings/platform-settings.ts` | `giftcard.expiryFloorDays` |
| `api/src/store/fulfilment.port.ts` | `Pack.optionId`, `Pack.packId` nullable |
| `api/src/store/catalogue.service.ts` | Merge vault stock; `packForOption` |
| `api/src/store/purchase.service.ts` | Option addressing, the two-tier router, the vault sale journal |
| `api/src/store/store.controller.ts` | Vault admin routes, the replacement route |
| `api/src/store/store.dto.ts` | `BuyGiftCardDto.optionId`, the vault DTOs |
| `api/src/store/store.module.ts` | Wiring, `CODE_FINGERPRINT` |
| `api/src/jobs/jobs.service.ts`, `jobs.module.ts` | `vaultHousekeeping` target |
| `api/src/disputes/resolution.service.ts` | Point its inline role query at `hasRole` |
| `web/src/features/admin/admin-adapter.ts` | Vault reads and mutations |
| `web/src/features/admin/AdminGiftCardsPage.tsx` | INVENTORY tab on the live vault |
| `web/src/features/store/store-adapter.ts`, `web/src/features/customer/GiftCardsPage.tsx` | Options addressed by `optionId` |

---

## Task 1: The fingerprint, and the second secret

**Files:**
- Create: `api/src/store/code-fingerprint.ts`, `api/src/store/code-fingerprint.spec.ts`
- Modify: `api/src/store/store.module.ts`, `api/.env.example`, `api/jest.setup.ts`

**Interfaces:**
- Produces:

```ts
export const CODE_FINGERPRINT = Symbol('CODE_FINGERPRINT');
export class CodeFingerprint {
  constructor(rawEnvValue: string | undefined); // GIFTCARD_FINGERPRINT_KEY, base64, >= 32 bytes
  of(code: string): string;                     // hex HMAC-SHA256, case- and space-normalised input
}
```

Mirrors `SecretBox`: parse and validate eagerly in the constructor so a process that cannot detect duplicates never accepts a batch. Normalise before hashing (trim, upper-case) so `abcd-efgh` pasted twice with different spacing is one fingerprint.

- [ ] **Step 1: Write the failing tests**

```ts
it('is stable for the same code', ...)
it('ignores surrounding whitespace and case', ...)                      // Review Focus #2
it('differs for two different codes', ...)
it('differs from a plain sha-256 of the same code', ...)                // the key is what stops guessing
it('refuses to construct without GIFTCARD_FINGERPRINT_KEY', ...)
it('refuses a key shorter than 32 bytes', ...)
```

- [ ] **Step 2: Run them and watch them fail.** `cd api && npx jest code-fingerprint -t 'fingerprint'`
- [ ] **Step 3: Implement `CodeFingerprint`,** and provide `CODE_FINGERPRINT` in `store.module.ts` from `process.env.GIFTCARD_FINGERPRINT_KEY` the way `SecretBox` is provided.
- [ ] **Step 4: Add the key to `api/.env.example`** with the same `openssl rand -base64 32` one-liner style as `GIFTCARD_ENCRYPTION_KEYS`, and set a fixed test value in `jest.setup.ts` so the suite boots.
- [ ] **Step 5: Run `npx jest store` and watch the module still wire.**
- [ ] **Step 6: Commit** — `feat(store): a keyed fingerprint for voucher codes`

---

## Task 2: The brand registry and the vault card

**Files:**
- Modify: `api/src/db/schema/enums.ts`, `api/src/db/schema/store.ts`, `api/src/db/schema/schema.spec.ts`
- Create: the generated migration under `api/drizzle/`

**Interfaces:**
- Produces: `schema.storeBrand`, `schema.vaultCard`, `schema.vaultCardStatus`.

```ts
export const vaultCardStatus = pgEnum('vault_card_status', [
  'AVAILABLE', 'SOLD', 'VOIDED', 'EXPIRED',
]);

storeBrand: {
  id, slug (unique), name, category, colour,
  productId: integer | null,          // the catalogue product, where the provider carries this brand
  lowStockThreshold: integer default 5,
  lowStockNotifiedAt: timestamp | null, // cleared when stock rises back above the threshold
  createdAt, updatedAt,
}

vaultCard: {
  id, brandId -> storeBrand.id,
  faceValueInr: inr, priceInr: inr, costInr: inr,
  secretCiphertext, secretNonce, secretTag, secretKeyId,  // all notNull — a card with no code is not stock
  fingerprint: text notNull,
  expiresAt: timestamp | null,
  status: vaultCardStatus default 'AVAILABLE',
  exposedAt: timestamp | null,
  soldOrderId: uuid | null -> giftCardOrder.id,
  voidedAt: timestamp | null, voidReason: text | null,
  batchId: uuid notNull,              // one paste, for the load report and for support
  createdAt, updatedAt,
}
```

**`gift_card_order.pack_id` and `product_id` become nullable** in the same migration. A denomination only the vault holds has no provider pack, and a brand the provider does not carry has no product id; writing the brand's product id into `pack_id` would put two id spaces in one column. `publicGiftCardOrder` and the web order types widen to `number | null`.

Indexes: `uniqueIndex('vault_card_fingerprint_key').on(fingerprint)` — the duplicate guard; `index('vault_card_claim_idx').on(brandId, faceValueInr, status, expiresAt)` — the claim's ordering; `index('vault_card_sold_order_idx').on(soldOrderId)`.

The FK points **only** from `vault_card` to `gift_card_order`: the order carries no card column, so there is no circular reference, and the card serving an order is `soldOrderId = :id AND status = 'SOLD'` (a replaced card keeps its `soldOrderId` and is `VOIDED`).

- [ ] **Step 1: Write the failing schema test** in `schema.spec.ts`, in the style of the rows already asserted there:

```ts
it('has a unique index on the vault card fingerprint', ...)             // Review Focus #2
it('lets a vault card have no expiry', ...)
it('refuses a vault card with no sealed code', ...)                    // notNull on all four secret columns
it('refuses a second card with the same fingerprint', ...)
it('accepts a gift card order with no pack id and no product id', ...)  // a vault-only denomination
```

- [ ] **Step 2: Run them and watch them fail.** `cd api && npx jest schema`
- [ ] **Step 3: Add the enum and both tables,** with the doc comments the store schema already carries — in particular why cost lives here and reaches no read path (rule 18), and why `soldOrderId` is the only direction the FK runs.
- [ ] **Step 4: Generate the migration** — `cd api && npx drizzle-kit generate` — and read the SQL before committing it.
- [ ] **Step 5: Run `npx jest schema` and watch them pass.**
- [ ] **Step 6: Commit** — `feat(store): the brand registry and the vault card table`

---

## Task 3: Brands, from the catalogue and from the committed artwork

**Files:**
- Create: `api/src/store/brand-registry.service.ts`, `api/src/store/brand-registry.service.spec.ts`
- Modify: `api/src/store/store.module.ts`

**Interfaces:**
- Consumes: `FulfilmentProvider.catalogue()` (Task 2 of slice 1), `schema.storeBrand`.
- Produces:

```ts
export interface BrandRow {
  id: string; slug: string; name: string; category: string; colour: string;
  productId: number | null; lowStockThreshold: number;
}
class BrandRegistryService {
  list(): Promise<BrandRow[]>;
  syncFromCatalogue(now?: number): Promise<{ created: number; updated: number }>;
  bySlug(slug: string): Promise<BrandRow | null>;
  setLowStockThreshold(slug: string, threshold: number): Promise<BrandRow>;
}
```

`syncFromCatalogue` upserts one row per catalogue product, keyed on `keyword` → `slug`, carrying `product_id`, `name` and `category` from the catalogue and `colour` from `web/src/features/store/brand-assets.generated.json`'s deterministic fallback palette — **the same hash** the browser already uses, so a brand's colour does not change when it gains a row. It never deletes: a product the provider dropped may still have stock behind it. A brand the provider does not carry is created by the load path (Task 5) with `product_id` null.

- [ ] **Step 1: Write the failing tests** (real PostgreSQL)

```ts
it('creates one brand per catalogue product, keyed on its keyword', ...)
it('updates a renamed product without creating a second row', ...)
it('never deletes a brand whose product the catalogue dropped', ...)
it('gives a brand the same colour the browser derives for it', ...)
it('bounds the low-stock threshold to 0..10000', ...)
```

- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement the service** and register it in `store.module.ts`.
- [ ] **Step 4: Run and verify.**
- [ ] **Step 5: Commit** — `feat(store): one row per brand, synced from the catalogue`

---

## Task 4: What a vault card sells for

**Files:**
- Create: `api/src/store/vault-pricing.ts`, `api/src/store/vault-pricing.spec.ts`

**Interfaces:**
- Produces:

```ts
/** Rule 17. `providerPriceInr` is null where the provider does not carry it. */
export function defaultSellPriceInr(
  providerPriceInr: string | null,
  faceValueInr: string,
): string;
/** Throws BadRequestException naming both figures. Rule 17's ceiling. */
export function assertNotAboveProvider(
  priceInr: string,
  providerPriceInr: string | null,
): void;
```

Pure functions over `inr()` strings — no database, no provider call. The caller supplies the provider's current `customer_price` for the same brand and face value; `null` means it does not sell that pack at all, and then the ceiling does not apply and the default is face value.

- [ ] **Step 1: Write the failing tests**

```ts
it("defaults to the provider's customer price for the same brand and face value", ...)
it('defaults to face value where the provider does not carry the brand', ...)
it('allows a price below the provider\'s', ...)
it('refuses a price above the provider\'s, naming both figures', ...)   // Review Focus #3
it('allows a price equal to the provider\'s', ...)
it('refuses a zero or negative price', ...)
```

- [ ] **Step 2: Run them and watch them fail.** `cd api && npx jest vault-pricing`
- [ ] **Step 3: Implement both functions,** with the header explaining why face value was rejected as the default (Rooter sells below face, so defaulting to face made our own stock the dearer tile on every shared brand).
- [ ] **Step 4: Run and verify.**
- [ ] **Step 5: Commit** — `feat(store): rule 17 pricing for our own stock`

---

## Task 5: Loading stock, and the duplicate it must reject

**Files:**
- Create: `api/src/store/vault.service.ts`, `api/src/store/vault.service.spec.ts`
- Modify: `api/src/store/store.module.ts`

**Interfaces:**
- Consumes: `CodeFingerprint` (Task 1), `SecretBox` (slice 1), `BrandRegistryService` (Task 3), `defaultSellPriceInr` / `assertNotAboveProvider` (Task 4), and `CatalogueService.browse()` — which exists since slice 1 — for the provider's current price for this brand and face value, read **once per batch**, not per line.
- Produces:

```ts
export interface LoadBatchInput {
  brandSlug: string;
  faceValueInr: string;
  costInr: string;
  priceInr?: string;           // omitted means the rule 17 default
  expiresAt?: string | null;   // ISO date; null is a card with no expiry
  /** One `code,pin` per line. The pin is optional — plenty of brands issue none. */
  codes: string;
  actorId: string;
}
export interface LoadReport {
  batchId: string;
  loaded: number;
  priceInr: string;
  rejected: { line: number; reason: string }[];
}
class VaultService { loadBatch(input: LoadBatchInput): Promise<LoadReport> }
```

One batch is one transaction; a rejected line never stops the batch. Rejections are reported per line with the line number: a blank code, a code already in the vault (the unique index on `fingerprint`, caught per insert rather than pre-read — a pre-read loses a race with a second paste), a malformed pin, more than 2 comma fields. The sell price is resolved **once** for the batch and echoed in the report, so the operator sees what the default did.

- [ ] **Step 1: Write the failing tests** (real PostgreSQL)

```ts
it('loads one card per pasted line, sealed, never in plaintext', ...)
it('seals each code under the current key id', ...)
it('rejects a code already in the vault and loads the rest', ...)       // Review Focus #2
it('rejects the same paste submitted twice, loading nothing the second time', ...)  // Review Focus #2
it('reports each rejected line by its line number and reason', ...)
it('defaults the sell price by rule 17 and echoes it', ...)
it('refuses a batch priced above the provider', ...)                   // Review Focus #3
it('records what we paid on the row and in no read path', ...)         // rule 18
it('writes one audit row for the batch, with no code in it', ...)
it('accepts a card with no expiry', ...)
```

- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement `loadBatch`.** A duplicate surfaces as SQLSTATE `23505`; reuse `isUniqueViolation`'s walk-the-cause-chain approach from `purchase.service.ts:36` rather than trusting the top-level error shape — lift it into a shared helper if a second copy would otherwise appear.
- [ ] **Step 4: Run and verify.**
- [ ] **Step 5: Commit** — `feat(store): load voucher stock in bulk, duplicates rejected by line`

---

## Task 6: Listing, voiding and the privileged reveal

**Files:**
- Create: `api/src/auth/v1/roles.ts`, `api/src/auth/v1/roles.spec.ts`
- Modify: `api/src/store/vault.service.ts`, `api/src/store/vault.service.spec.ts`, `api/src/store/store.controller.ts`, `api/src/store/store.controller.spec.ts`, `api/src/store/store.dto.ts`, `api/src/disputes/resolution.service.ts`

**Interfaces:**
- Produces:

```ts
export function hasRole(db: Db, userId: string, role: RoleName): Promise<boolean>;

/** No cost, price or margin field exists on this type. Added columns are excluded by default. */
export interface PublicVaultCard {
  id: string; brandSlug: string; brandName: string; faceValueInr: string;
  codeMasked: string;            // first 4 characters, then dashes. Never the code.
  hasPin: boolean;
  expiresAt: string | null; status: VaultCardStatus;
  exposedAt: string | null; soldOrderId: string | null; createdAt: string;
}
export interface VaultMoney { costInr: string; priceInr: string; marginInr: string }
class VaultService {
  list(filter: { brandSlug?: string; status?: VaultCardStatus; q?: string; withMoney: boolean }):
    Promise<{ cards: (PublicVaultCard & Partial<VaultMoney>)[]; totals?: VaultMoney }>;
  voidCard(id: string, actorId: string, reason: string): Promise<PublicVaultCard>;
  reveal(id: string, actorId: string, reason: string): Promise<{ code: string; pin: string | null }>;
}
```

Routes, all on the existing controller: `GET v1/admin/store/vault` and `GET v1/admin/store/vault/brands` behind `StaffGuard` + `@RequiresStaff()`; `POST v1/admin/store/vault/batches`, `POST v1/admin/store/vault/:id/void`, `POST v1/admin/store/vault/:id/reveal` and `PATCH v1/admin/store/vault/brands/:slug` behind `AdminGuard` + `@RequiresAdmin()`. `withMoney` is **never** a client parameter: the controller sets it from `hasRole(db, user.sub, 'SUPER_ADMIN')`. Totals are summed in SQL.

`voidCard` refuses a `SOLD` card (rule 19) and is a soft delete — `status = 'VOIDED'`, `voidedAt`, `voidReason` — with an audit row. `reveal` demands a non-blank reason, writes the audit row, stamps `exposedAt`, and returns the opened secret; it refuses a `SOLD` card, whose code belongs to the customer and has its own owner-only route.

- [ ] **Step 1: Write the failing tests**

```ts
// roles.spec.ts
it('is true for a user holding the role, false otherwise', ...)

// vault.service.spec.ts
it('masks every code in the list', ...)
it('omits cost, price and margin unless money is asked for', ...)       // Review Focus #4
it('sums the totals in SQL, as strings', ...)
it('voids an unsold card with a reason and an audit row', ...)
it('refuses to void a sold card', ...)                                  // rule 19
it('hides voided cards from the default list and keeps the row', ...)
it('reveals an unsold code with a reason, an audit row, and the exposed flag', ...)
it('refuses a reveal with a blank reason', ...)
it('refuses to reveal a sold card', ...)
it('leaves an exposed card sellable', ...)                              // rule 16

// store.controller.spec.ts
it('serves a SUPPORT caller the list with no money columns and no totals', ...)  // Review Focus #4
it('serves a SUPER_ADMIN caller the money columns', ...)
it('refuses a customer the vault list', ...)
it('refuses a SUPPORT caller the reveal, the void and the batch load', ...)
```

- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement `hasRole`, point `resolution.service.ts`'s inline SUPER_ADMIN query at it, and implement the three service methods and their routes** with the DTOs beside the existing ones in `store.dto.ts`.
- [ ] **Step 4: Run `npx jest vault roles store.controller disputes` and verify.**
- [ ] **Step 5: Commit** — `feat(store): the vault's admin list, void and privileged reveal`

---

## Task 7: The claim — earliest expiry first, one winner

**Files:**
- Modify: `api/src/store/vault.service.ts`, `api/src/store/vault.service.spec.ts`, `api/src/settings/platform-settings.ts`, `api/src/settings/platform-settings.service.spec.ts`
- Create: `api/src/store/vault-claim.spec.ts` (concurrency, real PostgreSQL, in the style of `p2p/concurrency.spec.ts`)

**Interfaces:**
- Produces:

```ts
export interface ClaimedCard {
  id: string; brandId: string; faceValueInr: string; priceInr: string; costInr: string;
  secret: SealedSecret;          // copied onto the order, not re-sealed
}
class VaultService {
  /** Inside the caller's transaction. Null means no sellable stock. */
  claim(tx: Db, brandId: string, faceValueInr: string, now: number): Promise<ClaimedCard | null>;
  stockFor(now: number): Promise<VaultOption[]>;   // Task 9's VaultStockReader
}
```

`giftcard.expiryFloorDays`: INTEGER, default 30, min 1, max 365, with a description saying nothing within the floor sells and that stock crossing it is marked rather than destroyed.

The claim is one statement: `SELECT ... WHERE brand_id = $1 AND face_value_inr = $2 AND status = 'AVAILABLE' AND (expires_at IS NULL OR expires_at > $3) ORDER BY expires_at ASC NULLS LAST, created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED`, where `$3` is `now + floor days`. The expiry bound lives **in this query**, not only in the housekeeping job: the job runs daily and a card crosses the floor at any hour.

- [ ] **Step 1: Write the failing tests**

```ts
// vault.service.spec.ts
it('claims the earliest expiry first', ...)
it('claims a card with no expiry only after every dated one', ...)
it('never claims a card inside the expiry floor', ...)                  // Review Focus #5
it('never claims a voided, sold or expired card', ...)
it('claims an exposed card like any other', ...)
it('answers null when the brand has no stock at that face value', ...)
it('reads the floor from giftcard.expiryFloorDays', ...)

// vault-claim.spec.ts — real PostgreSQL, two live transactions
it('gives the last card of a denomination to exactly one of two concurrent claims', ...)  // Review Focus #1
it('lets the loser claim the next card rather than blocking on the winner', ...)
```

- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Add the setting and implement `claim` and `stockFor`.**
- [ ] **Step 4: Run `npx jest vault settings` and verify.**
- [ ] **Step 5: Commit** — `feat(store): claim stock earliest-expiry-first, one card to one buyer`

---

## Task 8: The vault sale, and the two-tier router

> **Built 2026-12-15. Three things the plan did not foresee, all forced by
> option-id addressing:** (1) `CatalogueService.productByKeyword` had to be
> added — resolving an option id through `browse()` applies the
> `giftcard.topupsEnabled` filter, which turned the precise `TOPUPS_DISABLED`
> refusal into a 503; identity resolution must not be subject to a display
> filter. (2) `PurchaseService` depends on a narrow `VaultClaimer` port rather
> than on `VaultService`, so a provider-path test does not have to build an
> encryption key and a brand registry to prove our own stock was empty.
> (3) The mock adapter's reserved back-door packs (`998`, `999`) were
> deliberately absent from the catalogue, so they had no option id at all;
> they now hang off a `mock-terminal` product of their own instead of
> borrowing Amazon's and Free Fire's identity, which also removes a
> brand-plus-face-value collision with Free Fire's real ₹100.
>
> **Ordering corrected 2026-12-15: build Task 9 before this task.** Task 8's
> Interfaces block consumes `CatalogueService.packForOption`, and Task 9 is
> what builds it. Task 9 in turn consumes only `VaultService.stockFor`, which
> Task 7 already shipped — so 9 → 8 resolves cleanly and 8 → 9 does not. Doing
> 8 first would mean writing a throwaway option resolver and then deleting it.
> Nothing in either task's content changes; only the order.

**Files:**
- Modify: `api/src/store/fulfilment.port.ts`, `api/src/store/purchase.service.ts`, `api/src/store/purchase.service.spec.ts`, `api/src/store/store.dto.ts`, `api/src/store/store.dto.spec.ts`, `api/src/store/store.controller.ts`, `api/src/store/store.controller.spec.ts`
- Create: `api/src/store/vault-sale.spec.ts` (the journal, real PostgreSQL)

**Interfaces:**
- Consumes: `VaultService.claim` (Task 7), `CatalogueService.packForOption` (Task 9).
- Produces: `Pack.optionId: string` (`"<brandSlug>:<faceValueInr>"`), `Pack.packId: number | null`, and `BuyGiftCardInput.optionId` replacing `packId`.

**One addressing scheme.** Every option the catalogue renders — provider-backed, vault-backed or both — is addressed by `optionId`, because rule 2 of the spec's settled details matches the router on brand plus face value, and a brand is 1:1 with a catalogue product in the registry. `packId` stays on `Pack` for the provider call and is null for a denomination only the vault holds. Slice 1 and 2's specs move with the DTO in this task; there is no transition period and no second scheme.

**The sale.** `buy()` keeps every existing guard in the existing order (idempotency key, replay read, capability, option resolution, top-up rules, price echo, rate, tolerance), then routes:

1. `claim(tx, brand, faceValue, now)` inside the purchase transaction. On a card:
   `postDebit(accountId, 'AVAILABLE', usdt, { idempotencyKey: 'giftcard:<key>', lines: [AVAILABLE DEBIT, platform REVENUE CREDIT] })`, mark the card `SOLD` with `soldOrderId`, insert the order `source: 'VAULT'`, `status: 'COMPLETED'`, the card's `secret_*` copied across, `providerCostInr` = the card's `costInr`, `productKeyword` = the brand slug, and `packId` / `productId` = the provider's where the brand has one, **null** otherwise (Task 2 made both nullable). Post the customer's "it is ready" notification **inside the same transaction**, as `NotificationService` requires.
2. No card, and the brand has a provider pack: slice 1's path, unchanged.
3. Neither: `ConflictException` — out of stock.

**Rule 12 changed on 2026-12-15 and this throw is now a seam, not an ending.**
Tier 3 — broadcasting the order to merchant desks — replaces exactly this
branch, in its own plan
([`2026-12-15-giftcard-tier3-merchant-sourcing.md`](2026-12-15-giftcard-tier3-merchant-sourcing.md),
design [`../specs/2026-12-15-giftcard-tier3-merchant-sourcing-design.md`](../specs/2026-12-15-giftcard-tier3-merchant-sourcing-design.md)).
Build this task's branch as the plain refusal it is today: tier 3's Task 5
replaces it once the two-tier router exists, and writing it twice is the one
thing the ordering is chosen to avoid. Nothing else in this task changes.

A vault sale enters **no** `LOCKED` state and writes **no** `EXTERNAL` leg, and nothing re-reads the catalogue after the claim. A top-up can never be served from the vault: `pack.requiresUid` routes straight past step 1 (rule 13).

- [ ] **Step 1: Write the failing tests**

```ts
// vault-sale.spec.ts
it('posts AVAILABLE to REVENUE in one journal, with no LOCKED leg and no EXTERNAL leg', ...)
it('writes the order already COMPLETED, carrying the card\'s sealed code', ...)
it('marks the claimed card SOLD against the order', ...)
it('lets the owner reveal the code through the existing route', ...)
it('posts exactly one journal for a replayed Idempotency-Key, and sells one card', ...)
it('never serves a requires_uid pack from the vault', ...)              // rule 13
it('records no cost journal for what we paid the distributor', ...)     // rule 18

// purchase.service.spec.ts
it('prefers the vault over the provider when both hold the denomination', ...)  // rule 12
it('falls through to the provider when the vault is empty', ...)
it('refuses when neither source holds it', ...)
it('refuses when the vault price moved under the customer', ...)        // PRICE_CHANGED, vault sold out mid-session
it('addresses an option the provider does not carry at all', ...)
```

- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Add `optionId` to the port and the DTO, implement the router and the vault sale,** and update slice 1/2's specs to the new address.
- [ ] **Step 4: Run `npx jest store` and verify the whole store suite, not only the new files.**
- [ ] **Step 5: Commit** — `feat(store): sell from the vault first, in one journal`

---

## Task 9: One tile per brand, the union of denominations

> **Built 2026-12-15, with one deviation from the plan below.** The merge does
> **not** live in `CatalogueService`. Putting it there is a dependency cycle
> (`VaultService` already consumes `CatalogueService`) and, worse, a real bug:
> `VaultService` reads `catalogue.browse()` for the *provider's* price when
> pricing a new batch under rule 17, so a merged `browse()` would have the
> vault pricing its own stock against a figure its own stock had already
> moved. `CatalogueService.browse()` therefore stays the provider's view and
> the merge lives in a new `StorefrontService`, which depends on the vault
> through `VAULT_STOCK_READER`. `packForOption` also returns `OptionForOrder`
> — both sources side by side — rather than `PackForOrder`, because the
> router's job is to choose between them. Everything else below is as planned.

**Files:**
- Create: `api/src/store/vault.port.ts`
- Modify: `api/src/store/catalogue.service.ts`, `api/src/store/catalogue.service.spec.ts`, `api/src/store/store.module.ts`

**Interfaces:**
- Produces:

```ts
export interface VaultOption {
  brandSlug: string; faceValueInr: string; priceInr: string; available: number;
}
export interface VaultStockReader { stockFor(now: number): Promise<VaultOption[]> }

class CatalogueService {
  browse(now?: number): Promise<BrowseResult>;                 // merged
  /** Supersedes `packForOrder(packId)`. Same `PackForOrder` type, addressed by option. */
  packForOption(optionId: string, now?: number): Promise<PackForOrder | null>;
}
```

`browse` merges by brand: a denomination both sources hold appears once, priced by **whichever source will serve it** — the vault while it has stock, the provider otherwise (decision 1 of the decision doc) — and a denomination only the vault holds appears as an extra option on that brand's tile. Where both hold it, the price is `min(vault priceInr, provider priceInr)`: rule 17 fixes the ceiling when stock is loaded, but the provider's price moves afterwards and rule 12 still sends the sale to the vault, so the cap is re-applied here. The sale still comes from the vault; only the price is capped. `inStock` is true if either source has it. Vault brands survive `UNREACHABLE`: when the provider is gone the response carries vault options alone rather than dropping to empty, which is the outage this slice was argued from. No field on the response says which source served an option.

- [ ] **Step 1: Write the failing tests**

```ts
it('shows one tile per brand with the union of both sources\' denominations', ...)
it('prices a shared denomination from the vault while the vault has stock', ...)
it('prices it from the provider once the vault is empty', ...)
it("caps a vault price that now sits above the provider's", ...)        // Review Focus #3
it('keeps serving vault brands while the provider is UNREACHABLE', ...)
it('exposes nothing that says which source serves an option', ...)
it('marks a denomination in stock if either source has it', ...)
it('resolves an optionId back to its brand and face value', ...)
it('answers null for an optionId no source holds', ...)
```

- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement the merge** behind `VaultStockReader`, wired to `VaultService` in `store.module.ts`, so the catalogue depends on the interface and not the service.
- [ ] **Step 4: Run and verify.**
- [ ] **Step 5: Commit** — `feat(store): merge our own stock into the catalogue`

---

## Task 10: Housekeeping — expiry and low stock

**Files:**
- Modify: `api/src/store/vault.service.ts`, `api/src/store/vault.service.spec.ts`, `api/src/jobs/jobs.service.ts`, `api/src/jobs/jobs.service.spec.ts`, `api/src/jobs/jobs.module.ts`, `api/src/jobs/jobs.module.spec.ts`

**Interfaces:**
- Produces: `VaultService.housekeep(now?: number): Promise<{ expired: number; lowStockNotified: number }>`, reached from `JobsTargets.vaultHousekeeping` on `@Cron(CronExpression.EVERY_DAY_AT_2AM)`.

Marks every `AVAILABLE` card past the expiry floor `EXPIRED` — marked, not destroyed: an admin may still be able to return it. Then, per brand, counts sellable stock and posts one in-app notification to **each** `SUPER_ADMIN` (there is no role broadcast in the table) when it has fallen to or below `lowStockThreshold`, stamping `lowStockNotifiedAt` so the next run is silent, and clearing the stamp once stock rises back above the threshold.

- [ ] **Step 1: Write the failing tests**

```ts
it('marks a card past the expiry floor EXPIRED and keeps the row', ...)
it('leaves a card with no expiry alone', ...)
it('notifies every SUPER_ADMIN once when a brand crosses its threshold', ...)
it('does not notify again on the next run', ...)
it('notifies again after the brand is restocked and falls back', ...)
it('counts only sellable stock towards the threshold', ...)             // not voided, sold or expired
// jobs.service.spec.ts
it('does not overlap a vault housekeeping run with itself', ...)
```

- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement `housekeep` and wire the job target.**
- [ ] **Step 4: Run `npx jest vault jobs` and verify.**
- [ ] **Step 5: Commit** — `feat(store): mark expiring stock and warn before a brand runs out`

---

## Task 11: A dead code, replaced from stock

**Files:**
- Create: `api/src/store/replacement.service.ts`, `api/src/store/replacement.service.spec.ts`
- Modify: `api/src/store/store.controller.ts`, `api/src/store/store.controller.spec.ts`, `api/src/store/store.dto.ts`, `api/src/store/store.module.ts`

**Interfaces:**
- Produces:

```ts
export type ReplacementOutcome =
  | { kind: 'REPLACED'; cardId: string }
  | { kind: 'REFUNDED'; usdtAmount: string; rateInr: string };
class ReplacementService {
  replace(orderId: string, actorId: string, reason: string): Promise<ReplacementOutcome>;
}
```

Route `POST v1/admin/store/orders/:id/replace` behind `AdminGuard` + `@RequiresAdmin()`. One transaction: void the dead card with the reason, claim the next matching card for the same brand and face value, copy its secret onto the order and point it at the order. **No money moves** — the customer already paid for what they are finally getting. With no matching card, post a compensating journal refunding the USDT **at the rate frozen on the original order**, never today's, set the order `FAILED`, and notify the customer. Refuses an order that is not `COMPLETED`, and refuses a provider order (a dead provider code is the provider's own path, not this one).

- [ ] **Step 1: Write the failing tests** (real PostgreSQL)

```ts
it('voids the dead card and delivers the next matching one, with no journal', ...)
it('leaves the customer revealing the new code on the same order', ...)
it('refunds at the rate frozen on the original order when nothing matches', ...)  // rule 21
it('posts the refund as a compensating journal, never by editing a balance', ...)
it('refuses an order that is not COMPLETED', ...)
it('refuses a provider order', ...)
it('refuses a blank reason', ...)
it('writes an audit row naming the dead card and the replacement', ...)
```

- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement the service and the route.**
- [ ] **Step 4: Run and verify.**
- [ ] **Step 5: Commit** — `feat(store): replace a dead voucher from stock, or refund at the frozen rate`

---

## Task 12: The INVENTORY tab on the live vault

**Files:**
- Modify: `web/src/features/admin/admin-adapter.ts`, `web/src/features/admin/admin-adapter.test.ts`, `web/src/features/admin/AdminGiftCardsPage.tsx`, `web/src/lib/admin-store.ts`
- Create: `web/src/features/admin/admin-vault.test.tsx`

**Interfaces:**
- Consumes: the Task 6 and Task 5 routes.
- Produces: `fetchVault`, `fetchVaultBrands`, `loadVaultBatch`, `voidVaultCard`, `revealVaultCard`, `setBrandThreshold` in `admin-adapter.ts`, typed off the response shapes above.

The tab keeps its confirmed layout: the brand filter, the search box and the table. Changed in four places — the three money columns (paid, sells for, margin) and a totals strip, rendered only when the response carries them; the add-stock form becomes a batch paste with a rejected-lines report; the eye icon calls the real privileged reveal behind a typed reason; and the trash icon calls `voidVaultCard` with a reason instead of `deleteInventoryItem`, which removed the row outright. The mock `giftCardInventory` bindings and `deleteInventoryItem` leave `admin-store.ts`; FORWARDED and SIMULATOR keep theirs untouched. No figure is computed in the browser — the totals strip renders the server's strings.

- [ ] **Step 1: Write the failing tests**

```ts
it('lists the vault the engine returned, not the seeded inventory', ...)
it('renders the server totals and computes no figure itself', ...)
it('hides the money columns and the totals strip when the response omits them', ...)  // Review Focus #4
it('loads a pasted batch and shows which lines were rejected and why', ...)
it('reveals a code only after a reason is typed, and marks the card exposed', ...)
it('voids an unsold card with a reason', ...)
it('offers no void on a sold card', ...)
it('shows an honest error when a vault read is refused', ...)
```

- [ ] **Step 2: Run them and watch them fail.** `cd web && npx vitest run admin-vault`
- [ ] **Step 3: Add the adapter calls and wire the tab;** delete the inventory mock bindings.
- [ ] **Step 4: Run `npx vitest run` and confirm the admin baseline did not move.**
- [ ] **Step 5: Commit** — `feat(web): the in-house vault on the admin screen`

---

## Task 13: The customer's merged tile

**Files:**
- Modify: `web/src/features/store/store-adapter.ts`, `web/src/features/store/store-adapter.test.ts`, `web/src/features/customer/GiftCardsPage.tsx`, `web/src/features/customer/GiftCardsPage.test.tsx`

The screen's layout does not change. The option a customer taps is addressed by `optionId`, the denominations rendered are whatever the merged catalogue returned, and nothing on the screen says where a card came from. The `PRICE_CHANGED` path already written in slice 1 covers a vault denomination selling out between render and tap — it re-renders at the provider's price — and is asserted here rather than re-implemented.

- [ ] **Step 1: Write the failing tests**

```ts
it('renders every denomination the merged catalogue returned', ...)
it('buys by optionId', ...)
it('shows nothing about which source serves a card', ...)
it('re-renders at the new price when the option it showed sold out', ...)
```

- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Wire the adapter and the screen.**
- [ ] **Step 4: Run `npx vitest run` and confirm the customer baseline did not move.**
- [ ] **Step 5: Commit** — `feat(web): the customer's catalogue, merged`

---

## Task 14: The record

**Files:** Modify `CHANGELOG.md`, `RUNBOOK.md`, `docs/DEPENDENCIES.md`, `docs/DEMO.md`, `questions/data.js`

- [ ] **Step 1: Write the runbook incidents** — "A brand has run out of stock", "A customer reports a dead voucher code" (the replacement route, and when it refunds instead), and "A voucher code was revealed by an admin" (what `exposedAt` means for a support ticket).
- [ ] **Step 2: Changelog `0.6.0`** in the shape of `0.5.0`: what was added, what rule each piece enforces, and that rule 18 keeps distributor rupees out of the ledger.
- [ ] **Step 3: Close `DEPENDENCIES.md` §5.4.5's second half** — the HMAC key exists now and the API will not start without it — and fold the duplicated §5.4.7 row into the one that supersedes it.
- [ ] **Step 4: Record the slice in `DEMO.md`** — the two-tier path, and that `GET /v1/admin/store/vault` is `SUPPORT`-readable without money columns.
- [ ] **Step 5: Run everything.** `cd api && npx jest && npm run lint` · `cd web && npx vitest run && npm run lint && npm run build`
- [ ] **Step 6: Commit** — `docs(store): record the vault`
