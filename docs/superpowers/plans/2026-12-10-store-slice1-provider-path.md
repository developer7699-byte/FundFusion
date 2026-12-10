# Digital store, slice 1 — the provider path Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer buys a gift card voucher with USDT from the provider's live catalogue, the ledger records it correctly, and the code comes back behind an authenticated reveal.

**Architecture:** One `FulfilmentProvider` port with two adapters — a mock selected by env, and Rooter over HTTP. A catalogue service caches the provider's catalogue in process and serves it read-only through a 30 minute grace period when the provider is unreachable. A purchase posts `AVAILABLE → LOCKED` and nothing else; a polling job moves the order to `COMPLETED` (`LOCKED → EXTERNAL + REVENUE`), `FAILED` (`LOCKED → AVAILABLE`) or `MANUAL_REVIEW` (money stays put). Codes are AES-256-GCM encrypted at rest and decrypted only by their owner, one order at a time.

**Tech Stack:** NestJS 11, Drizzle ORM, PostgreSQL, `decimal.js` via `src/money/money.ts`, jest + supertest, React 19, TanStack Query v5, Vitest + Testing Library.

**Spec:** [`docs/superpowers/specs/2026-12-10-gift-cards-and-the-vault-design.md`](../specs/2026-12-10-gift-cards-and-the-vault-design.md)

## Global Constraints

- **The ledger is the only truth** (PRD §5.1). No code writes a balance column. Every correction is a compensating journal.
- **A JavaScript `number` never holds money.** USDT is `NUMERIC(38,18)`, INR is `NUMERIC(20,2)`, both cross the boundary as strings, computed with `Decimal` from `src/money/money.ts`.
- **Never mock PostgreSQL** in a ledger or matching test. Use `makeTestDb()` from `src/ledger/test-db.ts`.
- **Every money mutation requires an `Idempotency-Key`**, read with `idempotencyKeyFrom`/`@IdempotencyKey()`. There is no fallback when the header is absent.
- **Secrets are not settings.** `ROOTER_BASE_URL`, `ROOTER_WEBSITE_SECRET` and `GIFTCARD_ENCRYPTION_KEY` are environment variables. None appears in `system_setting`, in `PLATFORM_SETTINGS`, or in any API response.
- **No provider cost figure and no provider display string reaches the browser.** A Flipkart pack's `label` and `denomination` both read `"10 ₹9.75 ₹10 -2.5%"`; the `₹9.75` is our cost. We build our own labels.
- **Commits are one line, conventional-commit shaped, with no attribution trailer** (CLAUDE.md).
- **UI visual freeze** (CLAUDE.md 2026-11-28): wire what exists. A missing control is raised as a question, never invented.
- **Deliberately not in this slice**, so it is not mistaken for an omission: the vault and everything in it, game top-ups and the UID screen, the brand registry table, the HMAC duplicate fingerprint, and the ROUTER tab's `endpoint`/`apiKey` inputs. Those inputs are a real defect but they sit on a client-side mock holding an invented key, so they go with the rest of that screen in slice 3.
- Slice 1 is the provider path only. `source` is always `'PROVIDER'`; the vault arrives in slice 3. Game top-ups are slice 2 — this slice filters `requiresUid` products out of the catalogue it serves.

## Review Focus

1. **A provider money value that does not round-trip to `NUMERIC(20,2)`** — `858.0600000000001` arriving as a JSON number must be refused, never truncated to `858.06`. Owned by Task 4.
2. **The rate feed down at submit** — pricing fails closed with no order row and no debit, rather than falling back to a stale or zero rate. Owned by Task 7.
3. **Two concurrent purchases carrying the same `Idempotency-Key`** — one order, one debit, the second request returning the first order. Owned by Task 7.
4. **The same terminal provider state observed twice** — two polls both seeing `COMPLETED` must post one journal, not two, and must not credit `REVENUE` twice. Owned by Task 8.
5. **A cost field or provider display string in an HTTP response** — the catalogue read, the order read and the order list all have to be clean, because the order response repeats `rooter_payable_price`, `margin_percent` and `net_profit`. Owned by Tasks 4 and 10.

---

## Part A — the provider behind a port

### Task 1: The `GIFT_CARD` capability

**Files:**
- Modify: `api/src/db/schema/enums.ts:21-27`
- Modify: `api/src/db/schema/capability.spec.ts:78-82`
- Create: `api/drizzle/0019_*.sql` (generated)

**Interfaces:**
- Produces: `capabilityKey` enum gains `'GIFT_CARD'` and `'UTILITY'`. `CapabilityService.can(userId, 'GIFT_CARD')` becomes answerable.

- [ ] **Step 1: Update the failing assertion**

In `capability.spec.ts`, replace the two `not.toContain` assertions with:

```ts
it('declares the phase-2 store keys', () => {
  expect(values).toContain('GIFT_CARD');
  expect(values).toContain('UTILITY');
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd api && npx jest src/db/schema/capability.spec.ts -t 'phase-2 store keys'`
Expected: FAIL — the enum does not contain `GIFT_CARD`.

- [ ] **Step 3: Add both values to `capabilityKey` in `enums.ts`**

Append `'GIFT_CARD'` and `'UTILITY'` to the enum array. Replace the comment above it: the keys are no longer deliberately absent — record that they entered in phase 2 per `docs/decisions/2026-12-05-phase-2-store-and-recharge.md`, that `GIFT_CARD` is granted to `CUSTOMER` only, and that `UTILITY` is granted to nobody until recharge exists.

- [ ] **Step 4: Generate the migration**

Run: `cd api && npm run db:generate`
Then hand-edit the generated SQL to append the grant, which drizzle cannot infer:

```sql
INSERT INTO role_capability (role, capability)
SELECT 'CUSTOMER', 'GIFT_CARD'
WHERE NOT EXISTS (
  SELECT 1 FROM role_capability WHERE role = 'CUSTOMER' AND capability = 'GIFT_CARD'
);
```

