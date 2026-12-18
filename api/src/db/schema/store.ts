import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  giftCardOrderStatus,
  giftCardSourcingStatus,
  vaultCardStatus,
} from './enums';
import { user } from './identity';
import { inr, usdt } from './money-columns';
import { walletAccount } from './money';

/**
 * One gift card a customer bought (docs/decisions/2026-12-05-phase-2-store-
 * and-recharge.md).
 *
 * The row is not the money. The money is the journal the purchase posted —
 * `AVAILABLE → LOCKED` at request, split or returned at settlement — and
 * this table only records what that journal was *for*. Nothing here is a
 * balance, and nothing here is ever written without a matching journal in
 * the same transaction.
 *
 * Every figure the purchase decided on is frozen here rather than re-read
 * later. The rate moves, the catalogue is re-synced and the provider's
 * prices change; a settlement that re-derived any of them would refund or
 * split at a number the customer never agreed to.
 */
export const giftCardOrder = pgTable(
  'gift_card_order',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    displayId: text('display_id')
      .notNull()
      .unique().default(sql`gen_display_id('GFT')`),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => walletAccount.id),

    /**
     * Where the card came from. `PROVIDER` is slice 1's only value; slice 3's
     * own stock vault will add another, and the settlement path differs
     * between them — our own stock owes nobody an EXTERNAL leg.
     */
    source: text('source').notNull().default('PROVIDER'),

    /**
     * Null until the provider has accepted the order. Unique because the
     * poller reads orders by it, and two of our rows pointing at one
     * provider order would settle the same card twice.
     */
    providerOrderId: text('provider_order_id').unique(),

    /**
     * Null for an order the vault served (store slice 3): a brand the
     * provider does not carry has no catalogue product id, and writing the
     * vault brand's own id into this column would put two id spaces in one.
     */
    productId: integer('product_id'),
    productName: text('product_name').notNull(),
    /**
     * The provider's own product keyword, frozen at purchase. The create
     * call addresses a product by this string, and the catalogue it was read
     * from is re-synced every half hour — so re-deriving it at submission
     * would place the order against whatever the catalogue says by then.
     */
    productKeyword: text('product_keyword').notNull(),
    /**
     * Null for an order the vault served: a denomination only the vault
     * holds was never packaged by the provider, so there is no provider pack
     * to point at.
     */
    packId: integer('pack_id'),
    /** Our own label, built from the face value. Never the provider's string. */
    packLabel: text('pack_label').notNull(),

    faceValueInr: inr('face_value_inr').notNull(),
    /** What the customer agreed to pay, in rupees, including our markup. */
    priceInr: inr('price_inr').notNull(),

    /**
     * What the card cost us.
     *
     * This is the one cost figure that lives on our side of the boundary,
     * and it is here because the COMPLETED journal cannot be written without
     * it: `LOCKED` splits into `EXTERNAL` (what the provider is owed) plus
     * `REVENUE` (our margin), and no other row knows the split. The
     * 2026-12-05 rule strips cost from the *browser*, not from the engine —
     * so this column exists, and never appears on a read path. See
     * `publicGiftCardOrder` in `api/src/store/purchase.service.ts`.
     */
    providerCostInr: inr('provider_cost_inr').notNull(),

    /** The USDT/INR rate the debit was computed at, frozen. */
    rateInr: inr('rate_inr').notNull(),
    usdtAmount: usdt('usdt_amount').notNull(),

    /**
     * The player ID a game top-up was delivered to — the account the
     * provider credited, frozen at purchase because the catalogue is
     * re-synced every half hour and the engine is told this string and
     * nothing else.
     *
     * **Null means a voucher**, and that null is load-bearing: it is how
     * settlement knows this order expected a code, how the reveal route
     * knows there is one to hand over, and how the held queue knows whether
     * an admin resolving it must type one. Nothing re-derives that from the
     * catalogue.
     *
     * Stored in plain text by decision (round `store-slice2-topups-r1` Q2):
     * it identifies a game account rather than unlocking money, support is
     * asked "where did my diamonds go", and an admin resolving a held
     * top-up needs to know which account to check.
     */
    gamingUid: text('gaming_uid'),

    /**
     * How the provider says it delivered this order — `VOUCHER`,
     * `DIRECT_TOPUP`, `DRY_RUN` or `UNKNOWN` — frozen at settlement from the
     * engine's own answer. Null until settled, and null for every order that
     * settled before this column existed.
     *
     * It is here because the comment above on `gamingUid` was **wrong**: a
     * player ID does not imply a top-up. Rooter sells `free-fire-diamonds` as
     * a Google Play redeem code (`100 Diamonds ~ 80 GPRC`) while still asking
     * for a UID, so the engine returns `VOUCHER` *with a code* on an order
     * that has one. Reading the UID as the delivery sealed those codes behind
     * a reveal route that refused them permanently.
     *
     * Deliberately plain `text`, not a pg enum: the engine adds delivery
     * types on its own release cadence, and a value it gains tomorrow should
     * land here for support to read rather than fail the settlement of an
     * order the provider has already been paid for.
     */
    deliveryType: text('delivery_type'),

    status: giftCardOrderStatus('status').notNull().default('PENDING'),
    /** The provider's own failure code, kept verbatim for support. */
    errorCode: text('error_code'),

    /**
     * The card code and PIN, sealed by `SecretBox` at settlement (Task 8).
     * Null until then, and plaintext never touches a column: a gift card
     * code is a bearer instrument, and whoever reads it can spend it.
     */
    secretCiphertext: text('secret_ciphertext'),
    secretNonce: text('secret_nonce'),
    secretTag: text('secret_tag'),
    secretKeyId: text('secret_key_id'),

    /**
     * The caller's `Idempotency-Key`. Unique, and that uniqueness is what
     * makes two concurrent submissions of the same key one order rather than
     * two — the replay read alone cannot, because neither attempt has
     * committed when the other reads.
     */
    idempotency: text('idempotency').notNull(),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('gift_card_order_idempotency_key').on(t.idempotency),
    /** The customer's own list, newest first. */
    index('gift_card_order_user_id_created_at_idx').on(t.userId, t.createdAt),
    /** The poller's claim: everything not yet terminal, oldest first. */
    index('gift_card_order_status_created_at_idx').on(t.status, t.createdAt),
  ],
);

