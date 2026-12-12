import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { PostingService } from '../ledger/posting.service';
import type { PostingLine } from '../ledger/ledger.types';
import { Decimal, inr, payoutDown, usdt, usdtString } from '../money/money';
import { NotificationService } from '../notifications/notification.service';
import type { FulfilmentProvider, ProviderOrder } from './fulfilment.port';
import type { GiftCardOrder } from './purchase.service';
import { SecretBox } from './secret-box';

type Db = NodePgDatabase<typeof schema>;

/**
 * `COMPLETED` and `FAILED` are where the money stops moving. `MANUAL_REVIEW`
 * is deliberately absent from this list — the provider may still resolve a
 * held order into either terminal state, so it must stay reachable by the
 * next poll.
 */
const TERMINAL: ReadonlyArray<GiftCardOrder['status']> = [
  'COMPLETED',
  'FAILED',
];

/** Every status the poller must keep visiting. The mirror image of `TERMINAL`. */
const NOT_TERMINAL: ReadonlyArray<GiftCardOrder['status']> = [
  'PENDING',
  'PROCESSING',
  'MANUAL_REVIEW',
];

/**
 * Settling a gift card order against whatever the provider now says (Task 8,
 * docs/decisions/2026-12-05-phase-2-store-and-recharge.md).
 *
 * The purchase (`PurchaseService.buy`) already moved the customer's money:
 * `AVAILABLE → LOCKED`, frozen at a rate and a cost nobody re-reads. This
 * service is the other half — it never re-quotes anything, it only asks the
 * provider what happened and applies exactly one of four outcomes.
 *
 * **Idempotent per order, by two independent mechanisms.** The row is read
 * `FOR UPDATE` and a `COMPLETED`/`FAILED` row returns immediately, before the
 * provider is even called — that is what makes an ordinary repeated poll
 * free. The journal idempotency keys (`giftcard-complete:<id>`,
 * `giftcard-failed:<id>`) are the backstop: even if two advances for the
 * same order both pass that check before either commits, only one of them
 * can post the journal.
 */