- [ ] **Step 5: Apply and verify**

Run: `cd api && npm run db:migrate && npx jest src/db/schema/capability.spec.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add api/src/db/schema/enums.ts api/src/db/schema/capability.spec.ts api/drizzle
git commit -m "feat(capability): gift card and utility keys enter the registry"
```

---

### Task 2: Two platform settings

**Files:**
- Modify: `api/src/settings/platform-settings.ts`
- Modify: `api/src/settings/platform-settings.service.spec.ts`

**Interfaces:**
- Produces: `settings.integer('giftcard.markupBps')` and `settings.integer('giftcard.priceToleranceBps')`.

`giftcard.markupBps` is the store's own markup, kept separate from `rate.markupBps` because a provider card already carries its margin inside `customer_price` — applying P2P's 3% on top would charge twice. Default 0.

`giftcard.priceToleranceBps` is how far the USDT figure the customer was shown may drift from the figure computed at submit before the purchase is refused. The rupee price must match exactly; the USDT figure cannot, because the rate moves between the screen rendering and the tap.

- [ ] **Step 1: Write the failing test**

```ts
it('defaults the gift card markup to zero', async () => {
  await expect(service.integer('giftcard.markupBps')).resolves.toBe(0);
});

it('defaults the gift card price tolerance to 50 bps', async () => {
  await expect(service.integer('giftcard.priceToleranceBps')).resolves.toBe(50);
});

it('refuses a markup above its bound', async () => {
  await expect(service.set('giftcard.markupBps', 1001, adminId, 'too high'))
    .rejects.toThrow(/max/i);
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd api && npx jest src/settings/platform-settings.service.spec.ts -t 'gift card'`
Expected: FAIL — unknown setting key.

- [ ] **Step 3: Add both entries to `PLATFORM_SETTINGS`**

`giftcard.markupBps`: `kind: 'INTEGER'`, `default: 0`, `min: 0`, `max: 1000`.
`giftcard.priceToleranceBps`: `kind: 'INTEGER'`, `default: 50`, `min: 0`, `max: 500`.
Each needs a `description` in the register's existing voice, naming why it is not `rate.markupBps`.

- [ ] **Step 4: Run and verify**

Run: `cd api && npx jest src/settings/platform-settings.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/settings
git commit -m "feat(settings): gift card markup and price tolerance"
```

---

### Task 3: The port and the mock adapter

**Files:**
- Create: `api/src/store/fulfilment.port.ts`
- Create: `api/src/store/mock-fulfilment.adapter.ts`
- Test: `api/src/store/mock-fulfilment.adapter.spec.ts`

**Interfaces:**
- Produces, in `fulfilment.port.ts`:

```ts
export const FULFILMENT_PROVIDER = Symbol('FULFILMENT_PROVIDER');

export type ProviderOrderState =
  | 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'MANUAL_REVIEW';

/** Browser-safe. There is deliberately no cost field on this type. */
export interface Pack {
  packId: number;
  /** Our label, built from faceValueInr. Never the provider's. */
  label: string;
  faceValueInr: string;
  priceInr: string;
  inStock: boolean;
}

export interface Product {
  productId: number;
  keyword: string;
  name: string;
  category: string;
  requiresUid: boolean;
  uidLabel: string | null;
  packs: Pack[];
}

export interface Catalogue {
  products: Product[];
  isStale: boolean;
  syncedAt: Date | null;
}

/** Server-only: carries the cost the COMPLETED journal splits on. */
export interface PackForOrder extends Pack {
  productId: number;
  productName: string;
  costInr: string;
}

export interface CreateOrderRequest {
  packId: number;
  externalOrderId: string;
  idempotencyKey: string;
  gamingUid?: string;
}

export interface ProviderOrder {
  providerOrderId: string;
  state: ProviderOrderState;
  code: string | null;
  pin: string | null;
  errorCode: string | null;
}

export interface FulfilmentProvider {
  catalogue(): Promise<Catalogue>;
  packForOrder(packId: number): Promise<PackForOrder | null>;
  createOrder(req: CreateOrderRequest): Promise<ProviderOrder>;
  readOrder(providerOrderId: string): Promise<ProviderOrder>;
}
```

The cost split lives on `PackForOrder` and nowhere else. A browser leak is then impossible by construction rather than by remembering to delete a field.

- [ ] **Step 1: Write the failing tests**

```ts
describe('MockFulfilmentAdapter', () => {
  it('serves a frozen catalogue of four products across four categories', async () => {
    const c = await adapter.catalogue();
    expect(c.products).toHaveLength(4);
    expect(new Set(c.products.map((p) => p.category)).size).toBe(4);
  });

  it('exposes no cost field on any pack', async () => {
    const c = await adapter.catalogue();
    const keys = Object.keys(c.products[0].packs[0]);
    expect(keys).toEqual(['packId', 'label', 'faceValueInr', 'priceInr', 'inStock']);
  });

  it('builds its own label from the face value', async () => {
    const c = await adapter.catalogue();
    expect(c.products[0].packs[0].label).toBe('₹500');
  });

  it('drives an order PENDING then COMPLETED with a code and pin', async () => {
    const created = await adapter.createOrder({ packId: 1, externalOrderId: 'e1', idempotencyKey: 'k1' });
    expect(created.state).toBe('PENDING');
    const settled = await adapter.readOrder(created.providerOrderId);
    expect(settled.state).toBe('COMPLETED');
    expect(settled.code).toMatch(/^MOCK-/);
  });

  it('returns MANUAL_REVIEW for the pack reserved to that outcome', async () => {
    const created = await adapter.createOrder({ packId: MOCK_HELD_PACK_ID, externalOrderId: 'e2', idempotencyKey: 'k2' });
    await expect(adapter.readOrder(created.providerOrderId)).resolves.toMatchObject({ state: 'MANUAL_REVIEW', code: null });
  });

  it('returns FAILED with INVALID_UID for the pack reserved to that outcome', async () => {
    const created = await adapter.createOrder({ packId: MOCK_FAIL_PACK_ID, externalOrderId: 'e3', idempotencyKey: 'k3' });
    await expect(adapter.readOrder(created.providerOrderId)).resolves.toMatchObject({ state: 'FAILED', errorCode: 'INVALID_UID' });
  });

  it('replays an idempotency key to the same provider order', async () => {
    const a = await adapter.createOrder({ packId: 1, externalOrderId: 'e4', idempotencyKey: 'same' });
    const b = await adapter.createOrder({ packId: 1, externalOrderId: 'e5', idempotencyKey: 'same' });
    expect(b.providerOrderId).toBe(a.providerOrderId);
  });
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `cd api && npx jest src/store/mock-fulfilment.adapter.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write `fulfilment.port.ts`**

