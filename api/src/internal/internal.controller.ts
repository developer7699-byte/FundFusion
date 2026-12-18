import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { toDeliveryType } from '../store/fulfilment.port';
import type {
  ProviderOrder,
  ProviderOrderState,
} from '../store/fulfilment.port';
import { StoreSettlementService } from '../store/settlement.service';
import { WebhookSignatureGuard } from './webhook-signature.guard';

/**
 * The engine's order states mapped onto ours, the same table
 * `rooter.adapter.ts` keeps for the polled path. Duplicated rather than
 * shared on purpose: the adapter's copy throws on an unknown status, because
 * a poll that cannot read a status should stop and be seen. A webhook must
 * not — see {@link InternalController.orderCallback}.
 */
const ENGINE_STATES: Readonly<Record<string, ProviderOrderState>> = {
  PENDING: 'PENDING',
  QUEUED_PAUSED: 'PENDING',
  ALLOCATED: 'PROCESSING',
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  MANUAL_REVIEW: 'MANUAL_REVIEW',
};

/**
 * The engine's callback body. Only the fields this controller reads are
 * declared: the real payload is the engine's whole serialized order, which
 * carries `rooter_payable_price`, `margin_percent` and `net_profit`, and
 * declaring them here would put the cost book one careless spread away from
 * a response.
 *
 * Not a `class` with `class-validator` decorators, and so not subject to the
 * global `ValidationPipe`'s `forbidNonWhitelisted`: that pipe would answer
 * 400 for every extra field the engine sends, which is most of them. The
 * signature is what makes this body trustworthy; the shape is read field by
 * field below.
 */
interface EngineOrderCallback {
  external_order_id?: unknown;
  order_id?: unknown;
  status?: unknown;
  delivery_type?: unknown;
  code?: unknown;
  pin?: unknown;
  error_code?: unknown;
}

interface EngineAdminAlert {
  alert_type?: unknown;
  severity?: unknown;
  title?: unknown;
  order_id?: unknown;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Machine-to-machine callbacks from the fulfilment engine.
 *
 * Not under `/v1`, carrying no user session, and excluded from the API
 * documentation: the published schema is a map of the attack surface, and
 * these two routes belong to one caller that already knows them.
 *
 * Every route here is guarded by {@link WebhookSignatureGuard} and by that
 * alone. `X-Api-Secret` and `X-Admin-Secret` are ignored even when present —
 * a shared secret in a header proves nothing a signature has not already
 * proved, and treating one as authentication would mean the engine handed us
 * its admin credential on every alert.
 */
@ApiExcludeController()
@Controller('internal/fulfillment')
@UseGuards(WebhookSignatureGuard)
// The engine delivers each callback up to four times (0s, 1s, 3s, 8s) and an
// alert storm arrives all at once, so this sits far above the 120/min every
// route got at M7. A throttled callback is not a dropped settlement — the
// sweep still finds it — but it is a settlement delayed by minutes for no
// reason, and 429 is the one answer that makes the engine retry and then give
// up believing we are down.
@Throttle({ default: { ttl: 60_000, limit: 600 } })
export class InternalController {
  private readonly log = new Logger(InternalController.name);

  constructor(private readonly settlement: StoreSettlementService) {}

  /**
   * One order's state, pushed the moment the engine reaches it.
   *
   * Answers 200 to everything it can parse, including an order id we have no
   * row for and a status we do not recognise. The engine reads any non-2xx as
   * "retry, then alert a human", so a 404 for somebody else's stale order id
   * and a 500 for a status added in a later engine release would both
   * manufacture an incident out of nothing. What is unrecognised is logged
   * and left to the sweep, which is the slower path, not a broken one.
   */
  @Post('order-callback')
  @HttpCode(200)
  async orderCallback(
    @Body() body: EngineOrderCallback,
  ): Promise<{ ok: true }> {
    // `external_order_id` is our own `gift_card_order.id` — the engine echoes
    // back what we sent it. Its own `order_id` is deliberately not used to
    // find the row: it is the engine's primary key, and our `provider_order_id`
    // is written from the create response, so trusting it here would let a
    // callback settle an order our own submission never matched up.
    const orderId = str(body.external_order_id);
    if (!orderId) {
      this.log.warn(
        'A fulfilment callback arrived with no external_order_id; ignored.',
      );
      return { ok: true };
    }

    const status = str(body.status);
    const state = status ? ENGINE_STATES[status] : undefined;
    if (!state) {
      this.log.warn(
        `Fulfilment callback for order ${orderId} carried status "${status ?? 'none'}", ` +
          'which this release does not recognise. Left to the polling sweep.',
      );
      return { ok: true };
    }

    // Field by field, never a spread: the body is the engine's whole order,
    // cost figures included, and `ProviderOrder` has nowhere for them to land.
    const observed: ProviderOrder = {
      providerOrderId: str(body.order_id) ?? '',
      state,
      // How the engine says it delivered. Dropping this is what let a
      // code-bearing `VOUCHER` order be settled as though it were a top-up,
      // locking the customer's code away behind a 409 for good.
      deliveryType: toDeliveryType(body.delivery_type),
      code: str(body.code),
      pin: str(body.pin),
      errorCode: str(body.error_code),
    };

    const settled = await this.settlement.settleFrom(orderId, observed);
    if (!settled) {
      // Not an error, and deliberately not logged as one: a stale re-fire or
      // another environment's order id looks exactly like this.
      this.log.log(
        `Fulfilment callback for unknown order ${orderId}; nothing to settle.`,
      );
      return { ok: true };
    }

    this.log.log(
      `Fulfilment callback settled order ${orderId} as ${settled.status}.`,
    );
    return { ok: true };
  }

  /**
   * An engine alert. Logged and acknowledged, and nothing else.
   *
   * It writes no table on purpose: the engine already persists every alert
   * and serves them from its own admin API, which the panel reads through the
   * proxy. A copy of ours would be a second record that can disagree with the
   * first, and the engine is the store of record.
   */
  @Post('admin-alert')
  @HttpCode(200)
  adminAlert(@Body() body: EngineAdminAlert): { ok: true } {
    const parts = [
      `type=${str(body.alert_type) ?? 'unknown'}`,
      `severity=${str(body.severity) ?? 'unknown'}`,
      `order=${str(body.order_id) ?? 'none'}`,
    ].join(' ');
    // The title is the engine's own prose. Nothing else from the body is
    // logged: an alert about a delivered order can carry the order's fields.
    this.log.warn(
      `Fulfilment engine alert (${parts}): ${str(body.title) ?? 'untitled'}`,
    );
    return { ok: true };
  }
}
