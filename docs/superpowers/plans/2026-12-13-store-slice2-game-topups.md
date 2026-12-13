# Game top-ups (store slice 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer buys a game top-up from the existing gift card screen — pack, player ID, confirm, pay — and it settles with no voucher code.

**Architecture:** The existing purchase path carries one more frozen field. `gift_card_order.gaming_uid` is written at purchase and is the single source of "this order expected no code": settlement, the reveal route and the held-order resolve all branch on it rather than re-reading the catalogue, which is re-synced every half hour. Visibility and buyability are one platform setting. No new route, table, capability or screen.

**Tech Stack:** NestJS 11, Drizzle ORM, PostgreSQL, `decimal.js` via `src/money/money.ts`, jest + supertest, React 19, TanStack Query v5, Vitest + Testing Library. The Python engine is not modified.

**Spec:** [`../specs/2026-12-13-game-topups-design.md`](../specs/2026-12-13-game-topups-design.md)

## Global Constraints

- **The ledger is the only truth** (PRD §5.1). No code writes a balance column. Every correction is a compensating journal.
- **A JavaScript `number` never holds money.** INR is `NUMERIC(20,2)`, USDT `NUMERIC(38,18)`, both cross the boundary as strings, computed with `Decimal` from `src/money/money.ts`.
- **Never mock PostgreSQL** in a ledger, purchase or settlement test. Use `makeTestDb()` from `src/ledger/test-db.ts`.
- **Money mutations require an `Idempotency-Key`.**
- **The UI is fixed.** On `GiftCardsPage.tsx` the only additions are the ID field and the confirm step. Nothing else on that screen is restyled, re-laid-out or reworded. The utilities mock (`BillPaymentModal.tsx`) gets no backend of any kind.
- **The engine is not touched.** `STRICT_TOPUP_MANUAL_REVIEW` stays `false` and `DRY_RUN` stays `true` in `engine/.env`.
- **The client's real player ID never enters the repository** (`DEPENDENCIES.md` §5.4.2). Tests use invented IDs.
- **Commit messages:** one line, conventional-commit shaped, no body unless essential, never a `Co-Authored-By` trailer.
- **Web baseline.** This branch inherits 50 failing web tests across 12 files from commits `cb8e900`/`db9d27d` (the UI partner's). That is the baseline here; Task 6 must add no new failures and is not responsible for the inherited ones.

## Review Focus

1. **A whitespace-only player ID** (`"   "`) — must be refused exactly like a missing one, not frozen as blank and sent to the engine. Test in Task 2.
2. **The setting turned off while an order is in flight** — a top-up already submitted must still settle. The gate is a purchase-time rule, never a settlement rule. Test in Task 3.
3. **`lastGamingUid` leaking across products or customers** — the ID from a Free Fire order must never pre-fill a BGMI field, and never another user's field. Test in Task 4.
4. **An idempotency replay carrying a different player ID** — the same `Idempotency-Key` with a changed `gamingUid` must return the original order and never re-freeze the ID. Test in Task 2.
5. **An admin resolving a held top-up as delivered** — must be accepted with no code, must seal no secret, and the reveal route must still answer 409 afterwards. Test in Task 5.

---

### Task 1: The setting, and the catalogue gate

**Files:**
- Modify: `api/src/settings/platform-settings.ts` (add the key beside `giftcard.markupBps`, line ~219)
- Modify: `api/src/store/catalogue.service.ts:113`
- Test: `api/src/store/catalogue.service.spec.ts`

**Interfaces:**
- Consumes: `SettingsReader.integer(key)`, already injected into `CatalogueService`.
- Produces: setting key `'giftcard.topupsEnabled'` (`INTEGER`, default `0`, min `0`, max `1`). `CatalogueService.browse()` is unchanged in this task; Task 4 gives it the caller.

- [ ] **Step 1: Write the failing tests**

```ts
it('hides products that need a player ID while top-ups are off', async () => {
  // MockFulfilmentAdapter product 3 'free-fire' has requiresUid: true.
  const { products } = await catalogue.browse();
  expect(products.map((p) => p.keyword)).not.toContain('free-fire');
});

it('serves them, with the label, once top-ups are on', async () => {
  await settings.set('giftcard.topupsEnabled', '1');
  const { products } = await catalogue.browse();
  const ff = products.find((p) => p.keyword === 'free-fire');
  expect(ff).toMatchObject({ requiresUid: true, uidLabel: expect.any(String) });
});
```

- [ ] **Step 2: Run them and watch the second fail**

Run: `npx jest src/store/catalogue.service.spec.ts -t 'player ID'`
Expected: the "hides" test passes (that is today's behaviour), the "serves them" test FAILS.

- [ ] **Step 3: Add the setting and make the filter conditional**

Register `'giftcard.topupsEnabled'` in `PLATFORM_SETTINGS` with a description naming what it gates and why it is off by default (no real player ID has verified a top-up yet; `DEPENDENCIES.md` §5.4.2). In `browse()`, read it alongside `giftcard.markupBps` and apply `.filter((p) => !p.requiresUid)` only when it is `0`.

- [ ] **Step 4: Run and verify**

Run: `npx jest src/store/catalogue.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/settings/platform-settings.ts api/src/store/catalogue.service.ts api/src/store/catalogue.service.spec.ts
git commit -m "feat(store): one setting gates game top-ups"
```

---

### Task 2: The column, and the purchase rules

**Files:**
- Modify: `api/src/db/schema/store.ts`
- Create: `api/drizzle/<generated>.sql` (via `npm run db:generate`, never hand-written)
- Modify: `api/src/store/store.dto.ts` (`BuyGiftCardDto`), `api/src/store/store.controller.ts` (pass it through `buy`)
- Modify: `api/src/store/purchase.service.ts:219` and `BuyGiftCardInput`
- Test: `api/src/store/purchase.service.spec.ts`, `api/src/store/store.dto.spec.ts`

**Interfaces:**
- Consumes: `'giftcard.topupsEnabled'` from Task 1.
- Produces: `gift_card_order.gaming_uid` (`text`, nullable); `BuyGiftCardInput.gamingUid?: string`; `BuyGiftCardDto.gamingUid?: string`.

- [ ] **Step 1: Write the failing tests**

```ts
// purchase.service.spec.ts — the three refusals and the freeze.
it('refuses a top-up while the setting is off, before any journal', …)      // ConflictException; journals unchanged
it('refuses a top-up with no player ID, naming the game’s own label', …)    // message contains 'Free Fire Player UID'
it('refuses a whitespace-only player ID the same way', …)                   // gamingUid: '   '
it('refuses a player ID sent for a pack that needs none', …)                // voucher pack + gamingUid
it('freezes the trimmed player ID onto the order', …)                       // row.gamingUid === '1774000001'
it('replays the original order when the same key arrives with a different ID', …)  // row.gamingUid unchanged

// store.dto.spec.ts — shape only; the requirement lives in the service.
it('accepts a buy with no gamingUid', …)
it('refuses a gamingUid that is blank after trimming', …)
it('refuses a gamingUid longer than the column’s bound', …)
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx jest src/store/purchase.service.spec.ts src/store/store.dto.spec.ts`
Expected: FAIL — `gamingUid` is not a property of the input, and the service refuses every `requiresUid` pack.

- [ ] **Step 3: Add the column and generate the migration**

`gamingUid: text('gaming_uid')` on `giftCardOrder`, with a comment saying null means a voucher and that this null is what settlement reads. Then `npm run db:generate --workspace api`, and `npm run db:migrate --workspace api`.

- [ ] **Step 4: Validate the shape, and enforce the requirement where the pack is known**

On `BuyGiftCardDto`: `@Transform` trim, `@IsOptional()`, `@IsString()`, `@IsNotEmpty()`, `@MaxLength(64)`, and a character class that refuses obvious nonsense without inventing a format the provider does not document — settle it in this task and say so in the property's comment.

In `PurchaseService.buy`, replace the single `pack.requiresUid` refusal with the three rules in spec order (setting off → refuse; needs an ID and none given → refuse naming `pack.uidLabel`; ID given for a pack needing none → refuse), all before the rate is read, and write the trimmed ID in the existing insert. Each refusal carries a machine-readable code in the same shape as the existing `PRICE_CHANGED`, so the screen branches on a code rather than on prose.

- [ ] **Step 5: Run and verify**

Run: `npx jest src/store/purchase.service.spec.ts src/store/store.dto.spec.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add api/src/db/schema/store.ts api/drizzle api/src/store/store.dto.ts api/src/store/store.controller.ts api/src/store/purchase.service.ts api/src/store/purchase.service.spec.ts api/src/store/store.dto.spec.ts
git commit -m "feat(store): freeze the player ID onto a top-up order"
```

---

### Task 3: Settling an order that has no code

**Files:**
- Modify: `api/src/store/settlement.service.ts` (the create call ~line 150; the guard at `:338`; the same condition in the `settleFrom` path)
- Modify: `api/src/store/mock-fulfilment.adapter.ts`
- Test: `api/src/store/settlement.service.spec.ts`, `api/src/store/settle-from-callback.spec.ts`

**Interfaces:**
- Consumes: `gift_card_order.gaming_uid` from Task 2.
- Produces: `MOCK_INVALID_UID_PACK_ID` (a reserved UID pack whose read answers `FAILED / INVALID_UID`); a COMPLETED top-up snapshot carries `code: null`.

- [ ] **Step 1: Write the failing tests**

```ts
// settlement.service.spec.ts
it('settles a top-up with no code and the same journals as a voucher', …)
  // status COMPLETED, secretCiphertext null, LOCKED split into EXTERNAL cost + REVENUE margin
it('still refuses a voucher that completed with no code', …)               // today's guard, unchanged
it('settles a top-up even after the setting is turned off', …)             // gate is purchase-time only
it('refunds a top-up the provider refused for an invalid player ID', …)    // MOCK_INVALID_UID_PACK_ID
it('sends the frozen player ID on the create call', …)                     // provider.createRequests[0].gamingUid

// settle-from-callback.spec.ts
it('settles a top-up from a callback that carries no code', …)
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx jest src/store/settlement.service.spec.ts src/store/settle-from-callback.spec.ts`
Expected: FAIL — a codeless COMPLETED order is refused for every order today.

- [ ] **Step 3: Teach the mock to speak top-up**

`snapshot()` omits `code`/`pin` for a COMPLETED order whose pack requires a UID, mirroring the engine's `delivery_type: DIRECT_TOPUP` with `code: None`. Add a third entry to `RESERVED_PACKS` — `MOCK_INVALID_UID_PACK_ID`, hanging off Free Fire with `requiresUid: true` — and have `readOrder` answer `FAILED / INVALID_UID` for it. Leave `MOCK_FAIL_PACK_ID` exactly as it is; slice 1's refund tests depend on it needing no UID, and its comment explains why.

- [ ] **Step 4: Make the guard expect a code only where one is owed**

In `complete()`, the "no code to seal" refusal becomes `row.gamingUid === null && !observed.code`. Both entry points already converge here, so the condition is written once. A top-up seals no secret and leaves every `secret_*` column null. Pass `gamingUid: row.gamingUid ?? undefined` on the create call. Update the guard's comment: a delivered top-up legitimately carries no code, and the engine says so with `delivery_type: DIRECT_TOPUP`.

- [ ] **Step 5: Run and verify**

Run: `npx jest src/store/settlement.service.spec.ts src/store/settle-from-callback.spec.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add api/src/store/settlement.service.ts api/src/store/mock-fulfilment.adapter.ts api/src/store/settlement.service.spec.ts api/src/store/settle-from-callback.spec.ts
git commit -m "fix(store): a delivered top-up settles without a code"
```

---

### Task 4: Reading a top-up back

**Files:**
- Modify: `api/src/store/purchase.service.ts` (`publicGiftCardOrder`, `PublicGiftCardOrder`)
- Modify: `api/src/store/store.controller.ts:178-201` (the reveal route)
- Modify: `api/src/store/catalogue.service.ts` (merge `lastGamingUid`), `api/src/store/store.controller.ts:73-78` (`browse` passes the caller)
- Test: `api/src/store/store.controller.spec.ts`, `api/src/store/catalogue.service.spec.ts`

**Interfaces:**
- Consumes: `gift_card_order.gaming_uid`; the existing `(user_id, created_at)` index.
- Produces: `PublicGiftCardOrder.gamingUid: string | null`; `GiftCardProduct.lastGamingUid: string | null` on the catalogue response.

- [ ] **Step 1: Write the failing tests**

```ts
// store.controller.spec.ts
it('shows the player ID on the order, where a voucher shows none', …)
it('answers 409 on the reveal route for a top-up, naming the account', …)   // not 'has not finished settling yet'

// catalogue.service.spec.ts
it('offers the ID from the caller’s last completed top-up', …)
it('does not offer an ID from a different product', …)                      // Review Focus 3
it('does not offer another customer’s ID', …)
it('does not offer an ID from an order that failed', …)                     // INVALID_UID is a known-bad value
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx jest src/store/store.controller.spec.ts src/store/catalogue.service.spec.ts`
Expected: FAIL — the public shape has no `gamingUid` and the catalogue has no `lastGamingUid`.

- [ ] **Step 3: Implement**

Add `gamingUid` to `publicGiftCardOrder`. In the reveal route, branch on `row.gamingUid !== null` **before** the settling check and answer `409` saying a top-up has no code and naming the account it went to. In `CatalogueService.browse(userId)`, merge the most recent `gaming_uid` per `productId` from that user's `COMPLETED` orders onto `requiresUid` products only — one grouped query, merged per request, never into the process-wide product cache.

- [ ] **Step 4: Run and verify**

Run: `npx jest src/store/`
Expected: PASS, whole store suite.

- [ ] **Step 5: Commit**

```bash
git add api/src/store/purchase.service.ts api/src/store/store.controller.ts api/src/store/catalogue.service.ts api/src/store/store.controller.spec.ts api/src/store/catalogue.service.spec.ts
git commit -m "feat(store): a top-up shows its player ID, not a code"
```

---

### Task 5: The held queue, and the resolve correction

**Files:**
- Modify: `api/src/store/store.controller.ts:165-248` (the held projection; the resolve route)
- Modify: `api/src/store/store.dto.ts` (`ResolveHeldOrderDto.code`)
- Test: `api/src/store/store.controller.spec.ts`, `api/src/store/store.dto.spec.ts`

**Interfaces:**
- Consumes: `gift_card_order.gaming_uid`.
- Produces: `gamingUid` on each held row; the code requirement enforced in the route rather than the DTO.

- [ ] **Step 1: Write the failing tests**

```ts
// store.controller.spec.ts
it('lists the player ID on a held top-up, so an operator knows which account to check', …)
it('accepts a COMPLETED resolution of a held top-up with no code', …)       // Review Focus 5
it('still refuses a COMPLETED resolution of a held voucher with no code', …)
it('refuses a code sent for a top-up resolution', …)
it('carries the player ID into the audit row', …)

// store.dto.spec.ts — the DTO now validates shape only
it('accepts a COMPLETED resolution with no code, which the route decides on', …)
it('still refuses a code that is blank after trimming', …)
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx jest src/store/store.controller.spec.ts src/store/store.dto.spec.ts`
Expected: FAIL — today's DTO rejects a codeless COMPLETED resolution before the route sees it, so a held top-up cannot be resolved as delivered.

- [ ] **Step 3: Move the requirement to where the row is known**

Drop the `@ValidateIf(status === 'COMPLETED')` requirement from `ResolveHeldOrderDto.code`, keeping the trim, `@IsOptional()`, `@IsString()`, `@IsNotEmpty()` and `@MaxLength(200)`. Rewrite that property's comment: the requirement moved because the DTO cannot tell a voucher from a top-up, and a top-up has no code to type. In `resolveHeldOrder`, after the row is loaded and before the audit row is written, refuse a `COMPLETED` voucher with no code and refuse a top-up that carries one. Add `gamingUid` to the held projection and to the audit entry's `newValue`.

- [ ] **Step 4: Run and verify**

Run: `npx jest src/store/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/store/store.controller.ts api/src/store/store.dto.ts api/src/store/store.controller.spec.ts api/src/store/store.dto.spec.ts
git commit -m "fix(store): a held top-up resolves without a code"
```

---

### Task 6: The field and the confirm step

**Files:**
- Modify: `web/src/features/store/store-adapter.ts` (`GiftCardProduct`, `BuyGiftCardInput`, the buy body)
- Modify: `web/src/features/customer/GiftCardsPage.tsx`
- Test: `web/src/features/customer/GiftCardsPage.test.tsx`

**Interfaces:**
- Consumes: `lastGamingUid` and `uidLabel` from the catalogue; `gamingUid` on the buy body.
- Produces: no new exports.

- [ ] **Step 1: Write the failing tests**

```ts
it('asks for the player ID with the game’s own label', …)                   // 'Free Fire Player UID'
it('pre-fills the last ID the customer used for that game', …)
it('will not let the customer pay until the ID is confirmed', …)            // confirm step gates the buy
it('shows the ID back with the no-refund warning before paying', …)
it('sends the ID on the buy request', …)
it('asks for no ID on a voucher pack', …)
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd web && npx vitest run src/features/customer/GiftCardsPage.test.tsx`
Expected: FAIL — no field exists.

- [ ] **Step 3: Add the field and the confirm step, and nothing else**

Thread `gamingUid` through `buyGiftCard`. On the existing `confirm` step, when the selected product has `requiresUid`, render one labelled input (label from `uidLabel`, default value from `lastGamingUid`) and a confirmation panel that shows the ID on its own in large text with one line: a top-up sent to the wrong ID cannot be refunded. Paying is the second tap. Reuse the components the page already uses; change no existing copy, class or layout.

- [ ] **Step 4: Run and verify, and confirm the baseline did not move**

Run: `cd web && npx vitest run src/features/customer/GiftCardsPage.test.tsx` → PASS.
Run: `npm test --workspace web` → the inherited 50 failures across 12 files, and no thirteenth file.

- [ ] **Step 5: Commit**

```bash
git add web/src/features/store/store-adapter.ts web/src/features/customer/GiftCardsPage.tsx web/src/features/customer/GiftCardsPage.test.tsx
git commit -m "feat(web): a top-up asks for the player ID twice"
```

---

### Task 7: One top-up end to end, on DRY_RUN

**Files:**
- Create: `api/scripts/rooter-topup-e2e.sh`
- Test: the script is the test.

**Interfaces:**
- Consumes: the whole path. Reuses `rooter-e2e.sh`'s register/verify/MFA helpers rather than reinventing them.

- [ ] **Step 1: Write the script**

Same shape as `rooter-e2e.sh`: sign up, enrol an authenticator, turn `giftcard.topupsEnabled` on, read the catalogue, buy the cheapest in-stock `free-fire-diamonds` pack with a **made-up** player ID passed as `$1`, wait for the signed callback, then assert the order reads `COMPLETED` with a player ID and **no code**, and that the reveal route answers 409. It must refuse to run against a non-local database, and must print the engine's mode so nobody runs it believing `DRY_RUN` is on when it is not.

- [ ] **Step 2: Run it**

Run: `api/scripts/rooter-demo-preflight.sh free-fire-diamonds` → all green.
Run: `api/scripts/rooter-topup-e2e.sh 1700000001`
Expected: COMPLETED, a player ID on the order, no code, reveal 409.

- [ ] **Step 3: Commit**

```bash
git add api/scripts/rooter-topup-e2e.sh
git commit -m "test(store): one game top-up end to end on dry run"
```

---

### Task 8: The record

**Files:**
- Modify: `docs/RUNBOOK.md` (§3), `CHANGELOG.md`, `docs/DEPENDENCIES.md` (§5.4.2)

- [ ] **Step 1: Write the runbook incident**

"A game top-up is held for review": what ambiguous means (`rooter_client.py` — payment clicked, confirmation unclear, auto-retry disabled), that the money stays LOCKED on purpose, how to check the Rooter order and the game account, and the rule that `FAILED` refunds while `COMPLETED` recognises the money — so an operator must establish whether the currency landed before choosing, and a wrong choice is undoable only by a compensating journal.

- [ ] **Step 2: Changelog and dependency**

A `0.5.0` section: the player ID column, the setting, settlement without a code, the resolve correction, the field and confirm step. Narrow `DEPENDENCIES.md` §5.4.2: the game is known (Free Fire) and a real ID has been supplied; it stays open until a real order reaches `COMPLETED`, which needs gate 5.4.4. BGMI remains unverified.

- [ ] **Step 3: Run everything**

Run: `npm run lint && npm run typecheck && npm test` in `api` → green.
Run: `npm run bundle --workspace web` → builds.

- [ ] **Step 4: Commit**

```bash
git add docs/RUNBOOK.md CHANGELOG.md docs/DEPENDENCIES.md
git commit -m "docs(store): record game top-ups"
```

---

## Done when

A customer with the `GIFT_CARD` capability buys a Free Fire pack from the gift card screen, types a player ID, confirms it, and the order reaches `COMPLETED` through the signed callback carrying the ID and no code; the reveal route answers 409 for it; an invalid ID refunds in full; an ambiguous top-up holds with USDT LOCKED and resolves from the panel with no code and an audit row carrying the ID; the two products are invisible with `giftcard.topupsEnabled` at `0`; `npm run lint && npm run typecheck && npm test` is green in `api`; and the web suite shows no failure beyond the 50 inherited from `cb8e900`/`db9d27d`.