Types only, exactly as in the Interfaces block. No implementation.

- [ ] **Step 4: Implement `MockFulfilmentAdapter implements FulfilmentProvider`**

In-memory, deterministic, no network and no clock dependency beyond an injected `now`. Export `MOCK_HELD_PACK_ID` and `MOCK_FAIL_PACK_ID` so tests and demos can reach every state. The frozen catalogue mirrors the shape of the real one — four products across Entertainment, Food & Dining, Gaming and Shopping, at least one `requiresUid` product so slice 1's filter has something to filter.

- [ ] **Step 5: Run and verify**

Run: `cd api && npx jest src/store/mock-fulfilment.adapter.spec.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add api/src/store
git commit -m "feat(store): fulfilment port and the mock adapter"
```

---

### Task 4: The Rooter adapter

**Files:**
- Create: `api/src/store/provider-money.ts`
- Create: `api/src/store/rooter.adapter.ts`
- Test: `api/src/store/provider-money.spec.ts`, `api/src/store/rooter.adapter.spec.ts`

**Interfaces:**
- Consumes: every type in `fulfilment.port.ts` (Task 3).
- Produces: `inrFromProvider(value: unknown): string`, and `RooterAdapter implements FulfilmentProvider`, constructed with `{ baseUrl: string; secret: string; fetch?: typeof fetch }`.

**The provider's wire shape is not fully known.** The deployment has been returning `404 Application not found` since 2026-12-10, so `POST /api/v1/orders` request fields could not be re-read. Known from the 2026-12-06 probe: auth is a single `x-api-secret` header; the create body carries `external_order_id`, `payment_verified` and, for UID products, `gaming_uid`; an `Idempotency-Key` is honoured and replays return `duplicate: true` with the same `order_id`. Paths are `GET /api/v1/catalog`, `POST /api/v1/orders`, `GET /api/v1/orders/{order_id}`. **Read `GET /openapi.json` and reconcile the request body before marking this task done.** The mock adapter is what unblocks every downstream task meanwhile.

- [ ] **Step 1: Write the failing money tests**

```ts
describe('inrFromProvider', () => {
  it('converts a JSON number through its string form', () => {
    expect(inrFromProvider(858.06)).toBe('858.06');
  });

  it('accepts a whole number', () => {
    expect(inrFromProvider(899)).toBe('899.00');
  });

  it('refuses a value that does not round-trip to NUMERIC(20,2)', () => {
    expect(() => inrFromProvider(858.0600000000001)).toThrow(/round-trip/i);
  });

  it('refuses a value too large for the column', () => {
    expect(() => inrFromProvider(1e20)).toThrow(/range/i);
  });

  it('refuses null, undefined and a non-numeric string', () => {
    for (const bad of [null, undefined, 'abc', {}]) {
      expect(() => inrFromProvider(bad)).toThrow();
    }
  });
});
```

- [ ] **Step 2: Write the failing adapter tests**

Drive a stub `fetch`; no network.

```ts
it('strips every cost field and the provider label from the catalogue', async () => {
  // stub returns a pack with label '10 ₹9.75 ₹10 -2.5%', rooter_payable_price 9.75,
  // margin_percent 1.0, customer_price 9.85, face_value 10
  const c = await adapter.catalogue();
  const json = JSON.stringify(c);
  expect(json).not.toContain('9.75');
  expect(json).not.toContain('margin');
  expect(c.products[0].packs[0].label).toBe('₹10');
  expect(c.products[0].packs[0].priceInr).toBe('9.85');
});

it('keeps the cost only on packForOrder', async () => {
  await expect(adapter.packForOrder(14894)).resolves.toMatchObject({ costInr: '9.75', priceInr: '9.85' });
});

it('sends the website secret as x-api-secret and never as x-admin-secret', async () => { /* assert on the stub's recorded headers */ });

it('never calls a path under /api/v1/admin', async () => { /* assert on the stub's recorded URLs */ });

it('maps the provider states onto ProviderOrderState unchanged', async () => { /* PENDING, PROCESSING, COMPLETED, FAILED, MANUAL_REVIEW */ });

it('strips rooter_payable_price, margin_percent and net_profit from an order read', async () => {
  const o = await adapter.readOrder('o1');
  expect(JSON.stringify(o)).not.toMatch(/payable|margin|profit/i);
});

it('throws rather than returning a partial catalogue when a pack price will not round-trip', async () => { /* one bad pack poisons the read */ });
```

- [ ] **Step 3: Run both and watch them fail**

Run: `cd api && npx jest src/store/provider-money.spec.ts src/store/rooter.adapter.spec.ts`
Expected: FAIL — modules not found.

- [ ] **Step 4: Implement `inrFromProvider`**

