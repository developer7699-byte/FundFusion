# Display numbers replace UUIDs on screen

Date: 2026-12-18
Status: proposed — awaiting approval
Decided through: `questions/data.js` rounds `display-numbers-2026-12-18`,
`display-numbers-leak-2026-12-18`, `display-numbers-build-2026-12-18`

## Intent

Every panel shows raw UUIDs today. A customer reading an order id off their
screen reads 36 characters. Support cannot take that over a phone call, and
an admin scanning a list of withdrawals cannot tell two rows apart at a
glance.

Each of the fourteen entities a person actually sees gains a short, stable,
readable identifier: a three-letter type prefix followed by ten Crockford
base32 characters, no separator. `ORD7K2M9XQPTB`. It is what every screen
shows. The UUID stays the identity of the row and stays reachable behind a
copy action.

## Goals

- One readable identifier per user-facing entity, identical in a panel, an
  email, a receipt and a notification.
- Readable aloud. The alphabet excludes `I`, `L`, `O` and `U`, so `0`/`O` and
  `1`/`I` cannot be misheard or mistyped.
- Usable as a way in. Admin search and the single-record endpoints accept a
  display id as well as a UUID.
- Impossible for a future table to forget, because the database fills the
  column in before the application is involved.

## Non-goals

- **URLs do not change.** Routes and request bodies stay on UUIDs, and
  `ParseUUIDPipe` stays where it is.
- **The UUID does not leave the wire.** Responses keep carrying `id`. Going
  further is a separate decision, recorded below as deliberately deferred.
- **Demo-mock screens keep their own ids.** The screens held on client-side
  mock by the 2026-11-28 decision — disputes, settlements, support — already
  read short because somebody typed those ids by hand. New ids there would
  churn fixtures several tests read, for no visible gain.
- **No sequential counter.** Rejected in round 1: a counter tells a reader how
  many orders the platform has done and that the row before this one exists.
- **No new tables, routes or migrations for anything outside PRD §3.**

## Anti-goals

Things that would make this a failure even if every screen rendered correctly:

- The display id becoming an identity. It is never a foreign key, never a
  join column, never an `Idempotency-Key`, and never what a journal is
  written against. PRD §5 rule 1 is untouched: balances still derive from
  balanced double-entry journals keyed on UUIDs.
- The code resolver becoming a way around an ownership check. Resolving a
  code must happen *before* authorization and must not replace it.
- Two different short ids for the same record — one in a panel and one in the
  email about it. This is why the server owns the value and the browser only
  renders it.

## Constraints

- PRD §3 scope boundary. Fourteen tables, no more.
- PRD §5 money rules. The column is additive and carries no money semantics.
- Postgres ≥13 for built-in `gen_random_uuid()`. No `pgcrypto` needed.
- `drizzle-kit generate` will not produce the four-step column addition this
  needs. The generated SQL must be hand-edited (see *Migration shape*).

## Approaches considered

### What shape the identifier takes

| Option | Verdict |
|---|---|
| Derived from the row's own UUID, nothing stored | Rejected. Needed no migration, but the code is literally a slice of the key, and resolving it means prefix-matching the UUID. |
| Sequential counter per type (`ORD1042`) | Rejected. Leaks volume and ordering; makes enumeration trivial. |
| **Stored random code, unrelated to the UUID** | **Chosen.** Exact index lookup, no volume leak, stable if a row is ever re-keyed. |

The stored code costs a migration and backfill on every table in scope — the
same bill as the counter. It buys a cleaner lookup and a code that reveals
nothing about the key.

### Where the value is computed

Server, not browser. Rejected the browser because the notifications module
sends messages about orders and `ops-pages.tsx` builds receipts; a value the
browser invents cannot appear in an email. Rejected a shared convention held
in both codebases, which is a convention until someone edits one of them.

### How the column gets filled

| Option | Verdict |
|---|---|
| A — application fills it at every insert site | Rejected. Roughly forty insert sites, each of which must remember. A new table ships with an empty column and nobody finds out until a screen renders blank. |
| B — one central `display_id(code, entity_type, entity_id)` mapping table | Rejected. One migration, but a join on every read and a second write on every insert, forever, to save fourteen one-line column additions. |
| **C — Postgres `DEFAULT` calling a shared function** | **Chosen.** No insert path changes at all, and forgetting is not possible. The same function does the backfill, so migration and steady state share one definition. |

### Whether the UUID stops crossing the boundary

Considered the Stripe pattern, where the public id is the only identifier the
outside world sees. Deferred, not rejected. Stripe pays that bill because
their ids cross company boundaries in support tickets, partner integrations
and webhooks; these ids appear in our own panels. The protection that matters
is the ownership check, and the audit below found it present everywhere.

Worth recording for whoever revisits this: once the column exists and ships in
every response, going the rest of the way is only teaching the path params a
second key. There is no second backfill.

## The design

### Format

```
ORD7K2M9XQPTB
└┬┘└────┬────┘
 │      └─ 10 Crockford base32 characters = 50 bits
 └──────── 3-letter type prefix, fixed length
```