@Injectable()
export class StoreSettlementService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly provider: FulfilmentProvider,
    private readonly secretBox: SecretBox,
    private readonly posting: PostingService,
    private readonly notifications: NotificationService,
  ) {}

  async advance(orderId: string): Promise<GiftCardOrder> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.giftCardOrder)
        .where(eq(schema.giftCardOrder.id, orderId))
        .limit(1)
        .for('update');

      if (!row) {
        throw new NotFoundException('That gift card order does not exist.');
      }

      // Terminal is terminal. A provider that later contradicts itself — a
      // delayed FAILED behind an already-applied COMPLETED, say — must not
      // re-settle an order whose money has already found its final home.
      if (TERMINAL.includes(row.status)) {
        return row;
      }

      // Nothing to read yet: this order has not been submitted to the
      // provider. Left exactly as it is for the next poll.
      if (!row.providerOrderId) {
        return row;
      }

      const observed = await this.provider.readOrder(row.providerOrderId);

      switch (observed.state) {
        case 'COMPLETED':
          return this.complete(tx, row, observed);
        case 'FAILED':
          return this.fail(tx, row, observed);
        case 'MANUAL_REVIEW':
          return this.hold(tx, row);
        default:
          // PENDING and PROCESSING: still in flight. Status only, no money,
          // no notification.
          return this.statusOnly(tx, row, observed.state);
      }
    });
  }

  /** Every order not in a terminal state, oldest first — the poller's claim. */
  async pending(limit: number): Promise<GiftCardOrder[]> {
    return this.db
      .select()
      .from(schema.giftCardOrder)
      .where(inArray(schema.giftCardOrder.status, NOT_TERMINAL))
      .orderBy(asc(schema.giftCardOrder.createdAt))
      .limit(limit);
  }

  /**
   * `LOCKED` splits into what the provider is owed and what the platform
   * keeps. The split is a subtraction, never a second division:
   * `usdtAmount` is already frozen on the row from the rate at purchase, so
   * computing `usdtCost` the same way (`payoutDown(providerCostInr / rate,
   * 18)`) and then subtracting is the only arithmetic that cannot leave the
   * three legs short of summing to zero.
   */
  private async complete(
    tx: Db,
    row: GiftCardOrder,
    observed: ProviderOrder,
  ): Promise<GiftCardOrder> {
    const total = usdt(row.usdtAmount);
    const rate = inr(row.rateInr);
    const providerCostInr = inr(row.providerCostInr);
    const usdtCost = usdt(payoutDown(providerCostInr.div(rate), 18).value);
    const usdtRevenue = total.minus(usdtCost);

    await this.posting.postDebit(
      row.accountId,
      'LOCKED',
      usdtString(total),
      {
        idempotencyKey: `giftcard-complete:${row.id}`,
        memo: `gift card settled ${row.productName} ${row.packLabel}`,
        lines: nonZero([
          leg(row.accountId, 'LOCKED', 'DEBIT', total),
          platformLeg('EXTERNAL', 'CREDIT', usdtCost),
          platformLeg('REVENUE', 'CREDIT', usdtRevenue),
        ]),
      },
      tx,
    );

    // One encryption, one key id, for the code and the pin together — they
    // are revealed together, so they are sealed together (Ruling 1).
    const sealed = this.secretBox.seal(
      JSON.stringify({ code: observed.code, pin: observed.pin }),
    );

    const [updated] = await tx
      .update(schema.giftCardOrder)
      .set({
        status: 'COMPLETED',
        secretCiphertext: sealed.ciphertext,
        secretNonce: sealed.nonce,
        secretTag: sealed.tag,
        secretKeyId: sealed.keyId,
        updatedAt: new Date(),
      })
      .where(eq(schema.giftCardOrder.id, row.id))
      .returning();

    // The code never rides along here — it has its own owner-only route.
    // This is only "it is ready", never "here it is".
    await this.notifications.post(
      {
        userId: row.userId,
        type: 'GIFT_CARD',
        title: 'Your gift card is ready',
        body: `Your ${row.productName} ${row.packLabel} gift card is ready. View it at /v1/store/orders/${row.id}/code.`,
        email: true,
      },
      tx,
    );

    return updated;
  }

  /**
   * `FAILED` returns the exact USDT that was debited at purchase, never a
   * re-quote at whatever the rate happens to be now — the figure is read off
   * the row, not recomputed.
   */
  private async fail(
    tx: Db,
    row: GiftCardOrder,
    observed: ProviderOrder,
  ): Promise<GiftCardOrder> {
    const total = usdt(row.usdtAmount);

    await this.posting.postDebit(
      row.accountId,
      'LOCKED',
      usdtString(total),
      {
        idempotencyKey: `giftcard-failed:${row.id}`,
        memo: `gift card failed ${row.productName} ${row.packLabel}`,
        lines: nonZero([
          leg(row.accountId, 'LOCKED', 'DEBIT', total),
          leg(row.accountId, 'AVAILABLE', 'CREDIT', total),
        ]),
      },
      tx,
    );

    const [updated] = await tx
      .update(schema.giftCardOrder)
      .set({
        status: 'FAILED',
        errorCode: observed.errorCode,
        updatedAt: new Date(),
      })
      .where(eq(schema.giftCardOrder.id, row.id))
      .returning();

    await this.notifications.post(
      {
        userId: row.userId,
        type: 'GIFT_CARD',
        title: 'Gift card purchase failed',
        body: `Your ${row.productName} ${row.packLabel} purchase could not be completed. ${usdtString(total)} USDT has been returned to your available balance.`,
        email: true,
      },
      tx,
    );

    return updated;
  }

  /**
   * No journal at all: the money stays exactly where the purchase left it,
   * `LOCKED`, shown to the customer as held. The provider may still deliver
   * this card, and refunding a customer who then receives it pays twice.
   *
   * The notification only fires on the *transition* into `MANUAL_REVIEW` —
   * gating on the row's previous status, not the observed state — so a
   * held order polled every fifteen seconds does not re-notify every admin
   * on every pass.
   */
  private async hold(tx: Db, row: GiftCardOrder): Promise<GiftCardOrder> {
    const alreadyHeld = row.status === 'MANUAL_REVIEW';
    if (alreadyHeld) {
      return row;
    }

    const [updated] = await tx
      .update(schema.giftCardOrder)
      .set({ status: 'MANUAL_REVIEW', updatedAt: new Date() })
      .where(eq(schema.giftCardOrder.id, row.id))
      .returning();

    for (const adminId of await this.superAdmins(tx)) {
      await this.notifications.post(
        {
          userId: adminId,
          type: 'GIFT_CARD',
          title: 'Gift card order held for review',
          body: `Order ${row.id} (${row.productName} ${row.packLabel}) needs manual review before it can settle. The customer's funds stay locked.`,
        },
        tx,
      );
    }

    return updated;
  }

  private async statusOnly(
    tx: Db,
    row: GiftCardOrder,
    state: 'PENDING' | 'PROCESSING',
  ): Promise<GiftCardOrder> {
    if (row.status === state) return row;

    const [updated] = await tx
      .update(schema.giftCardOrder)
      .set({ status: state, updatedAt: new Date() })
      .where(eq(schema.giftCardOrder.id, row.id))
      .returning();

    return updated;
  }

  /** Read from the database, never cached — PRD §9.2's own rule for roles. */
  private async superAdmins(tx: Db): Promise<string[]> {
    const rows = await tx
      .select({ userId: schema.userRole.userId })
      .from(schema.userRole)
      .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId))
      .where(eq(schema.role.name, 'SUPER_ADMIN'));
    return rows.map((r) => r.userId);
  }
}

/** The ledger refuses a zero leg, and rightly: a movement that did not happen. */
function nonZero(lines: PostingLine[]): PostingLine[] {
  return lines.filter((line) => usdt(line.amount).gt(0));
}

function leg(
  accountId: string,
  accountType: PostingLine['accountType'],
  direction: PostingLine['direction'],
  amount: Decimal,
): PostingLine {
  return {
    accountId,
    accountType,
    direction,
    amount: usdtString(usdt(amount.toFixed())),
    assetSymbol: 'USDT',
  };
}

/** EXTERNAL and REVENUE belong to no user wallet, so they carry no accountId. */
function platformLeg(
  accountType: PostingLine['accountType'],
  direction: PostingLine['direction'],
  amount: Decimal,
): PostingLine {
  return {
    accountType,
    direction,
    amount: usdtString(usdt(amount.toFixed())),
    assetSymbol: 'USDT',
  };
}