`new Decimal(String(value))`, reject more than 2 decimal places with a message naming round-trip, then `inrString(inr(d))` so the existing range check applies. This is the only place in the system where money enters as a number (PRD §5 rule 3).

- [ ] **Step 5: Implement `RooterAdapter`**

Build `label` as `₹${faceValueInr}` from our own number; never copy `label` or `denomination`. Map provider fields onto the port's types field by field — never spread a provider object into one of ours, because that is how a cost field survives a schema change at their end.

- [ ] **Step 6: Run and verify**

Run: `cd api && npx jest src/store`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add api/src/store
git commit -m "feat(store): rooter adapter with provider money validation"
```

---

### Task 5: The catalogue service

**Files:**
- Create: `api/src/store/catalogue.service.ts`
- Test: `api/src/store/catalogue.service.spec.ts`

**Interfaces:**
- Consumes: `FulfilmentProvider` (Task 3).
- Produces:

```ts
export type ProviderReachability = 'OK' | 'GRACE' | 'UNREACHABLE';

export interface BrowseResult {
  products: Product[];           // requiresUid filtered out in slice 1
  reachability: ProviderReachability;
  isStale: boolean;
  servedAt: Date;
}

class CatalogueService {
  browse(now?: number): Promise<BrowseResult>;
  packForOrder(packId: number): Promise<PackForOrder | null>;
  reachability(now?: number): ProviderReachability;
}
```

Cache in the service instance with a 60s TTL — a field, like `RateService.lastGood`, not a new dependency. Redis runs in docker-compose but nothing in `api/src` has ever connected to it, and `p2p.gateway.ts:51` records the single-instance assumption that makes an in-process cache correct here. On a failed fetch, keep serving the last good catalogue for **30 minutes** from the last success, with `reachability: 'GRACE'`; past that, `UNREACHABLE` and an empty product list. The first failed fetch flips reachability immediately — the grace period governs what is served, not what is reported.

- [ ] **Step 1: Write the failing tests**

```ts
it('serves the provider catalogue and caches it for 60 seconds', async () => { /* two browses, one provider call */ });

it('filters out products that require a UID', async () => {
  const r = await service.browse();
  expect(r.products.every((p) => !p.requiresUid)).toBe(true);
});

it('reports GRACE and still serves products when the provider fails inside 30 minutes', async () => {
  await service.browse(t0);
  provider.catalogue = jest.fn().mockRejectedValue(new Error('404'));
  const r = await service.browse(t0 + 20 * 60_000);
  expect(r.reachability).toBe('GRACE');
  expect(r.products.length).toBeGreaterThan(0);
});

it('reports UNREACHABLE and serves nothing past 30 minutes', async () => {
  const r = await service.browse(t0 + 31 * 60_000);
  expect(r.reachability).toBe('UNREACHABLE');
  expect(r.products).toEqual([]);
});

it('recovers to OK when the provider answers again', async () => { /* … */ });

