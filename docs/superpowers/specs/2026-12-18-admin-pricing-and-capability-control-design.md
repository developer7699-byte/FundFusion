# Admin-set USDT pricing, user directory by role, per-user capability control

Date: 2026-12-18
Status: approved (approach C, questions round
`admin-pricing-and-capabilities-r1-2026-12-18`)

## Intent

Three things an operator cannot do today:

1. **Price USDT.** Set the buy price and the sell price directly, and have P2P
   buy and sell orders quote at those prices.
2. **See the whole platform.** The admin user directory lists every account
   already, but not what role any of them holds, so a merchant is
   indistinguishable from a customer.
3. **Govern capabilities.** See which capabilities a given user holds and
   where each one came from, and change them — including lifting a hold.

The why: pricing is a commercial lever the business wants in its own hands
rather than the feed's, and capability holds are a risk lever that is
currently write-only.

## Goals

- Typed buy/sell prices price real P2P orders, survive a restart, and apply
  identically across every API instance.
- Clearing manual pricing hands pricing back to the feed ± `rate.markupBps`.
- An admin can read, grant, deny, time-box and revoke any capability for any
  user, with a reason on every change.
- The user directory shows and filters by role.

## Non-goals

- Per-user or per-tier pricing. One pair of prices platform-wide.
- A pricing schedule, or prices that change on a timer.
- Changing which roles exist, or editing a user's roles. This feature reads
  roles; it does not assign them.
- Re-pricing historical orders. PRD §7's snapshot is law and nothing here
  touches it.
- Any new table, column or migration. There are none in this feature.

## Anti-goals

- A price that can be typed far from the market without failing closed.
- A crossed spread (sell above buy) reaching storage.
- A capability hold that cannot be lifted — the hole this closes.

## Constraints

- PRD §7: the deviation bound applies to an admin's typed input, and on breach
  pricing **fails closed**. Every quote stores an immutable snapshot.
- PRD §9.3: `effective = (role grants ∪ user grants) − user denies`, deny
  always wins, and every override carries a reason.
- PRD §9.4: every privileged change is attributed and reasoned.
- Money rules: INR is `NUMERIC(20,2)`, crosses the boundary as a string, and is
  computed with `Decimal`. No `number` holds money.
- `user_capability` is unique on `(user, capability, effect)` by design, so an
  ALLOW does not overwrite a DENY.

## Approaches considered

**A — Two plain settings keys, edited on the existing settings page.**
Cheapest and inherits persistence, audit, bounds and a UI. Rejected on two
counts: the save-time feed check needs the live mid, and
`PlatformSettingsService` cannot reach the feed without a settings↔rates
module cycle; and writing two keys separately admits a transient crossed
spread, which makes the Q3 check refuse legitimate band moves.

**B — Dedicated endpoint plus a new `manual_rate` table.** Clean ownership and
atomic, but duplicates audit plumbing the settings registry already has and
adds a migration for state `system_setting` already holds.

**C — Dedicated endpoint, settings storage. Chosen.** Prices live as ordinary
`system_setting` rows but are written only through the rate engine, which owns
the "a typed price must sit near the market" invariant alongside the
`assertWithinBound` and `lastGood` it already has. No migration; one atomic
write of both prices; no transient crossed state.

C also fixes a live defect: the current override is a field on a singleton, so
today two API instances disagree about the price and a restart silently
reverts to the feed.

## Design

### Pricing

Three registry keys, stored in `system_setting` like every other number:

| Key | Kind | Default | Bounds |
|---|---|---|---|
| `rate.manualPricingEnabled` | INTEGER | `0` | 0–1 |
| `rate.buyPriceInr` | MONEY_INR | `'0'` | 0–100000 |
| `rate.sellPriceInr` | MONEY_INR | `'0'` | 0–100000 |

`MONEY_INR` is a new `SettingKind`. It exists because `money()` currently
forces every value through `usdt()` at 18 dp, and an INR price is
`NUMERIC(20,2)`. Validation and read go through `inr()` / `inrString()`.

**Writing.** `PUT /v1/admin/rates/manual` takes `{ buyPriceInr, sellPriceInr,
reason }` and, in `RateService`:

1. parses both with `inr()`;
2. refuses `sellPriceInr > buyPriceInr` (Q3);
3. checks each against the feed mid — or `lastGood` if the feed is down — and
   refuses anything beyond `rate.maxDeviationBps` (Q4, PRD §7), reporting how
   far off it was;
4. writes all three keys through one `PlatformSettingsService.setMany()` call:
   one transaction, one audit entry, one reason.

