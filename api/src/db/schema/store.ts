import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { giftCardOrderStatus } from './enums';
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

    productId: integer('product_id').notNull(),
    productName: text('product_name').notNull(),
    /**
     * The provider's own product keyword, frozen at purchase. The create
     * call addresses a product by this string, and the catalogue it was read
     * from is re-synced every half hour — so re-deriving it at submission
     * would place the order against whatever the catalogue says by then.
     */
    productKeyword: text('product_keyword').notNull(),
    packId: integer('pack_id').notNull(),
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
