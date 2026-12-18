# Display IDs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every user-facing record carries a short readable id — `ORD7K2M9XQPTB` — that the server owns, every panel shows, and admin search accepts.

**Architecture:** A Postgres function generates the code; a `NOT NULL UNIQUE` column with that function as its `DEFAULT` carries it on fourteen tables, so no insert path can forget it. Read services pass it through as `displayId`. A shared resolver maps a code back to a UUID before the existing authorization check runs, never instead of it.

**Tech Stack:** PostgreSQL ≥13 (`gen_random_uuid()`, no pgcrypto), Drizzle ORM + drizzle-kit, NestJS, Jest against a real database, React + Vitest.

**Spec:** `docs/decisions/2026-12-18-display-numbers-replace-uuids-on-screen.md`

## Global Constraints

- Code format: 3-char fixed prefix + 10 Crockford base32 chars, no separator. Alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ`, excluding `I`, `L`, `O`, `U`. Regex `^[A-Z]{3}[0-9A-HJKMNP-TV-Z]{10}$`.
- The generator function is `gen_display_id(prefix text)` — **never** named `display_id`, which would be ambiguous with the column inside an `UPDATE`.
- The function must be `VOLATILE`. `IMMUTABLE` folds it to one value per statement and a backfill gives every row the same code.
- Column, Drizzle property and wire field are all `display_id` / `displayId`. One name end to end.
- The display id is never a foreign key, join column, `Idempotency-Key`, or anything a journal is written against (PRD §5 rule 1).
- Never mock PostgreSQL in these tests. The behaviour under test is the database's defaults, unique indexes and type handling (PRD §13.4).
- Commit messages: one line, conventional-commit shaped, **no `Co-Authored-By` trailer** (CLAUDE.md).
- Fourteen tables only. `settlement`, `support_ticket`, `transfer` and `transaction` are unreferenced by any application code and stay out.
- URLs and request bodies keep taking UUIDs. `ParseUUIDPipe` on `notifications/:id` stays.

## Review Focus

Input classes the spec implies but no task's happy path exercises. Each has its test placed in the owning task.

1. **A code with a valid shape but an unknown prefix** (`ZZZ7K2M9XQPTB`) reaching the resolver — must return null, not throw and not probe a table that does not exist. → Task 3.
2. **A code for a record the caller does not own** — must resolve, then get the same 403/404 the UUID would have got. Resolve-then-authorize is the whole security property. → Task 7.
3. **Lowercase and mistyped-alphabet input** (`ord7k2m9xqptb`, or a code containing `I`/`O`) pasted into admin search — the alphabet excludes those letters precisely so a human can mistype them. → Task 3.
4. **A duplicate code** from the unique index — the insert must roll back cleanly rather than corrupt, even though at 50 bits it is effectively unreachable. → Task 2.
5. **A row inserted by a path that never mentions `display_id`** — the entire premise of approach C. Any insert, from any service or script, must come out with a code. → Task 2.

---

### Task 1: The generator function

**Files:**
- Create: `api/drizzle/0029_display_id_function.sql`
- Create: `api/src/common/display-id.spec.ts`

**Interfaces:**
- Produces: SQL function `gen_display_id(prefix text) RETURNS text`, used by Task 2's column defaults and backfill.

- [ ] **Step 1: Write the failing test**

`api/src/common/display-id.spec.ts`, using `makeTestDb` from `../ledger/test-db`:

```ts
it('returns a prefixed ten-character Crockford code', async () => {
  const r = await t.pool.query(`SELECT gen_display_id('ORD') AS c`);
  expect(r.rows[0].c).toMatch(/^ORD[0-9A-HJKMNP-TV-Z]{10}$/);
});

it('never emits I, L, O or U', async () => {
  const r = await t.pool.query(
    `SELECT string_agg(gen_display_id(''), '') AS c FROM generate_series(1, 200)`,
  );
  expect(r.rows[0].c).not.toMatch(/[ILOU]/);
});