/**
 * Store slice 3 (the vault). The brand a vault card belongs to, decoupled
 * from the provider's catalogue: `productId` links a brand the provider also
 * carries, but a brand the vault stocks on its own — one the provider does
 * not sell, or sells under a different name — has none. The registry, not
 * the provider catalogue, is what the vault's own screens and the claim read
 * by.
 */
export const storeBrand = pgTable(
  'store_brand',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** The stable handle a URL or an admin screen addresses this brand by. */
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    category: text('category').notNull(),
    /** The chip colour the storefront renders this brand with. */
    colour: text('colour').notNull(),
    /**
     * The catalogue product this brand also exists as, where the provider
     * carries it — null for a vault-only brand. See the matching note on
     * `giftCardOrder.productId`.
     */
    productId: integer('product_id'),
    /**
     * Below this many `AVAILABLE` cards of a denomination, the vault is
     * considered low and an operator should reload it. Five is a starting
     * default, not a tuned figure.
     */
    lowStockThreshold: integer('low_stock_threshold').notNull().default(5),
    /**
     * When the low-stock notice last fired, so a sweep does not re-notify on
     * every pass while stock stays low. Cleared back to null once stock rises
     * back above `lowStockThreshold`, so the next dip notifies again instead
     * of staying silent because of a notice that fired weeks ago.
     */
    lowStockNotifiedAt: timestamp('low_stock_notified_at', {
      withTimezone: true,
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex('store_brand_slug_key').on(t.slug)],
);

/**
 * Store slice 3 (the vault). Our own voucher stock, tried before the
 * provider on every purchase — one row per physical code.
 *
 * The code itself never sits in a column in the clear. `secretCiphertext`,
 * `secretNonce`, `secretTag` and `secretKeyId` are `SecretBox`'s AES-256-GCM
 * sealing of it (the same scheme `giftCardOrder` uses at settlement), and
 * all four are `notNull`: a row with no sealed code is not stock, so the
 * table cannot hold one. `fingerprint` is `CodeFingerprint`'s keyed HMAC of
 * the same code — stable across re-sealing, which is what lets
 * `vault_card_fingerprint_key` catch a duplicate the ciphertext alone never
 * could (GCM's fresh nonce makes two sealings of one code look unrelated).
 *
 * The FK runs only from here to `gift_card_order`, never the other way. The
 * order carries no card column, so there is no circular reference for a
 * migration to trip over — the card actually serving an order is found by
 * querying `soldOrderId = :id AND status = 'SOLD'`, which is also why status
 * is part of that predicate: a card pulled back out for a complaint and
 * replaced keeps its `soldOrderId` and moves to `VOIDED` rather than losing
 * the link.
 */
export const vaultCard = pgTable(
  'vault_card',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    displayId: text('display_id')
      .notNull()
      .unique().default(sql`gen_display_id('VLT')`),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => storeBrand.id),

    faceValueInr: inr('face_value_inr').notNull(),
    priceInr: inr('price_inr').notNull(),
    /**
     * What we paid the distributor for this card. Metadata on the row, the
     * same way `giftCardOrder.providerCostInr` is: it is never posted to the
     * ledger — a vault card was paid for outside this platform, long before
     * it sells — and it never appears on a read path a customer or the
     * storefront can reach. Rule 18.
     */
    costInr: inr('cost_inr').notNull(),

    secretCiphertext: text('secret_ciphertext').notNull(),
    secretNonce: text('secret_nonce').notNull(),
    secretTag: text('secret_tag').notNull(),
    secretKeyId: text('secret_key_id').notNull(),
    /** `CodeFingerprint.of()`'s keyed HMAC-SHA256, hex-encoded. */
    fingerprint: text('fingerprint').notNull(),

    /**
     * The admin list's own partial reveal (Task 6) — the first few real
     * characters of the code, then dashes; see `maskCode` in
     * `vault.service.ts` for the exact rule. Written once, by `loadBatch`,
     * at the moment the plaintext is already in hand and about to be
     * sealed. Stored rather than derived at read time so that `list()`
     * never needs to call `SecretBox.open`: that stays the privileged
     * `reveal()` path's alone (rule 15), and a list page no longer costs a
     * decrypt per row.
     */
    codeMasked: text('code_masked').notNull(),
    /** Same reasoning as `codeMasked`: written once by `loadBatch`, read by `list()`, never derived by decrypting. */
    hasPin: boolean('has_pin').notNull(),

    /** Null for a card that never expires. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    status: vaultCardStatus('status').notNull().default('AVAILABLE'),
    /** When this card's sealed code was last opened and shown to anyone. */
    exposedAt: timestamp('exposed_at', { withTimezone: true }),

    /**
     * The order this card settled, once claimed and sold. Null until then,
     * and never cleared afterwards — see the table comment on why this is
     * the only FK between the two tables.
     */
    soldOrderId: uuid('sold_order_id').references(() => giftCardOrder.id),

    /**
     * Rule 19: a sold card is never removable and an unsold one is voided,
     * not deleted — both keep the row in place. `voidedAt` and `voidReason`
     * are that soft delete: set together, by an admin pulling a card for a
     * decryption fault, a loader mistake or a support complaint, and never
     * cleared back out.
     */
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidReason: text('void_reason'),

    /**
     * One id per bulk paste, shared by every card it produced — not a
     * foreign key, just a correlation id the load report and support hand
     * back later ("which paste put this card in the vault").
     */
    batchId: uuid('batch_id').notNull(),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /** The duplicate guard: two cards cannot load the same code. */
    uniqueIndex('vault_card_fingerprint_key').on(t.fingerprint),
    /**
     * Rule 20: the claim sells earliest-expiry-first within a brand and
     * denomination, among `AVAILABLE` cards, and a card with no expiry sorts
     * last — this index exists to serve exactly that ordering, not a generic
     * lookup.
     */
    index('vault_card_claim_idx').on(
      t.brandId,
      t.faceValueInr,
      t.status,
      t.expiresAt,
    ),
    /** The card serving an order: `soldOrderId = :id AND status = 'SOLD'`. */
    index('vault_card_sold_order_idx').on(t.soldOrderId),
  ],
);

