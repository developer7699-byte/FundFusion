import { sql } from 'drizzle-orm';
import {
  bigint,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { usdt } from './money-columns';
import { blockchainNetwork, walletAccount } from './money';
import { user } from './identity';

export const deposit = pgTable(
  'deposit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    displayId: text('display_id')
      .notNull()
      .unique().default(sql`gen_display_id('DEP')`),
    accountId: uuid('account_id')
      .notNull()
      .references(() => walletAccount.id),
    networkId: uuid('network_id')
      .notNull()
      .references(() => blockchainNetwork.id),
    amount: usdt('amount').notNull(),
    status: text('status').notNull(),
    txHash: text('tx_hash'),
    /**
     * One transaction can carry several transfers, so the log index is part of
     * what makes a deposit unique — without it a two-transfer transaction
     * credits once.
     */
    logIndex: integer('log_index'),
    blockNumber: bigint('block_number', { mode: 'bigint' }),
    confirmations: integer('confirmations').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('deposit_network_id_tx_hash_log_index_key').on(
      t.networkId,
      t.txHash,
      t.logIndex,
    ),
  ],
);

/**
 * Where the deposit watcher stopped. PRD §8.2: it reads at the finalized
 * head, so this never runs ahead of finality — and it only advances once a
 * range has been credited, because a cursor that moves past a block nobody
 * processed is a deposit nobody will ever see.
 */
export const chainCursor = pgTable('chain_cursor', {
  id: uuid('id').primaryKey().defaultRandom(),
  networkId: uuid('network_id')
    .notNull()
    .unique()
    .references(() => blockchainNetwork.id),
  lastScannedBlock: bigint('last_scanned_block', {
    mode: 'bigint',
  }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * An address a user has said they withdraw to (PRD §8.4).
 *
 * `usableFrom` is the 24-hour cooldown, and it is the control that matters
 * most here: an attacker who has taken over a session can add their own
 * address, but cannot use it today — which is the window in which the real
 * owner sees the security email and intervenes.
 */
export const withdrawalAddress = pgTable(
  'withdrawal_address',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id),
    networkId: uuid('network_id')
      .notNull()
      .references(() => blockchainNetwork.id),
    address: text('address').notNull(),
    label: text('label'),
    /** Not usable before this instant. Set once, at creation. */
    usableFrom: timestamp('usable_from', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /**
     * Re-saving an address must not restart its cooldown, so the same
     * address is the same row. Without this, waiting out the cooldown is
     * optional: add, wait nothing, add again.
     */
    uniqueIndex('withdrawal_address_user_id_network_id_address_key').on(
      t.userId,
      t.networkId,
      t.address,
    ),
  ],
);

export const withdrawal = pgTable(
  'withdrawal',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    displayId: text('display_id')
      .notNull()
      .unique().default(sql`gen_display_id('WDR')`),
    accountId: uuid('account_id')
      .notNull()
      .references(() => walletAccount.id),
    amount: usdt('amount').notNull(),
    fee: usdt('fee').notNull(),
    address: text('address').notNull(),
    /** QUEUED, APPROVED, SENT or REJECTED. */
    status: text('status').notNull(),
    /**
     * PRD §5 rule 2: a money operation is idempotent. A retried request
     * returns the withdrawal it already created rather than a second one.
     */
    idempotencyKey: text('idempotency_key'),
    txHash: text('tx_hash'),
    reviewedBy: uuid('reviewed_by').references(() => user.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewReason: text('review_reason'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex('withdrawal_idempotency_key_key').on(t.idempotencyKey)],
);

export const transfer = pgTable('transfer', {
  id: uuid('id').primaryKey().defaultRandom(),
  sourceId: uuid('source_id')
    .notNull()
    .references(() => walletAccount.id),
  destId: uuid('dest_id')
    .notNull()
    .references(() => walletAccount.id),
  amount: usdt('amount').notNull(),
  fee: usdt('fee').notNull(),
  status: text('status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const conversionQuote = pgTable('conversion_quote', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => user.id),
  fromAsset: text('from_asset').notNull(),
  toAsset: text('to_asset').notNull(),
  rate: usdt('rate').notNull(),
  fromAmount: usdt('from_amount').notNull(),
  toAmount: usdt('to_amount').notNull(),
  feeAmount: usdt('fee_amount').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
