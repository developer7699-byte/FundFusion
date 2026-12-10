import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import { AccountService, DRIZZLE } from '../ledger/account.service';
import { PostingService } from '../ledger/posting.service';
import type { PostingLine } from '../ledger/ledger.types';
import {
  Decimal,
  inr,
  inrString,
  payableUp,
  payoutDown,
  usdt,
  usdtString,
} from '../money/money';
import { RateService } from '../rates/rate.service';
import {
  fixedSettings,
  type SettingsReader,
} from '../settings/platform-settings';
import { CatalogueService } from './catalogue.service';

type Db = NodePgDatabase<typeof schema>;

export type GiftCardOrder = typeof schema.giftCardOrder.$inferSelect;

/** Postgres unique-violation. A replayed idempotency key surfaces as this. */
const UNIQUE_VIOLATION = '23505';

/**
 * Drizzle wraps driver errors, so the SQLSTATE sits on `cause` rather than
 * on the error itself. Walk the chain rather than trusting the top shape.
 */
function isUniqueViolation(err: unknown): boolean {
  let cur: unknown = err;
  for (let depth = 0; cur && depth < 5; depth++) {
    if ((cur as { code?: string }).code === UNIQUE_VIOLATION) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Everything on a gift card order that is safe to put in a response body.
 *
 * `providerCostInr` is the whole reason this projection exists: it is on the
 * row because the COMPLETED journal splits on it, and it must never reach a
 * browser. Listing the safe fields rather than deleting the unsafe one means
 * a column added later is excluded by default — the opposite default is how
 * cost figures escape.
 *
 * The sealed-secret columns are absent for the same reason, and because the
 * code has its own owner-only route (Task 10) rather than riding along on
 * every order read.
 */
export interface PublicGiftCardOrder {
  id: string;
  source: string;
  productId: number;
  productName: string;
  packId: number;
  packLabel: string;
  faceValueInr: string;
  priceInr: string;
  rateInr: string;
  usdtAmount: string;
  status: GiftCardOrder['status'];
  errorCode: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export function publicGiftCardOrder(row: GiftCardOrder): PublicGiftCardOrder {
  return {
    id: row.id,
    source: row.source,
    productId: row.productId,
    productName: row.productName,
    packId: row.packId,
    packLabel: row.packLabel,
    faceValueInr: row.faceValueInr,
    priceInr: row.priceInr,
    rateInr: row.rateInr,
    usdtAmount: row.usdtAmount,
    status: row.status,
    errorCode: row.errorCode,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface BuyGiftCardInput {
  userId: string;
  packId: number;
  /** The rupee price the screen showed. Must match exactly. */
  shownPriceInr: string;
  /** The USDT figure the screen showed. May drift within the tolerance. */
  shownUsdt: string;
  idempotencyKey: string;
  now?: number;
}

/**
 * Buying a gift card (docs/decisions/2026-12-05-phase-2-store-and-recharge.md).
 *
 * The customer's money moves here and nowhere else in the store. The shape
 * mirrors `WithdrawalService.request`, because the problem is the same one:
 * a single balanced journal, written in the same transaction as the row that
 * explains it, behind an idempotency key that a retry cannot spend twice.
 *
 * **Funds lock, they do not leave.** The purchase posts
 * `AVAILABLE → LOCKED` and stops. Nothing is paid to the provider and no
 * revenue is recognised until the provider has actually issued the card —
 * that split is Task 8's settlement journal. Recognising revenue at request
 * would book margin on cards that later fail, and refunding it would then be
 * a correction rather than the ordinary path it should be.
 */
@Injectable()
export class PurchaseService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly catalogue: CatalogueService,
    private readonly rates: RateService,
    private readonly capabilities: CapabilityService,
    private readonly posting: PostingService,
    private readonly accounts: AccountService,
    private readonly audit: AuditService,
    private readonly settings: SettingsReader = fixedSettings(),
  ) {}

  async buy(input: BuyGiftCardInput): Promise<GiftCardOrder> {
    const now = input.now ?? Date.now();
    const key = input.idempotencyKey?.trim() ?? '';
    if (!key) {
      throw new BadRequestException(
        'A gift card purchase needs an Idempotency-Key. Without one a retry is a second purchase.',
      );
    }

    // First, before any check that consumes or depends on something the
    // first attempt already spent. A retry arrives after the capability may
    // have been pulled, after the catalogue has moved on and after the rate
    // has ticked; refusing it for any of those would charge the customer and
    // then deny they had bought anything.
    const replay = await this.byKey(key);
    if (replay) return this.assertOwned(replay, input.userId);

    if (!(await this.capabilities.can(input.userId, 'GIFT_CARD'))) {
      throw new ForbiddenException(
        'This account does not currently hold the GIFT_CARD capability.',
      );
    }

    // Deliberately not served from the stale catalogue: `packForOrder`
    // answers null the moment the provider is UNREACHABLE, because a pack
    // served out of a 30-minute-old cache could carry a cost the provider
    // has since changed — and that cost is what the settlement journal
    // splits on.
    const pack = await this.catalogue.packForOrder(input.packId, now);
    if (!pack) {
      throw new ServiceUnavailableException(
        'That gift card cannot be bought right now. The store is temporarily unable to confirm its price.',
      );
    }
    if (!pack.inStock) {
      throw new ConflictException(
        `${pack.productName} ${pack.label} is out of stock.`,
      );
    }

    const priceInr = await this.priceFor(pack.priceInr);

    // Exact, with no tolerance at all. The rupee price moves only when the
    // provider's catalogue or our markup moves, both of which are events the
    // customer must see a fresh screen for.
    if (!inr(input.shownPriceInr).eq(priceInr)) {
      throw new ConflictException(
        `The price changed while you were looking at it: this card is now ₹${inrString(priceInr)}, not ₹${inrString(inr(input.shownPriceInr))}. Nothing has been charged.`,
      );
    }

    const rate = await this.referenceRate();
    const usdtAmount = this.usdtFor(priceInr, rate);
    await this.assertWithinTolerance(input.shownUsdt, usdtAmount);

    const providerCostInr = inr(pack.costInr);
    const accountId = await this.accounts.ensureAccount(input.userId, 'USDT');

    let created: GiftCardOrder;
    try {
      created = await this.db.transaction(async (tx) => {
        await this.posting.postDebit(
          accountId,
          'AVAILABLE',
          usdtString(usdtAmount),
          {
            idempotencyKey: `giftcard:${key}`,
            // The memo is read by support and by the customer's activity
            // feed, so it names the card and never what it cost us.
            memo: `gift card ${pack.productName} ${pack.label}`,
            lines: nonZero([
              leg(accountId, 'AVAILABLE', 'DEBIT', usdtAmount),
              leg(accountId, 'LOCKED', 'CREDIT', usdtAmount),
            ]),
          },
          tx,
        );

        const [row] = await tx
          .insert(schema.giftCardOrder)
          .values({
            userId: input.userId,
            accountId,
            source: 'PROVIDER',
            productId: pack.productId,
            productName: pack.productName,
            packId: pack.packId,
            packLabel: pack.label,
            faceValueInr: inrString(inr(pack.faceValueInr)),
            priceInr: inrString(priceInr),
            providerCostInr: inrString(providerCostInr),
            rateInr: inrString(rate),
            usdtAmount: usdtString(usdtAmount),
            status: 'PENDING',
            idempotency: key,
            createdAt: new Date(now),
            updatedAt: new Date(now),
          })
          .returning();

        return row;
      });
    } catch (err) {
      // Two submissions of one key that both got past the replay read above
      // — neither had committed when the other looked. The unique index on
      // `idempotency` arbitrates, and the loser's whole transaction, journal
      // included, rolls back. Answer it with the order that did commit
      // rather than with an error the customer cannot act on.
      if (isUniqueViolation(err)) {
        const winner = await this.byKey(key);
        if (winner) return this.assertOwned(winner, input.userId);
      }
      throw err;
    }

    await this.audit.record({
      actorId: input.userId,
      action: 'GIFT_CARD_PURCHASE',
      entity: 'gift_card_order',
      entityId: created.id,
      reason: 'customer bought a gift card',
      // No cost figure. The audit trail is read by support screens, and a
      // margin that leaks through an audit row has leaked just the same.
      newValue: {
        productName: created.productName,
        packLabel: created.packLabel,
        priceInr: created.priceInr,
        rateInr: created.rateInr,
        usdtAmount: created.usdtAmount,
        status: created.status,
      },
    });

    return created;
  }

  /**
   * The customer price: the provider's price plus our own margin.
   *
   * `giftcard.markupBps` is deliberately not `rate.markupBps`. A provider
   * gift card already carries its margin inside the price it quotes, so
   * applying the P2P rate markup on top would charge the customer twice for
   * the same spread. Rounding is UP, the standard for a payable, so the
   * platform is never short by a sub-paisa.
   */
  private async priceFor(providerPriceInr: string): Promise<Decimal> {
    const markupBps = await this.settings.integer('giftcard.markupBps');
    const factor = new Decimal(1).plus(new Decimal(markupBps).div(10_000));
    return inr(payableUp(inr(providerPriceInr).times(factor), 2).value);
  }

  /**
   * The mid rate, not the customer rate — for the same reason the markup is
   * separate. `quote` is used rather than `indicative` because this is a
   * real money operation: it must fail closed on a feed that has moved too
   * far, exactly as a P2P quote does.
   */
  private async referenceRate(): Promise<Decimal> {
    const quote = await this.rates.quote('SELL');
    const rate = inr(quote.referenceRate);
    if (!rate.gt(0)) {
      throw new ServiceUnavailableException(
        'Pricing is unavailable: the feed returned a non-positive rate.',
      );
    }
    return rate;
  }

  /**
   * `payoutDown(priceInr / rate, 18)`, and the rounding direction is load
   * bearing well beyond this line. At settlement the provider's share is
   * `payoutDown(providerCostInr / rate, 18)` and revenue is this figure
   * *minus* that one. Computing revenue by a second division instead would
   * leave a sub-unit residue between the three legs and the COMPLETED
   * journal would stop summing to zero.
   */
  private usdtFor(priceInr: Decimal, rate: Decimal): Decimal {
    return usdt(payoutDown(priceInr.div(rate), 18).value);
  }

  /**
   * The USDT figure cannot be required to match exactly: the rate ticks
   * between the screen rendering and the tap, so an exact comparison would
   * bounce nearly every real purchase. Accepting any difference would be the
   * opposite failure — the customer debited more than the screen promised.
   * The band is symmetric, because a figure that drifted *down* that far is
   * equally a screen the customer should be shown again.
   */
  private async assertWithinTolerance(
    shown: string,
    computed: Decimal,
  ): Promise<void> {
    const toleranceBps = await this.settings.integer(
      'giftcard.priceToleranceBps',
    );
    const shownUsdt = usdt(shown);
    const allowed = computed.times(toleranceBps).div(10_000);

    if (shownUsdt.minus(computed).abs().gt(allowed)) {
      throw new ConflictException(
        `The USDT price moved while you were looking at it: this card now costs ${usdtString(computed)} USDT, not ${usdtString(shownUsdt)}. Nothing has been charged.`,
      );
    }
  }

  private async byKey(key: string): Promise<GiftCardOrder | null> {
    const [row] = await this.db
      .select()
      .from(schema.giftCardOrder)
      .where(eq(schema.giftCardOrder.idempotency, key))
      .limit(1);
    return row ?? null;
  }

  /**
   * A key is not a capability. Handing someone else's order back because
   * they guessed the key would be an IDOR with the purchase attached.
   */
  private assertOwned(row: GiftCardOrder, userId: string): GiftCardOrder {
    if (row.userId !== userId) {
      throw new ForbiddenException('That order is not yours.');
    }
    return row;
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