/**
 * Tier 3 (docs/superpowers/specs/2026-12-15-giftcard-tier3-merchant-sourcing-
 * design.md). One row per order we asked merchant desks to source for us,
 * because neither our own vault nor the provider had the card.
 *
 * **Written at broadcast, not at accept**, which is the opposite of
 * `merchantAssignment` in P2P and is deliberate. All three of tier 3's clocks
 * live on this row, so the sweep that walks them is one query over one table
 * rather than a join against orders in a particular state. It also means the
 * race has something to lock: a desk wins by moving `merchantUserId` off
 * null under `FOR UPDATE`, so the uniqueness rests on a column that already
 * exists rather than on inserting into a second table and hoping two inserts
 * collide.
 *
 * The row is not the money, the same as every other table in this file. The
 * customer's funds are in `LOCKED` from the purchase journal and the desk's
 * bond is in `BONDED` from the accept journal; `payoutUsdt` and `bondUsdt`
 * are frozen records of what those journals moved, never a balance anything
 * reads back.
 */
export const giftCardSourcing = pgTable(
  'gift_card_sourcing',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    displayId: text('display_id')
      .notNull()
      .unique().default(sql`gen_display_id('SRC')`),
    /** Unique: an order is sourced once. A second attempt is a second order. */
    orderId: uuid('order_id')
      .notNull()
      .references(() => giftCardOrder.id),

    /**
     * Null until a desk wins it, and **the race's own lock**: the winning
     * `UPDATE` carries `WHERE merchant_user_id IS NULL`, so exactly one desk
     * can ever move it off null no matter how many arrive at once.
     */
    merchantUserId: uuid('merchant_user_id').references(() => user.id),
    merchantAccountId: uuid('merchant_account_id').references(
      () => walletAccount.id,
    ),

    /**
     * What the desk is paid on delivery, and what it bonds to accept.
     *
     * The two are the same figure by design (round
     * `giftcard-tier3-merchants-r1` Q4): the bond exists to cap how many
     * orders one desk can sit on, so it is sized at what that desk stands to
     * gain. Both are frozen at accept — a commission changed mid-flight must
     * never move a payout a desk already agreed to.
     */
    payoutUsdt: usdt('payout_usdt'),
    bondUsdt: usdt('bond_usdt'),

    status: giftCardSourcingStatus('status').notNull().default('BROADCAST'),

    /** Every desk has until here to take it. Set at broadcast. */
    acceptDeadlineAt: timestamp('accept_deadline_at', {
      withTimezone: true,
    }).notNull(),
    /** The winner has until here to deliver a code. Set at accept. */
    deliverDeadlineAt: timestamp('deliver_deadline_at', { withTimezone: true }),
    /**
     * Until here, the delivered code is still the desk's problem: a customer
     * complaint inside this window freezes the bond for an admin, and
     * silence past it releases it. Set at delivery — which is also why the
     * delivery journal does not return the bond the way P2P's settlement
     * does (round `-r2` Q1).
     */
    complaintWindowEndsAt: timestamp('complaint_window_ends_at', {
      withTimezone: true,
    }),

    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    bondReleasedAt: timestamp('bond_released_at', { withTimezone: true }),
    /** Which clock ran out, or that the desk gave it up. Support reads this. */
    cancelReason: text('cancel_reason'),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('gift_card_sourcing_order_key').on(t.orderId),
    /**
     * The feed and all three sweep passes read by status and then by one of
     * the deadlines, so status leads the index. Nothing here serves a
     * generic lookup.
     */
    index('gift_card_sourcing_status_idx').on(t.status, t.acceptDeadlineAt),
    /** A desk's own orders, for its feed and its earnings. */
    index('gift_card_sourcing_merchant_idx').on(t.merchantUserId, t.status),
  ],
);