it('refuses to serve a pack for order while UNREACHABLE', async () => {
  await expect(service.packForOrder(1)).resolves.toBeNull();
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `cd api && npx jest src/store/catalogue.service.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `CatalogueService`**

Takes the port alone. Time arrives as a `now` parameter, as `WithdrawalService.request` does, so the grace boundary is testable without fake timers.

- [ ] **Step 4: Run and verify**

Run: `cd api && npx jest src/store/catalogue.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/store
git commit -m "feat(store): catalogue cache with an outage grace period"
```

---

### Task 6: Encrypting a code at rest

**Files:**
- Create: `api/src/store/secret-box.ts`
- Test: `api/src/store/secret-box.spec.ts`
- Modify: `.env.example` (repo root — there is no `api/.env.example`; the root file already documents api-only vars like `DATABASE_URL`, `BSC_HD_SEED` and `RESEND_API_KEY`)

**Interfaces:**
- Produces:

```ts
export interface SealedSecret {
  ciphertext: string;  // base64
  nonce: string;       // base64
  tag: string;         // base64
  keyId: string;
}

class SecretBox {
  seal(plaintext: string): SealedSecret;
  open(sealed: SealedSecret): string;
}
```

AES-256-GCM from node `crypto`. Keys come from `GIFTCARD_ENCRYPTION_KEYS`, a comma-separated list of `keyId:base64key`; the **first** entry is the one `seal` uses, and every entry stays available to `open`, which is what makes a rotation a background migration instead of an outage. Slice 3 adds the HMAC fingerprint beside this; slice 1 does not need it, because a provider code arrives once and is never loaded in bulk.

- [ ] **Step 1: Write the failing tests**

```ts
it('round-trips a code', () => {
  const sealed = box.seal('AMZN-9921-4820-KMS2');
  expect(box.open(sealed)).toBe('AMZN-9921-4820-KMS2');
});

it('produces different ciphertext for the same plaintext', () => {
  expect(box.seal('X').ciphertext).not.toBe(box.seal('X').ciphertext);
});

it('stamps the first configured key id', () => {
  expect(box.seal('X').keyId).toBe('k2');
});

it('opens a secret sealed under an older key', () => { /* seal under k1, open with k2 first */ });

it('refuses a tampered ciphertext rather than returning rubbish', () => {
  const s = box.seal('X');
  expect(() => box.open({ ...s, ciphertext: flipOneByte(s.ciphertext) })).toThrow();
});

it('refuses to construct with no keys configured', () => {
  expect(() => new SecretBox('')).toThrow(/GIFTCARD_ENCRYPTION_KEYS/);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `cd api && npx jest src/store/secret-box.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `SecretBox`**

Constructor parses the key list and throws on an empty or malformed one, so the process cannot start able to write codes it will never read back.

- [ ] **Step 4: Document the variable**

Add `GIFTCARD_ENCRYPTION_KEYS` to `.env.example` at the repo root with a generation one-liner in a comment and a line saying it never goes in the database and never on a screen. **No real key is committed.**

- [ ] **Step 5: Run and verify**

Run: `cd api && npx jest src/store/secret-box.spec.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add api/src/store api/.env.example
git commit -m "feat(store): aes-gcm secret box with key rotation"
```

---

## Part B — the order

### Task 7: The order table and the purchase

**Files:**
- Create: `api/src/db/schema/store.ts`
- Modify: `api/src/db/schema/index.ts`, `api/src/db/schema/enums.ts`
- Create: `api/src/store/purchase.service.ts`
- Test: `api/src/store/purchase.service.spec.ts`
- Create: `api/drizzle/0020_*.sql` (generated)

**Interfaces:**
- Consumes: `CatalogueService.packForOrder` (Task 5), `SecretBox` (Task 6), `PostingService.postDebit`, `AccountService.ensureAccount`, `RateService.quote`, `CapabilityService.can`, `AuditService.record`, `NotificationService.post`.
- Produces:

```ts
export type GiftCardOrder = typeof schema.giftCardOrder.$inferSelect;

class PurchaseService {
  buy(input: {
    userId: string;
    packId: number;
    shownPriceInr: string;
    shownUsdt: string;
    idempotencyKey: string;
    now?: number;
  }): Promise<GiftCardOrder>;
}
```

`giftCardOrderStatus` enum: `'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'MANUAL_REVIEW'`.

`gift_card_order` columns: `id`, `userId → user.id`, `accountId`, `source text notNull default 'PROVIDER'`, `providerOrderId text unique nullable`, `productId integer`, `productName text`, `packId integer`, `packLabel text`, `faceValueInr inr`, `priceInr inr`, `providerCostInr inr`, `rateInr inr`, `usdtAmount usdt`, `status`, `errorCode text nullable`, `secretCiphertext/secretNonce/secretTag/secretKeyId text nullable`, `idempotency text notNull unique`, `createdAt`, `updatedAt`.

`providerCostInr` is stored because the `COMPLETED` journal splits on it, and is **never serialised**. It is the one cost figure that lives on our side of the boundary.

The order of checks inside `buy`, which the tests pin: idempotency replay first (a retry must not be refused for a reason the first attempt already consumed), then capability, then the pack, then the price echo, then the rate, then the journal.

**The rounding rule, which the test pins exactly:** `usdtAmount = payoutDown(priceInr / rate, 18)`; at settlement `usdtCost = payoutDown(providerCostInr / rate, 18)` and `usdtRevenue = usdtAmount − usdtCost`. Computing revenue by division instead would leave the journal short by a sub-unit residue.

- [ ] **Step 1: Write the failing tests**

Against `makeTestDb()`. No mocked PostgreSQL.

```ts
it('debits AVAILABLE into LOCKED and nothing else', async () => {
  const o = await purchase.buy({ userId, packId: 1, shownPriceInr: '858.06', shownUsdt: '8.226845637583892617', idempotencyKey: 'k1' });
  expect(o.status).toBe('PENDING');
  expect(o.usdtAmount).toBe('8.226845637583892617');
  await expect(balances.balances(accountId)).resolves.toMatchObject({ AVAILABLE: '91.773154362416107383', LOCKED: '8.226845637583892617' });
});

it('freezes the rate on the order row', async () => {
  expect(o.rateInr).toBe('104.30');
});

it('refuses when the rupee price the customer saw has changed', async () => {
  await expect(purchase.buy({ ...base, shownPriceInr: '820.00' })).rejects.toThrow(/price/i);
});

it('refuses when the USDT figure drifted past the tolerance', async () => { /* 50 bps */ });

it('accepts a USDT figure inside the tolerance', async () => { /* 10 bps */ });

it('refuses without the GIFT_CARD capability', async () => { /* ForbiddenException */ });

it('fails closed when pricing is unavailable, writing no order and moving no money', async () => {
  rates.quote = jest.fn().mockRejectedValue(new ServiceUnavailableException());
  await expect(purchase.buy(base)).rejects.toThrow();
  await expect(countOrders()).resolves.toBe(0);
  await expect(balances.balances(accountId)).resolves.toMatchObject({ LOCKED: '0.000000000000000000' });
});

it('returns the first order when the same Idempotency-Key arrives twice', async () => {
  const a = await purchase.buy({ ...base, idempotencyKey: 'same' });
  const b = await purchase.buy({ ...base, idempotencyKey: 'same' });
  expect(b.id).toBe(a.id);
  await expect(countOrders()).resolves.toBe(1);
});

it('debits once when two concurrent buys share an Idempotency-Key', async () => {
  const [a, b] = await Promise.allSettled([purchase.buy({ ...base, idempotencyKey: 'race' }), purchase.buy({ ...base, idempotencyKey: 'race' })]);
  await expect(countOrders()).resolves.toBe(1);
  await expect(balances.balances(accountId)).resolves.toMatchObject({ LOCKED: '8.226845637583892617' });
});

it('refuses when the provider is UNREACHABLE', async () => { /* packForOrder null */ });

it('refuses an empty Idempotency-Key', async () => { /* BadRequestException */ });
```

- [ ] **Step 2: Run and watch them fail**

Run: `cd api && npx jest src/store/purchase.service.spec.ts`
Expected: FAIL — `giftCardOrder` is not exported from the schema.

- [ ] **Step 3: Write the schema and generate the migration**

Add `giftCardOrderStatus` to `enums.ts`, create `store.ts`, re-export from `index.ts`, then `npm run db:generate && npm run db:migrate`.

- [ ] **Step 4: Implement `PurchaseService.buy`**

The journal is `postDebit(accountId, 'AVAILABLE', usdtString(total), { idempotencyKey: 'giftcard:' + key, memo: …, lines: [AVAILABLE DEBIT, LOCKED CREDIT] }, tx)`, mirroring `WithdrawalService.request`. The order row is inserted in the same transaction. Uniqueness on `idempotency` is what makes the concurrent case one order rather than two.

- [ ] **Step 5: Run and verify**

Run: `cd api && npx jest src/store/purchase.service.spec.ts`
Expected: PASS, all thirteen.

- [ ] **Step 6: Commit**

```bash
git add api/src/db/schema api/src/store api/drizzle
git commit -m "feat(store): gift card order and the locking purchase"
```

---

### Task 8: Settlement — the three terminal states

**Files:**
- Create: `api/src/store/settlement.service.ts`
- Test: `api/src/store/settlement.service.spec.ts`

**Interfaces:**
- Consumes: `FulfilmentProvider.readOrder`, `SecretBox.seal`, `PostingService`, `NotificationService`.
- Produces:

```ts
class StoreSettlementService {
  /** Reads the provider and applies whatever it says. Idempotent per order. */
  advance(orderId: string): Promise<GiftCardOrder>;
  /** Every order not in a terminal state, oldest first. */
  pending(limit: number): Promise<GiftCardOrder[]>;
}
```

| Provider state | Journal | Side effects |
|---|---|---|
| `PROCESSING` | none | status only |
| `COMPLETED` | `LOCKED −total`, `EXTERNAL +usdtCost`, `REVENUE +usdtRevenue` | seal code and pin onto the row; notify the customer, email allowed, **code never in the body** |
| `FAILED` | `LOCKED −total`, `AVAILABLE +total` | store `errorCode`; notify the customer |
| `MANUAL_REVIEW` | **none** | notify every `SUPER_ADMIN` once |

- [ ] **Step 1: Write the failing tests**

```ts
it('splits LOCKED into EXTERNAL and REVENUE on COMPLETED, and the three legs sum to zero', async () => {
  await settlement.advance(orderId);
  const legs = await journalLegs('giftcard-complete:' + orderId);
  expect(sum(legs)).toBe('0');
  expect(legFor(legs, 'EXTERNAL')).toBe('8.145349952061361457');
  expect(legFor(legs, 'REVENUE')).toBe('0.081495685522531160');
});

it('seals the code and pin and stores no plaintext anywhere on the row', async () => {
  const row = await rowFor(orderId);
  expect(JSON.stringify(row)).not.toContain('MOCK-');
  expect(row.secretKeyId).toBeTruthy();
});

it('returns the exact USDT that was debited on FAILED, not a re-quote', async () => {
  // rate moves to 109 between purchase and failure
  await expect(balances.balances(accountId)).resolves.toMatchObject({ AVAILABLE: '100.000000000000000000', LOCKED: '0.000000000000000000' });
});

it('leaves the money in LOCKED on MANUAL_REVIEW', async () => {
  await expect(balances.balances(accountId)).resolves.toMatchObject({ LOCKED: '8.226845637583892617' });
  await expect(journalCount(orderId)).resolves.toBe(1); // the purchase only
});

it('notifies every SUPER_ADMIN once when an order is held', async () => { /* two admins, two rows, advance twice, still two */ });

it('posts one journal when COMPLETED is observed twice', async () => {
  await settlement.advance(orderId);
  await settlement.advance(orderId);
  await expect(journalCount(orderId)).resolves.toBe(2); // purchase + one completion
  await expect(revenueTotal()).resolves.toBe('0.081495685522531160');
});

it('never puts the code in the notification body', async () => {
  const n = await notificationFor(userId);
  expect(n.body).not.toContain(code);
});

it('leaves a COMPLETED order alone if the provider later says FAILED', async () => { /* terminal is terminal */ });
```

- [ ] **Step 2: Run and watch them fail**

Run: `cd api && npx jest src/store/settlement.service.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `StoreSettlementService.advance`**

Select the order `.for('update')` and return early if it is already terminal — that is what makes a double observation one journal. Journal idempotency keys are `giftcard-complete:${orderId}` and `giftcard-failed:${orderId}`, so even a lost update cannot double-post.

- [ ] **Step 4: Run and verify**

Run: `cd api && npx jest src/store/settlement.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/store
git commit -m "feat(store): settle a provider order into the ledger"
```

---

### Task 9: The polling clock

**Files:**
- Modify: `api/src/jobs/jobs.service.ts:5-15`, `api/src/jobs/jobs.service.spec.ts`
- Modify: `api/src/jobs/jobs.module.ts` (the `JobTargets` object literal and its imports)

**Run this task AFTER Task 10.** `jobs.module.ts:27` builds `const targets: JobTargets = {…}`, so the moment `pollStoreOrders` joins the interface that literal must implement it — which needs `StoreSettlementService` injectable, which needs the `StoreModule` that Task 10 creates. `JobsModule` imports `StoreModule`, exactly as it already imports `P2pModule` and `NotificationsModule`.

**Interfaces:**
- Consumes: `StoreSettlementService.pending`, `.advance` (Task 8).
- Produces: `JobTargets.pollStoreOrders(): Promise<void>`.

Polling is the only safety net slice 1 has: 2026-12-05 rule 9's webhook waits on a signing secret the client has not sent, and an unverified public endpoint that can mark an order `COMPLETED` is never shipped.

- [ ] **Step 1: Write the failing test**

```ts
it('polls store orders on an interval and never overlaps itself', async () => {
  const targets = { ...stubs, pollStoreOrders: jest.fn().mockImplementation(() => never()) };
  const jobs = new JobsService(targets, { enabled: true }, log);
  void jobs.pollStoreOrders();
  void jobs.pollStoreOrders();
  expect(targets.pollStoreOrders).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Run and watch it fail**

Run: `cd api && npx jest src/jobs/jobs.service.spec.ts -t 'store orders'`
Expected: FAIL — `pollStoreOrders` is not on `JobTargets`.

- [ ] **Step 3: Add the target and the clock**

`@Interval(15_000) pollStoreOrders()` beside `expireOrders`, routed through the existing `run()` overlap guard. The implementation behind it reads `pending(50)` and advances each.

- [ ] **Step 4: Run and verify**

Run: `cd api && npx jest src/jobs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/jobs api/src/app.module.ts
git commit -m "feat(jobs): poll store orders to their terminal state"
```

---

### Task 10: The HTTP surface

**Files:**
- Create: `api/src/store/store.controller.ts`, `api/src/store/store.dto.ts`, `api/src/store/store.module.ts`
- Test: `api/src/store/store.controller.spec.ts`
- Modify: `api/src/app.module.ts`

**Interfaces:**
- Consumes: Tasks 5, 7, 8.
- Produces, all under `V1AuthGuard`, with the money routes additionally behind `MoneyGateGuard` and `@RequiresMoneyGate()`:

| Route | Returns |
|---|---|
| `GET /v1/store/catalogue` | `{ products, reachability, isStale }` |
| `POST /v1/store/orders` | the order, no code; requires `Idempotency-Key` |
| `GET /v1/store/orders` | the caller's own orders, **never a code** |
| `GET /v1/store/orders/:id/code` | `{ code, pin }`, owner only, one order at a time |
| `GET /v1/admin/store/held` | held orders, `AdminGuard` (`SUPER_ADMIN` only), **read-only — no resolve action** |

`BuyGiftCardDto`: `packId` (`@IsInt()`), `shownPriceInr` and `shownUsdt` (`@IsNumberString()` — money crosses as strings).

- [ ] **Step 1: Write the failing tests**

```ts
it('never returns a cost field or a provider label from the catalogue', async () => {
  const res = await request(app).get('/v1/store/catalogue').set(auth);
  expect(JSON.stringify(res.body)).not.toMatch(/payable|margin|profit|discount_percent/i);
});

it('refuses a purchase with no Idempotency-Key', async () => { /* 400 */ });

it('never includes a code in the order list', async () => {
  const res = await request(app).get('/v1/store/orders').set(auth);
  expect(JSON.stringify(res.body)).not.toContain(plaintextCode);
});

it('reveals the code to its owner', async () => { /* 200, { code, pin } */ });

it('refuses to reveal another user\'s code', async () => { /* 404, not 403 — an id that is not yours does not exist */ });

it('refuses to reveal a code before the order completed', async () => { /* 409 */ });

it('refuses the held queue to a non-admin', async () => { /* 403 */ });

it('exposes no resolve route', async () => {
  await request(app).post(`/v1/admin/store/held/${id}/resolve`).set(adminAuth).expect(404);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `cd api && npx jest src/store/store.controller.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the DTOs, controller and module**

Wire the adapter by env in `store.module.ts`: `ROOTER_BASE_URL` present selects `RooterAdapter`, otherwise `MockFulfilmentAdapter`. Selected by env, not by build (2026-12-05 rule 2), so a demo and a test run the production path. Follow `WalletV1Module`'s factory style, since `CatalogueService` and `PurchaseService` both take a `SettingsReader`.

- [ ] **Step 4: Run and verify**

Run: `cd api && npx jest src/store && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/store api/src/app.module.ts
git commit -m "feat(store): http surface for the catalogue, orders and the held queue"
```

---

## Part C — the screens

### Task 11: Brand artwork, fetched once and committed

**Files:**
- Create: `web/scripts/fetch-brand-assets.mjs`
- Create: `web/src/features/store/brand-assets.ts`
- Create: `web/public/brands/` (the fetched files)
- Test: `web/src/features/store/brand-assets.test.ts`
- Modify: `web/package.json` (a `brands:fetch` script)

**Interfaces:**
- Produces: `brandAsset(keyword: string): { logo: string | null; colour: string }`.

The catalogue carries no artwork — no image, logo or colour. The script runs **once, by hand, at build time**; the backend never reaches the internet during a purchase. A brand with no fetched asset falls back to a deterministic colour from a fixed palette, hashed from the keyword, so a brand the provider adds next month is never blank.

**Trademark note, carried from the design doc:** these are trademarks fetched from the open internet, recorded as the client's risk in `DEPENDENCIES.md` §5.4.6, and replaced the day an approved logo pack arrives.

- [ ] **Step 1: Write the failing test**

```ts
it('returns the same colour for the same keyword every time', () => {
  expect(brandAsset('flipkart').colour).toBe(brandAsset('flipkart').colour);
});

it('returns a palette colour for a brand it has never seen', () => {
  expect(PALETTE).toContain(brandAsset('brand-invented-today').colour);
});

it('returns a logo path for a brand that has one', () => {
  expect(brandAsset('flipkart').logo).toBe('/brands/flipkart.svg');
});

it('returns null rather than a broken path for a brand with no asset', () => {
  expect(brandAsset('brand-invented-today').logo).toBeNull();
});
```

- [ ] **Step 2: Run and watch it fail**

Run: `cd web && npx vitest run src/features/store/brand-assets.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the fetch script**

Node, no new dependency. Reads a keyword→source map at the top of the file, writes `web/public/brands/<keyword>.svg`, and records the brand colour into a generated `brand-assets.generated.json`. One consistent source for all of them; log every brand it could not fetch rather than failing the run.

- [ ] **Step 4: Implement `brandAsset`**

Reads the generated JSON, falls back to `PALETTE[hash(keyword) % PALETTE.length]`.

- [ ] **Step 5: Run the script, then the tests**

Run: `cd web && node scripts/fetch-brand-assets.mjs && npx vitest run src/features/store/brand-assets.test.ts`
Expected: PASS. Assets present under `web/public/brands/`.

- [ ] **Step 6: Commit**

```bash
git add web/scripts web/src/features/store web/public/brands web/package.json
git commit -m "feat(store): brand artwork fetched once and a colour fallback"
```

---

### Task 12: The customer catalogue and buy flow

**Files:**
- Create: `web/src/features/store/store-adapter.ts`
- Modify: `web/src/features/customer/components/GiftCardsModal.tsx`
- Test: `web/src/features/store/store-adapter.test.ts`, `web/src/features/customer/components/GiftCardsModal.test.tsx`

**Interfaces:**
- Consumes: the routes from Task 10, `brandAsset` from Task 11, `api()` from `web/src/lib/api.ts`, `newIdempotencyKey()` from `web/src/lib/idempotency.ts`.
- Produces: `fetchCatalogue()`, `buyGiftCard(input)`, `fetchMyVouchers()`, `revealVoucher(orderId)`, and the types the screens read.

Keep the confirmed screen's layout and visual language. What goes: the six hardcoded brands, the invented cashback badges, the round denominations, and the `rate` multiplication in JavaScript. What arrives: real products grouped by catalogue category, real packs, the server's USDT figure, and a price-changed path.

- [ ] **Step 1: Write the failing adapter tests**

```ts
it('sends an Idempotency-Key on a purchase', async () => { /* assert on the fetch stub */ });
it('sends back the exact price and USDT figures the screen displayed', async () => { /* … */ });
it('surfaces a 409 as a PriceChangedError carrying the new figures', async () => { /* … */ });
```

- [ ] **Step 2: Write the failing modal tests**

```ts
it('groups brands by the category the catalogue returned', async () => { /* … */ });
it('shows no cashback badge anywhere', async () => { expect(screen.queryByText(/cashback/i)).toBeNull(); });
it('offers only packs that are in stock', async () => { /* … */ });
it('disables buying and shows one line when the provider is in GRACE', async () => { /* … */ });
it('shows nothing to buy when the provider is UNREACHABLE', async () => { /* … */ });
it('shows the price-changed screen and buys at the new price on the second tap', async () => { /* … */ });
it('shows the code once on success, with a copy button', async () => { /* … */ });
it('warns that a revealed code cannot be returned, before the pay button', async () => {
  expect(screen.getByText(/cannot be (returned|refunded)/i)).toBeInTheDocument();
});
```

- [ ] **Step 3: Run both and watch them fail**

Run: `cd web && npx vitest run src/features/store src/features/customer/components/GiftCardsModal.test.tsx`
Expected: FAIL.

- [ ] **Step 4: Implement the adapter, then rewire the modal**

TanStack Query v5, `queryKey: ['store','catalogue']`. Every money figure rendered is a server string — the browser does no arithmetic on money (PRD §5.1).

- [ ] **Step 5: Run and verify**

Run: `cd web && npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add web/src/features
git commit -m "feat(web): gift card modal on the live catalogue"
```

---

### Task 13: Purchased vouchers, masked

**Files:**
- Modify: `web/src/features/customer/ops-pages.tsx` (`GiftHistory`)
- Test: `web/src/features/customer/gift-history.test.tsx`

**Interfaces:**
- Consumes: `fetchMyVouchers()`, `revealVoucher(orderId)` (Task 12).

The screen renders three hardcoded vouchers with their codes in plain text today. It becomes the caller's real orders with every code masked and a reveal per order, so an unlocked phone is not a wallet.

- [ ] **Step 1: Write the failing tests**

```ts
it('lists the caller\'s own orders', async () => { /* … */ });
it('renders no code until one is revealed', async () => { expect(screen.queryByText(/AMZN-/)).toBeNull(); });
it('fetches and shows one code when its reveal is tapped', async () => { /* one call, for that order id only */ });
it('shows a held order as held, with no reveal control', async () => { /* … */ });
it('shows a failed order as refunded, with no reveal control', async () => { /* … */ });
```

- [ ] **Step 2: Run and watch them fail**

Run: `cd web && npx vitest run src/features/customer/gift-history.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Rewire `GiftHistory`**

Delete the hardcoded array. Reveal state is per order and never cached into the list query.

- [ ] **Step 4: Run and verify**

Run: `cd web && npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/features/customer
git commit -m "feat(web): purchased vouchers behind a per-order reveal"
```

---

### Task 14: The held queue on the admin screen

**Files:**
- Modify: `web/src/features/admin/AdminGiftCardsPage.tsx`
- Modify: `web/src/features/admin/admin-adapter.ts`
- Test: `web/src/features/admin/admin-giftcards-held.test.tsx`

**Interfaces:**
- Consumes: `GET /v1/admin/store/held` (Task 10).

One section on the screen that already exists, leaving `INVENTORY`, `ROUTER`, `FORWARDED` and `SIMULATOR` on their client-side mock. **Read-only**: the resolve endpoint is `/api/v1/admin/*` at the provider, our key gets `403` there, and we deliberately do not hold the admin secret — so the screen must say in one line that resolution happens on the client's Rooter panel, or an admin will hunt for a button that cannot exist.

- [ ] **Step 1: Write the failing tests**

```ts
it('lists held orders with the customer, the pack and the amount held', async () => { /* … */ });
it('renders no resolve control', async () => { expect(screen.queryByRole('button', { name: /resolve/i })).toBeNull(); });
it('says where resolution actually happens', async () => { expect(screen.getByText(/Rooter/i)).toBeInTheDocument(); });
it('leaves the other tabs on their demo mock', async () => { /* the Demo badge is still rendered */ });
```

- [ ] **Step 2: Run and watch them fail**

Run: `cd web && npx vitest run src/features/admin/admin-giftcards-held.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Add `fetchHeldStoreOrders()` and the section**

- [ ] **Step 4: Run the whole suite both sides**

Run: `cd api && npm test && npm run typecheck && npm run lint` then `cd web && npx vitest run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/features/admin
git commit -m "feat(web): read-only held gift card queue"
```