it('is volatile — a thousand calls in one statement give a thousand codes', async () => {
  const r = await t.pool.query(
    `SELECT count(DISTINCT gen_display_id('ORD')) AS n FROM generate_series(1, 1000)`,
  );
  expect(r.rows[0].n).toBe('1000');
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd api && npx jest src/common/display-id.spec.ts`
Expected: FAIL — `function gen_display_id(unknown) does not exist`

- [ ] **Step 3: Write the migration**

Create `api/drizzle/0029_display_id_function.sql` containing the `gen_display_id` function exactly as given in the spec's *The generator* section. Register it in `api/drizzle/meta/_journal.json` the way the existing entries are shaped. Apply with `npm run db:migrate` and `MIGRATE_TARGET=test npm run db:migrate`.

- [ ] **Step 4: Run it and watch it pass**

Run: `cd api && npx jest src/common/display-id.spec.ts`
Expected: PASS, 3 tests

- [ ] **Step 5: Commit**

```bash
git add api/drizzle/0029_display_id_function.sql api/drizzle/meta/_journal.json api/src/common/display-id.spec.ts
git commit -m "feat(ids): add gen_display_id generator function"
```

---

### Task 2: The column on fourteen tables

**Files:**
- Modify: `api/src/db/schema/identity.ts`, `money.ts`, `movement.ts`, `ops.ts`, `p2p.ts`, `payment.ts`, `recharge.ts`, `store.ts`
- Create: `api/drizzle/0030_display_id_columns.sql`
- Create: `api/src/db/schema/display-id.spec.ts`

**Interfaces:**
- Consumes: `gen_display_id(prefix)` from Task 1.
- Produces: `displayId` property on fourteen Drizzle table objects, for Tasks 4-6's selects.

The fourteen tables and prefixes are the table in the spec's *Scope* section. Nothing outside that list gets a column.

- [ ] **Step 1: Write the failing test**

`api/src/db/schema/display-id.spec.ts`:

```ts
const SCOPE: [string, string][] = [
  ['user', 'USR'], ['p2p_order', 'ORD'], ['withdrawal', 'WDR'],
  ['deposit', 'DEP'], ['dispute', 'DSP'], ['notification', 'NTF'],
  ['audit_log', 'AUD'], ['ledger_transaction', 'TXN'],
  ['recharge_order', 'RCH'], ['gift_card_order', 'GFT'],
  ['vault_card', 'VLT'], ['gift_card_sourcing', 'SRC'],
  ['payment_method', 'PAY'], ['wallet_account', 'ACC'],
];

it.each(SCOPE)('%s has a NOT NULL display_id defaulting to %s', async (table, prefix) => {
  // information_schema.columns: is_nullable = 'NO', column_default contains the prefix
});

it.each(SCOPE)('%s has a unique index on display_id', async (table) => {
  // pg_indexes: indexdef matches /UNIQUE.*\(display_id\)/
});

it('fills display_id on an insert that never mentions it', async () => {
  const r = await t.pool.query(
    `INSERT INTO "user" (email, display_name) VALUES ('ids@example.test', 'Ids')
     RETURNING display_id`,
  );
  expect(r.rows[0].display_id).toMatch(/^USR[0-9A-HJKMNP-TV-Z]{10}$/);
});

it('refuses a duplicate code and rolls back', async () => {
  // insert one user, read its code, attempt a second user with that literal code,
  // expect the pg error code '23505'
});

it('leaves the dead tables alone', async () => {
  // settlement, support_ticket, transfer, transaction have no display_id column
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd api && npx jest src/db/schema/display-id.spec.ts`
Expected: FAIL — no `display_id` column

- [ ] **Step 3: Add the Drizzle columns**

One line per table, per the spec's *Drizzle schema side*:

```ts
displayId: text('display_id').notNull().default(sql`gen_display_id('ORD')`),
```

- [ ] **Step 4: Write the migration**

`npm run db:generate`, then **hand-edit** the generated SQL into the four-step sequence from the spec's *Migration shape* for each of the fourteen tables, plus the unique index. Do not let it collapse into a single `ADD COLUMN ... NOT NULL DEFAULT` — that forces a full table rewrite under `ACCESS EXCLUSIVE`. Apply to both databases.

- [ ] **Step 5: Run it and watch it pass**

Run: `cd api && npx jest src/db/schema/display-id.spec.ts`
Expected: PASS

- [ ] **Step 6: Prove nothing else broke**

Run: `cd api && npm test && npm run typecheck`
Expected: PASS. A `NOT NULL` column with a default must not disturb any existing insert.

- [ ] **Step 7: Commit**

```bash
git add api/src/db/schema api/drizzle
git commit -m "feat(ids): add display_id column to the fourteen user-facing tables"
```

---

### Task 3: The resolver

**Files:**
- Create: `api/src/common/display-id.ts`, `api/src/common/display-id.service.ts`
- Create: `api/src/common/display-id.service.spec.ts`

**Interfaces:**
- Consumes: Task 2's columns.
- Produces:
  - `DISPLAY_ID_PREFIXES: Record<string, PgTable>` — prefix to Drizzle table.
  - `parseDisplayId(input: string): { prefix: string } | null` — pure; returns null for anything failing the global regex.
  - `DisplayIdService.resolve(input: string): Promise<string | null>` — the UUID, or null for an unknown prefix or no row.
  - `DisplayIdService.resolveOrSelf(input: string): Promise<string>` — the UUID for a display id, the input unchanged for anything else. This is what controllers call.

- [ ] **Step 1: Write the failing test**

```ts
it('resolves a code to its uuid', async () => { /* insert a user, resolve its code */ });

it('returns null for a valid shape with an unknown prefix', async () => {
  expect(await svc.resolve('ZZZ7K2M9XQPTB')).toBeNull();
});

it('returns null for a well-formed code with no row', async () => {
  expect(await svc.resolve('USR7K2M9XQPTB')).toBeNull();
});

it('accepts lowercase and upper-cases it', async () => { /* lowercase of a real code resolves */ });

it('returns null for a code containing an excluded letter', async () => {
  expect(await svc.resolve('USRIIIIIIIIII')).toBeNull();
});

it('passes a uuid straight through', async () => {
  const id = await seedUser(t.pool);
  expect(await svc.resolveOrSelf(id)).toBe(id);
});

it('takes no caller and filters by nothing', async () => {
  // The resolver is not an authorization boundary: a code for any row
  // resolves. Task 7 proves the handler still refuses. This pins that the
  // signature has no caller parameter to be tempted into trusting.
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd api && npx jest src/common/display-id.service.spec.ts`
Expected: FAIL — module not found

- [ ] **Step 3: Implement**

`display-id.ts` holds the prefix map and `parseDisplayId`. `display-id.service.ts` holds the injectable with `DRIZZLE`, doing one indexed `select({ id })` on the table the prefix names. Upper-case the input before matching. Export the service from a module the consuming controllers already import.

- [ ] **Step 4: Run it and watch it pass**

Run: `cd api && npx jest src/common/display-id.service.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add api/src/common
git commit -m "feat(ids): resolve a display id back to its uuid"
```

---

### Task 4: `displayId` on the admin read shapes

**Files:**
- Modify: `api/src/v1/admin-read.service.ts`
- Modify: `api/src/v1/admin-read.service.spec.ts`

**Interfaces:**
- Consumes: Task 2's `displayId` properties.
- Produces: `displayId` on the `users`, `orders`, `ledger` and `audit` response rows.

- [ ] **Step 1: Write the failing test**

One case per read method, asserting the row carries `displayId` matching the prefix for that entity: `USR`, `ORD`, `TXN`, `AUD`.

- [ ] **Step 2: Run it and watch it fail**

Run: `cd api && npx jest src/v1/admin-read.service.spec.ts`
Expected: FAIL — `displayId` undefined

- [ ] **Step 3: Add the field to each select and each mapped row**

`displayId: schema.<table>.displayId` beside the existing `id:`.

- [ ] **Step 4: Run it and watch it pass**

Run: `cd api && npx jest src/v1/admin-read.service.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(ids): return displayId from the admin read shapes"
```

---

### Task 5: `displayId` on the customer and merchant read shapes

**Files:**
- Modify: `api/src/p2p/order-feed.service.ts`, `api/src/disputes/dispute.service.ts`, `api/src/notifications/notification.controller.ts`, `api/src/payment/payment-method.service.ts`, `api/src/wallet/v1/activity.service.ts`, `api/src/wallet/v1/withdrawal.service.ts`
- Modify: the matching `.spec.ts` beside each

**Interfaces:**
- Produces: `displayId` on order, dispute, notification, payment-method, activity and withdrawal rows.

**`ActivityRow` is the exception and the spec calls it out.** `activity.service.ts:57` returns a `ledger_entry` id, and `ledger_entry` has no column. The row gains the **journal's** `TXN` code from the already-joined `ledger_transaction`. `ActivityRow.id` stays as it is — a React key, not something a person reads.

- [ ] **Step 1: Write the failing test**

One case per shape, asserting the prefix: `ORD`, `DSP`, `NTF`, `PAY`, `TXN` (activity), `WDR`.

- [ ] **Step 2: Run it and watch it fail**

Run: `cd api && npx jest src/p2p src/disputes src/notifications src/payment src/wallet`
Expected: FAIL

- [ ] **Step 3: Add the field, and widen `ActivityRow` with `displayId: string`**

- [ ] **Step 4: Run it and watch it pass**

Run: `cd api && npx jest src/p2p src/disputes src/notifications src/payment src/wallet`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(ids): return displayId from the customer and merchant read shapes"
```

---

### Task 6: `displayId` on the store and recharge read shapes

**Files:**
- Modify: `api/src/store/storefront.service.ts`, `api/src/store/vault.service.ts`, `api/src/store/sourcing.service.ts`, `api/src/recharge/` read path
- Modify: the matching `.spec.ts` beside each

**Interfaces:**
- Produces: `displayId` on gift-card order (`GFT`), vault card (`VLT`), sourcing (`SRC`) and recharge order (`RCH`) rows.

- [ ] **Step 1: Write the failing test** — one case per shape, asserting the prefix.
- [ ] **Step 2: Run it and watch it fail** — `cd api && npx jest src/store src/recharge`
- [ ] **Step 3: Add the field to each select and mapped row**
- [ ] **Step 4: Run it and watch it pass** — same command, PASS
- [ ] **Step 5: Commit**

```bash
git commit -am "feat(ids): return displayId from the store and recharge read shapes"
```

---

### Task 7: Endpoints accept a display id

**Files:**
- Modify: `api/src/v1/v1.controller.ts` (admin search), `api/src/p2p/p2p.controller.ts`, `api/src/recharge/recharge.controller.ts`, `api/src/store/store.controller.ts`, `api/src/wallet/v1/admin-withdrawal.controller.ts`
- Create: `api/test/display-id.e2e-spec.ts`

**Interfaces:**
- Consumes: `DisplayIdService.resolveOrSelf` from Task 3.

Each `@Param('id')` handler passes the parameter through `resolveOrSelf` **before** calling its service. The service's ownership check then runs unchanged on the resolved UUID. `notifications/:id` is not touched — it keeps `ParseUUIDPipe`.

- [ ] **Step 1: Write the failing test**

`api/test/display-id.e2e-spec.ts`, over HTTP with real tokens:

```ts
it('fetches an order by its display id', async () => { /* 200, same body as by uuid */ });

it('still fetches an order by its uuid', async () => { /* unchanged */ });

it("refuses another user's order addressed by display id", async () => {
  // 403 from the party check — the resolver resolved it and the handler refused.
  // This is the test that proves resolve-then-authorize.
});

it('404s an unknown display id', async () => { /* 'ORD7K2M9XQPTB' */ });
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd api && npm run test:e2e -- display-id`
Expected: FAIL

- [ ] **Step 3: Wire `resolveOrSelf` into each handler**

- [ ] **Step 4: Run it and watch it pass**

Run: `cd api && npm run test:e2e -- display-id`
Expected: PASS

- [ ] **Step 5: Prove the whole API still passes**

Run: `cd api && npm test && npm run test:e2e && npm run typecheck`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add api/test/display-id.e2e-spec.ts
git commit -am "feat(ids): accept a display id wherever a uuid is accepted"
```

---

### Task 8: The copy primitive

**Files:**
- Create: `web/src/components/ui/CopyableId.tsx`, `web/src/components/ui/CopyableId.test.tsx`

**Interfaces:**
- Produces: `<CopyableId displayId={string} uuid={string} />` — renders `displayId` as the visible text; copies `uuid` to the clipboard on activation; announces the copy through the existing toast.

Six inline `navigator.clipboard` call sites already exist (`MfaEnrollPage`, `AdminWalletsPage`, `AdminWithdrawalsSection`, `GiftCardsPage`, `RequestMoneyPage`, `wallet-flows`) and none share a component. This is the seventh and it belongs in `components/ui/`. Match the styling conventions of the neighbouring primitives; do not restyle the existing six.

- [ ] **Step 1: Write the failing test**

```tsx
it('shows the display id, not the uuid', () => {});
it('copies the uuid when activated', () => {});
it('is reachable and operable from the keyboard', () => {});
```

- [ ] **Step 2: Run it and watch it fail** — `cd web && npx vitest run CopyableId`
- [ ] **Step 3: Implement the component**
- [ ] **Step 4: Run it and watch it pass** — same command, PASS
- [ ] **Step 5: Commit**

```bash
git add web/src/components/ui/CopyableId.tsx web/src/components/ui/CopyableId.test.tsx
git commit -m "feat(web): add CopyableId primitive"
```

---

### Task 9: The screens

**Files:**
- Modify: `web/src/features/admin/admin-adapter.ts`, `web/src/features/customer/wallet-adapter.ts`, `web/src/features/customer/orders-adapter.ts`, `web/src/features/customer/payment-methods-adapter.ts`, `web/src/features/recharge/recharge-adapter.ts`
- Modify: `web/src/features/admin/AdminWithdrawalsSection.tsx:185,269,281`, `AdminUsersPage.tsx:386`, `AdminGiftCardsPage.tsx:1119,1955`, `web/src/features/customer/ops-pages.tsx:196,365`, `wallet-flows.tsx:282`
- Modify: the existing `.test.tsx` files that assert on rendered ids

**Interfaces:**
- Consumes: `displayId` from Tasks 4-6; `CopyableId` from Task 8.

Adapter types gain `displayId: string`. Render sites show it. The three `.slice(0, 8)` truncations in `AdminWithdrawalsSection` go away — they were the apology this work removes. `AdminUsersPage.tsx:386`'s `select-all` UUID span becomes `CopyableId`.

Existing tests asserting on rendered ids are part of this change: one that still passes after a render site moves to `displayId` was not asserting what it appeared to assert.

- [ ] **Step 1: Write the failing test**

For each page with an existing test, assert the rendered text matches that entity's prefix regex and that no 36-character UUID appears in the document body.

- [ ] **Step 2: Run it and watch it fail** — `cd web && npm test`
- [ ] **Step 3: Widen the adapter types, then update each render site**
- [ ] **Step 4: Run it and watch it pass** — `cd web && npm test && npm run typecheck && npm run lint`
- [ ] **Step 5: Commit**

```bash
git commit -am "feat(web): show display ids instead of uuids"
```

---

### Task 10: The order reference in notifications

**Files:**
- Modify: `api/src/p2p/settlement.service.ts:187`, `api/src/disputes/resolution.service.ts:230`
- Modify: `api/src/p2p/settlement.service.spec.ts`, `api/src/disputes/resolution.service.spec.ts`

**Interfaces:**
- Consumes: `p2pOrder.displayId` from Task 2.

Round 1 Q3 chose server-side computation so that "notifications and receipts use the same string". No notification body carries an id today, so this is the task that makes that true rather than aspirational. Two call sites, both already holding the order row inside their transaction:

- The settlement receipt (`settlement.service.ts:187`) gains the order's `ORD` code.
- The dispute resolution notice (`resolution.service.ts:230`) gains it too — a customer disputing an order and then emailing support needs the reference in front of them.

Both posts stay **inside** their transaction. That is deliberate and documented at both sites: a receipt that outlives a rolled-back journal describes money that never moved.

- [ ] **Step 1: Write the failing test**

```ts
it('puts the order reference in the settlement receipt', async () => {
  // assert the posted body contains the order's displayId
});

it('puts the order reference in the dispute resolution notice', async () => {
  // same, for the resolution path
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd api && npx jest src/p2p/settlement.service.spec.ts src/disputes/resolution.service.spec.ts`
Expected: FAIL

- [ ] **Step 3: Add the reference to both bodies**

Select `displayId` alongside the order row already being read, and include it in the message text.

- [ ] **Step 4: Run it and watch it pass**

Run: `cd api && npx jest src/p2p/settlement.service.spec.ts src/disputes/resolution.service.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git commit -am "feat(ids): carry the order reference into settlement and dispute notices"
```

---

### Task 11: Whole-branch verification

- [ ] **Step 1: API** — `cd api && npm test && npm run test:e2e && npm run typecheck && npm run lint`
- [ ] **Step 2: Web** — `cd web && npm test && npm run typecheck && npm run lint`
- [ ] **Step 3: Confirm no truncation apology survives**

Run: `grep -rn "id\.slice(0, 8)" web/src/`
Expected: no matches.

- [ ] **Step 4: Confirm the dead tables stayed dead**

Run: `grep -n "display_id" api/src/db/schema/p2p.ts`
Expected: one match, on `p2p_order`. Not `settlement`, not `transaction`.
