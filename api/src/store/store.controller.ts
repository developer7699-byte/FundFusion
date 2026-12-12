import {
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { asc, desc, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { AdminGuard, RequiresAdmin } from '../auth/v1/admin.guard';
import { MoneyGateGuard, RequiresMoneyGate } from '../auth/v1/money-gate.guard';
import { ok } from '../common/http';
import { IdempotencyKey } from '../common/idempotency.decorator';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { CatalogueService } from './catalogue.service';
import { publicGiftCardOrder, PurchaseService } from './purchase.service';
import { SecretBox } from './secret-box';
import { BuyGiftCardDto } from './store.dto';

type Db = NodePgDatabase<typeof schema>;

/**
 * The digital store over HTTP
 * (docs/decisions/2026-12-05-phase-2-store-and-recharge.md).
 *
 * Every route sits behind `V1AuthGuard`. Buying, listing and revealing a
 * code additionally carry `MoneyGateGuard` + `@RequiresMoneyGate()` — the
 * same pairing `WalletV1Controller` uses — because all three move money or
 * hand back a bearer instrument (PRD §9.1). The admin queue is the opposite
 * split: `AdminGuard` + `@RequiresAdmin()` instead, because it moves no
 * money and SUPPORT is deliberately refused there.
 *
 * Every order this controller returns goes through `publicGiftCardOrder()`.
 * `advance()` and `pending()` (Task 8) hand back the raw `GiftCardOrder`
 * row, which carries `providerCostInr` and the four sealed `secret*`
 * columns — a bare `return row` anywhere here would serialise the cost book
 * straight into a response body.
 */
@ApiTags('store')
@Controller()
@UseGuards(V1AuthGuard)
export class StoreController {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly catalogue: CatalogueService,
    private readonly purchases: PurchaseService,
    private readonly secretBox: SecretBox,
  ) {}

  @Get('v1/store/catalogue')
  async browse() {
    const { products, reachability, isStale } = await this.catalogue.browse();
    return ok({ products, reachability, isStale });
  }

  @Post('v1/store/orders')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async buy(
    @CurrentUser() user: AuthUser,
    @Body() dto: BuyGiftCardDto,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    return ok(
      await this.purchases.buy({
        userId: user.sub,
        packId: dto.packId,
        shownPriceInr: dto.shownPriceInr,
        shownUsdt: dto.shownUsdt,
        idempotencyKey,
      }),
    );
  }

  /** The caller's own orders, newest first. Never a code — see the class doc. */
  @Get('v1/store/orders')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async orders(@CurrentUser() user: AuthUser) {
    const rows = await this.db
      .select()
      .from(schema.giftCardOrder)
      .where(eq(schema.giftCardOrder.userId, user.sub))
      .orderBy(desc(schema.giftCardOrder.createdAt));
    return ok(rows.map(publicGiftCardOrder));
  }

  /**
   * Reveals one order's code and PIN to its owner, one order at a time.
   *
   * An id that belongs to someone else answers 404, not 403: a 403 would
   * confirm the id exists for an account that is not the caller's, which is
   * itself a leak for a bearer instrument. A 409 covers the order existing
   * but not yet having a code to reveal — still settling, held for manual
   * review, or failed.
   */
  @Get('v1/store/orders/:id/code')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async reveal(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const [row] = await this.db
      .select()
      .from(schema.giftCardOrder)
      .where(eq(schema.giftCardOrder.id, id))
      .limit(1);

    if (!row || row.userId !== user.sub) {
      throw new NotFoundException('That gift card order does not exist.');
    }
    if (
      row.status !== 'COMPLETED' ||
      !row.secretCiphertext ||
      !row.secretNonce ||
      !row.secretTag ||
      !row.secretKeyId
    ) {
      throw new ConflictException(
        'That gift card has not finished settling yet.',
      );
    }

    const opened = JSON.parse(
      this.secretBox.open({
        ciphertext: row.secretCiphertext,
        nonce: row.secretNonce,
        tag: row.secretTag,
        keyId: row.secretKeyId,
      }),
    ) as { code: string; pin: string };

    return ok({ code: opened.code, pin: opened.pin });
  }

  /**
   * The read-only `MANUAL_REVIEW` queue. Deliberately no `POST .../resolve`
   * here: the provider's own resolve endpoint lives under its admin control
   * plane (`/api/v1/admin/*`), answers our key `403 Invalid admin API
   * secret`, and we hold no admin secret to call it with. Resolution
   * happens on the client's own Rooter panel; this screen only ever reads.
   */
  @Get('v1/admin/store/held')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async held() {
    const rows = await this.db
      .select()
      .from(schema.giftCardOrder)
      .where(eq(schema.giftCardOrder.status, 'MANUAL_REVIEW'))
      .orderBy(asc(schema.giftCardOrder.createdAt));
    return ok(
      rows.map((row) => ({
        ...publicGiftCardOrder(row),
        // The one field `publicGiftCardOrder` omits that an admin screen
        // legitimately needs: which account this held order belongs to.
        // Still no cost figure and no secret column.
        userId: row.userId,
      })),
    );
  }
}