Alphabet: `0123456789ABCDEFGHJKMNPQRSTVWXYZ` — 32 characters, excluding `I`,
`L`, `O` and `U`.

Fixed-length prefixes make the code unambiguous to parse back: the first three
characters select the table, the remaining ten are the code.

At 50 bits, a table holding ten million rows expects about 0.00004 collisions
across its entire life. The unique index is the backstop, not the plan.

### The generator

One function, used by the column default and by the backfill:

```sql
CREATE OR REPLACE FUNCTION gen_display_id(prefix text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
AS $$
DECLARE
  alphabet CONSTANT text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  n bigint;
  out text := '';
  i int;
BEGIN
  -- 13 hex characters of a FRESH uuid is 52 bits; the low 50 are consumed.
  -- Deliberately a new uuid and not the row's own id: the code must reveal
  -- nothing about the key (round `display-numbers-leak-2026-12-18`, Q2).
  n := ('x' || lpad(substr(replace(gen_random_uuid()::text, '-', ''), 1, 13),
                    16, '0'))::bit(64)::bigint;
  FOR i IN 1..10 LOOP
    out := substr(alphabet, (n & 31)::int + 1, 1) || out;
    n := n >> 5;
  END LOOP;
  RETURN prefix || out;
END;
$$;
```

**The function must stay `VOLATILE`.** Marked `IMMUTABLE` it would be folded
to a single value and every row in a backfill would receive the same code.
The unique index would catch it, but the failure would be confusing.

### Scope: fourteen tables

| Table | Prefix | Where it surfaces |
|---|---|---|
| `user` | `USR` | `AdminUsersPage.tsx:386` |
| `p2p_order` | `ORD` | customer, merchant and admin order screens |
| `withdrawal` | `WDR` | `AdminWithdrawalsSection.tsx:185,269` |
| `deposit` | `DEP` | wallet activity |
| `dispute` | `DSP` | admin disputes |
| `notification` | `NTF` | `wallet-flows.tsx:282` |
| `audit_log` | `AUD` | admin audit |
| `ledger_transaction` | `TXN` | admin ledger |
| `recharge_order` | `RCH` | recharge history |
| `gift_card_order` | `GFT` | `AdminGiftCardsPage.tsx:1955` |
| `vault_card` | `VLT` | admin vault |
| `gift_card_sourcing` | `SRC` | merchant sourcing |
| `payment_method` | `PAY` | payout destinations |
| `wallet_account` | `ACC` | `AdminWithdrawalsSection.tsx:281` |

**Three approved prefixes are parked, not used.** `STL` (`settlement`), `TKT`
(`support_ticket`) and `TRF` (`transfer`) name tables with **zero references
anywhere in the application** — `grep -rn 'schema.settlement'` and the same
for the other two return nothing outside the schema file. The screens behind
them are the demo mock that round 1 Q2 put out of scope. Adding a column to a
table no code reads is speculative work; the prefixes are recorded here so
whoever wires those tables up uses the same letters.

The `transaction` table in `p2p.ts:102` is likewise unreferenced. It was never
in the prefix list and stays out. Flagged only because it looks like a
customer transaction-history table that was superseded by `ledger_transaction`
and never removed — worth a separate look, not part of this work.

**`ledger_entry` is the one excluded table whose id does reach a screen.**
`activity.service.ts:57` returns `r.entry.id` as `ActivityRow.id` — the
customer's wallet activity feed is keyed on the ledger *entry*, which is one
leg of a journal. A customer saying "that transaction" means the journal, not
the leg. So `ActivityRow` gains the journal's `TXN` code, read from the
`ledger_transaction` row the query already joins, and `ledger_entry` itself
stays without a column. `ActivityRow.id` stays as it is: it is a React key,
not something anyone reads.

Tables deliberately excluded because no id of theirs reaches a screen:
`role`, `user_role`, `session`, `otp_challenge`, both profile tables, both
capability tables, `asset`, `blockchain_network`, `wallet`, `wallet_address`,
`ledger_entry`, `chain_cursor`, `withdrawal_address`, `conversion_quote`,
`p2p_quote`, `escrow`, `merchant_assignment`, `payment_proof`,
`support_message`, `security_event`, `system_setting`,
`order_payment_instruction`, `store_brand`.

### Migration shape

Per table, in this order. `drizzle-kit generate` produces step 1 and step 4
but not the middle two, so the generated SQL needs hand-editing:

```sql
ALTER TABLE p2p_order ADD COLUMN display_id text;                      -- 1
UPDATE p2p_order SET display_id = gen_display_id('ORD')
  WHERE display_id IS NULL;                                            -- 2
ALTER TABLE p2p_order ALTER COLUMN display_id SET NOT NULL;            -- 3
ALTER TABLE p2p_order ALTER COLUMN display_id
  SET DEFAULT gen_display_id('ORD');                                       -- 4
CREATE UNIQUE INDEX p2p_order_display_id_key ON p2p_order (display_id);
```

**The four steps are not four steps by accident.** A `NOT NULL` column added
with a *volatile* default in one statement forces a full table rewrite and
holds an `ACCESS EXCLUSIVE` lock for its duration. Adding the column nullable,
backfilling, then attaching the default avoids the rewrite. Do not let this
collapse into a single `ADD COLUMN ... NOT NULL DEFAULT gen_display_id('ORD')`.