`DELETE /v1/admin/rates/manual` sets `rate.manualPricingEnabled` to `0` with a
reason. The prices keep their last values, so switching back on does not mean
retyping them.

`setMany()` is a new method on `PlatformSettingsService`. It validates every
key, runs the neighbour rules against the *combined* resulting state, then
writes in one transaction. The existing `set()` becomes a single-key call into
it, so there is one write path, not two. The crossed-spread rule joins
`assertWithdrawalCapsAgree` as a neighbour rule, which also means the generic
`PUT /admin/settings/:key` route cannot produce a crossed spread either.

**Reading.** `RateService.quote(side)` checks `rate.manualPricingEnabled`
first. When on:

- `customerRate` is `rate.buyPriceInr` for BUY, `rate.sellPriceInr` for SELL;
- `referenceRate` stays the feed mid, so the snapshot still records what the
  market was;
- `provider` is reported as `admin-manual`;
- `markupBps` is **derived**, not read from the setting:
  `(mid − sellPrice) / mid × 10000` on the sell side.

That derivation is the part worth being explicit about. `quote.service.ts`
computes the platform's sell-side cut as `usdtAmount × markupBps / 10000`,
which is only correct because the customer rate was `mid × (1 −
markupBps/10000)`. Under typed prices the spread is whatever was typed, so
reading `rate.markupBps` would book the wrong REVENUE for as long as manual
pricing stayed on. Deriving the realised markup instead keeps
`quote.service.ts` completely untouched and makes the `markupBps` on each
quote snapshot true in both modes. The deviation bound already keeps the
derived number inside ±`maxDeviationBps`.

*My call, not from the conversation:* if a typed sell price sits **above** the
feed mid the derived markup is negative. It is clamped to zero — the platform
books no revenue on that order rather than a negative credit to REVENUE, which
would be a debit and a different journal entirely.

`indicative()` — the read-only mid behind every "≈ ₹" display (wallet, store,
recharge) — returns the midpoint of the two typed prices when manual pricing is
on. This mirrors exactly what it does today, where the override *is* the mid,
and keeps the estimate consistent with the price a customer will actually get.

`GET /v1/admin/rates` returns the live pricing state for the admin screen:
both typed prices, whether manual pricing is on, the current feed mid, the
effective buy and sell rate, and the deviation of each typed price from the
mid.

The in-memory `manualOverride` field is deleted. Nothing else replaces it.

### Roles on the user directory

`AdminReadService.users()` gains a `roles: RoleName[]` on each row via a left
join to `user_role`/`role` with `array_agg`, in the same single query — not a
second round trip, and not an N+1 per user. The admin users page gains a role
filter beside the existing status filter, and a role badge on each row.

No new endpoint: `GET /v1/admin/users` already returns every user regardless
of role, which was the premise worth checking and turned out to be true.

### Capabilities

`CapabilityService` gains two methods, next to the grant/deny algebra it
already owns:

- `describe(userId)` → one row per capability key in `CAPABILITY_KEYS`:
  `{ capability, effective, fromRole, override: { effect, reason, actorId,
  expiresAt } | null }`. `effective` is computed by the same `effective()`
  path that gates real money operations, so the screen cannot drift from the
  engine.
- `revoke(userId, capability, effect, meta)` → deletes that one override row.
  A reason is mandatory, same as grant and deny.

Exposed as `GET /v1/admin/users/:userId/capabilities` and
`POST /v1/admin/capabilities/revoke`, both SUPER_ADMIN like the existing
capability writes. `DenyCapabilityDto` gains an optional `expiresAt`, which the
service layer already supports and the column already holds.

**Defect fixed in passing:** `v1.service.ts` passes `actorId: null` into both
`grantCapability` and `denyCapability`, so no override row records who placed
it — only the separate audit entry does. Both now pass the real admin id.

### UI

- `AdminUsersPage.tsx`: role badges, a role filter, and the user inspector
  rewritten around the real capability table — every key, whether it is in
  force, where it came from, the reason, who set it and when it expires — with
  grant / deny / revoke per row and an optional expiry on a hold.
- Admin pricing: a pricing card on the admin settings page reading
  `GET /v1/admin/rates`, with both price inputs, the live feed mid and each
  price's deviation from it, a mandatory reason, and a switch back to feed
  pricing.

## Left to the builder

- Exact copy and layout of the pricing card and the capability table.
- Whether the capability table renders as rows or grouped by scope.
- Test placement, following the existing per-service `*.spec.ts` convention.
  Ledger and matching tests keep using real PostgreSQL.
