import { Controller, Get, HttpCode, Logger, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RechargeSettlementService } from '../recharge/recharge-settlement.service';
import { errorName } from '../store/settlement.service';

/** Our own order id is a UUID. Anything else never reaches the database. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A1Topup's terminal callback — **a doorbell, never a settlement**.
 *
 * The vendor posts `?txid=<our orderid>&status=Success|Failure&opid=<ref>`,
 * with `sandbox=1` in test mode. Note `txid` is **our** order id, not theirs,
 * despite the name; theirs is what comes back in the body of `/api`.
 *
 * **There is no signature, no secret and no timestamp.** Anyone who learns
 * this URL and guesses an order id can post `status=Success`. So nothing in
 * the query string is believed: the only thing a callback does is ask
 * `RechargeSettlementService.advance` to run, and that calls `/status` and
 * settles on what the vendor says there. A forged callback therefore costs
 * one wasted provider read and can move no money at all. 2026-12-05 rule 9 —
 * an unverified public endpoint must never be able to mark an order
 * COMPLETED — is satisfied by ignoring the payload rather than by verifying
 * it, because there is nothing here to verify.
 *
 * This is weaker than the Rooter path, which checks HMAC-SHA256 over the raw
 * body, and it cannot be fixed from our side. It is also why
 * `pollRechargeOrders` stays on regardless: the sweep, not the doorbell, is
 * what guarantees an order settles.
 *
 * Separate from `InternalController` because that class is guarded by
 * `WebhookSignatureGuard` at class level, and a signature A1Topup never sends
 * would reject every one of these.
 */
@ApiExcludeController()
@Controller('internal/recharge')
// Unauthenticated and public, so the limit is what stops it being used to
// make us hammer the vendor. Generous enough for a real burst of terminal
// callbacks, far below anything that would cost us.
@Throttle({ default: { ttl: 60_000, limit: 300 } })
export class RechargeCallbackController {
  private readonly log = new Logger(RechargeCallbackController.name);

  constructor(private readonly settlement: RechargeSettlementService) {}

  /**
   * Always answers 200, to everything.
   *
   * A non-2xx tells the vendor to retry and then to treat us as down, so a
   * 404 for an order id we have no row for — a stale retry, or somebody
   * probing — would manufacture an incident out of nothing. Equally, a 200
   * here is not a claim that anything settled.
   *
   * `GET` because that is what the vendor sends.
   */
  @Get('callback')
  @HttpCode(200)
  async callback(
    @Query('txid') txid?: string,
    @Query('status') status?: string,
  ): Promise<{ ok: true }> {
    const orderId = txid?.trim() ?? '';

    // Shape-checked before the database is touched: this route is public, and
    // an id from an untrusted query string should not become a query
    // parameter on the strength of being a non-empty string.
    if (!UUID.test(orderId)) {
      this.log.warn(
        'A recharge callback arrived without a usable txid; ignored.',
      );
      return { ok: true };
    }

    try {
      // The status in the query string is deliberately not passed along.
      // `advance` re-reads the order from `/status` and settles on that, so
      // the callback cannot decide an outcome — it can only make us ask
      // sooner than the sweep would have.
      await this.settlement.advance(orderId);
    } catch (err) {
      // Includes the NotFoundException for an id we hold no row for, which is
      // the expected shape of a probe or a stale retry. Logged at warn and
      // swallowed: the sweep owns every order we do have, so nothing is lost
      // by this call failing.
      this.log.warn(
        `Recharge callback for ${orderId} (status "${status ?? 'none'}") ` +
          `could not be advanced (${errorName(err)}). Left to the sweep.`,
      );
    }

    return { ok: true };
  }
}