On a large table the backfill in step 2 should be batched by primary key
rather than run as one statement.

Drizzle schema side:

```ts
displayId: text('display_id').notNull().default(sql`gen_display_id('ORD')`),
```

### API surface

Every response shape that already carries `id` for an entity in scope gains
`displayId` beside it. The read services already map rows into response
shapes, so this is one added field per shape.

The schema property, the column and the wire field are all `displayId` /
`display_id`. One name end to end.

### Resolving a display id (round 1, Q5)

One shared resolver: take the three-character prefix, select the table, read
`id` where `display_id = $1`. An exact index hit.

**The resolver maps a code to a UUID and does nothing else.** The existing
handler then runs unchanged, including its ownership check. A code for a
record the caller does not own resolves fine and then gets the same 403 or
404 the UUID would have got. Resolve, then authorize — never the reverse.

Where it applies: admin search, and the single-record endpoints that already
accept a UUID. `ParseUUIDPipe` on `notifications/:id` stays; that route is
scoped to `user.sub` and takes no display id.

### On screen (round 1, Q4)

The display id is what the eye lands on. The UUID stays copyable on detail
screens and throughout admin. `AdminUsersPage.tsx:386` already does this with
a `select-all` span, which is the behaviour to generalise.

Six clipboard call sites already exist across the web app — `MfaEnrollPage`,
`AdminWalletsPage`, `AdminWithdrawalsSection`, `GiftCardsPage`,
`RequestMoneyPage`, `wallet-flows` — and none of them share a component.
`components/ui/` has no copy primitive. One belongs there now rather than a
seventh inline handler.

Known render sites to change: `AdminWithdrawalsSection.tsx:185,269,281`
(remove the `.slice(0, 8)` apologies), `AdminUsersPage.tsx:386`,
`AdminGiftCardsPage.tsx:1119,1955`, `ops-pages.tsx:196,365`,
`wallet-flows.tsx:282`. Adapter response types gain the field alongside.

Existing web tests assert on rendered ids in several places. They are part of
the change, not collateral: a test that still passes after a render site moves
to `displayId` was not asserting what it looked like it was asserting.

## Calls I made, for you to check

1. **Fourteen tables, not seventeen.** Three of your approved prefixes name
   dead tables. Following your own round 1 Q2 answer rather than adding
   columns nothing reads.
2. **One name end to end** — `displayId` on the wire, `display_id` in the
   database, rather than a `displayId` field over a `display_code` column.
3. **A copy primitive in `components/ui/`**, because this adds the seventh
   clipboard site and the first six are each inline.
4. **This document lives in `docs/decisions/`**, matching the repo's own
   layout, rather than the `docs/superpowers/specs/` path the skill suggests.

## Left to the builder

- Whether the fourteen column additions are one migration or fourteen. One is
  simpler to reason about and to roll back; the generated-SQL hand-editing is
  the same work either way.
- Test shape, within the standing rule: never mock PostgreSQL for anything
  touching the ledger or matching. The collision backstop and the resolver
  are both database behaviour and belong in integration tests.
- Where the resolver lives. `v1/` and `common/` are both plausible; it is
  read-only and shared by several controllers.

## Appendix: the ownership audit (round 2, Q3)

Read every `@Param('id')` endpoint across twelve controllers and the service
behind each. **No findings.**

| Route group | Protection |
|---|---|
| `p2p/orders/:id` + accept/utr/confirm | `order-feed.service.ts:261-265`, party check |
| `p2p/orders/:id/dispute` | `dispute.service.ts:88-90`, party check |
| `admin/disputes/:id`, `:id/resolve` | `StaffGuard` read, `RequiresAdmin` on the money route |
| `wallet/payment-methods/:id` ×2 | `ownedLive(tx, userId, id)` inside the transaction |
| `recharge/orders/:id` | scoped to `user.sub`; 404 not 403, because the row holds a phone number |
| `store/orders/:id/code` | `row.userId !== user.sub` → 404; existence withheld for a bearer instrument |
| `store/orders/:id/complaint` | `sourcing.service.ts:629-631`, owner check |
| `merchant/giftcard/:id` ×3 | assigned-merchant check, plus a self-dealing refusal on accept |
| `admin/store/*` ×4, `admin/withdrawals/:id` ×2 | `AdminGuard` + `RequiresAdmin` |
| `notifications/:id` | every query scoped to `user.sub`; no route takes a user id |
| `internal/*` | `WebhookSignatureGuard` at class level |

`internal/recharge/callback` is public and unauthenticated by necessity —
A1Topup sends no signature. Guessing a recharge order's UUID gains nothing:
the handler discards the query-string `status` and re-reads the outcome from
the vendor (`recharge-callback.controller.ts:73-78`). It is throttled at
300/min and the polling sweep owns settlement regardless.

The 404-versus-403 split is already deliberate in the two places where
existence is itself the secret. That is the concern the leak question was
reaching for, and it is already implemented where it matters.
