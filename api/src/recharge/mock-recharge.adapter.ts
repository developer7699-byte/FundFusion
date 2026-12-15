import { Decimal, inr, inrString } from '../money/money';
import {
  RechargeFault,
  RechargeRejection,
  type PlaceRechargeRequest,
  type ProviderRecharge,
  type RechargeProvider,
  type RechargeState,
} from './recharge.port';

/**
 * A1Topup's sandbox, in memory (2026-12-05 rule 2: the adapter is selected by
 * environment, never by build, so a test and a demo exercise the same path a
 * production deploy would take).
 *
 * This reproduces the sandbox's **digit rules** rather than inventing its own
 * fixture, which is what makes it worth having: the same test describes this
 * mock and the real sandbox, so the day a working token arrives the suite can
 * be pointed at the live sandbox and anything this got wrong surfaces at
 * once. Today that is the only check available — see the design doc's
 * "Blocked" section.
 *
 * | Last digit | `place` | settles to | when |
 * |---|---|---|---|
 * | 0–6 | `Success` | — | at once |
 * | 7 | `Pending` | `Failure` | ~1 minute |
 * | 8 | `Pending` | `Success` | ~1 minute |
 * | 9 | `Failure` | — | at once |
 *
 * Digits 7 and 8 are the valuable ones. They are the only way to exercise the
 * path where a customer's USDT sits in `LOCKED` while the poller and the
 * callback race for it.
 */

/** The vendor's commission, as a fraction. Theirs varies by operator; one rate is enough to prove the split. */
const MOCK_COMMISSION_RATE = '0.02';

interface MockOrder {
  providerTxId: string;
  settlesTo: RechargeState;
  placedAt: number;
  amountInr: string;
  immediate: boolean;
}

export interface MockRechargeAdapterOptions {
  /** How long a 7 or an 8 stays `Pending`. The sandbox takes about a minute. */
  pendingResolvesAfterMs?: number;
  now?: () => number;
  /** Our float. The sandbox always answers 10000.00. */
  balanceInr?: string;
}

export class MockRechargeAdapter implements RechargeProvider {
  private readonly orders = new Map<string, MockOrder>();
  private readonly pendingResolvesAfterMs: number;
  private readonly now: () => number;
  private readonly balance: string;
  private sequence = 0;

  constructor(opts: MockRechargeAdapterOptions = {}) {
    this.pendingResolvesAfterMs = opts.pendingResolvesAfterMs ?? 60_000;
    this.now = opts.now ?? (() => Date.now());
    this.balance = opts.balanceInr ?? '10000.00';
  }

  // This mock implements `RechargeProvider`'s Promise-returning contract with
  // no network and no clock of its own beyond `this.now()`, so every method
  // below is legitimately synchronous inside an `async` signature — the
  // signature is what the interface requires, not a forgotten await. Same
  // arrangement, and same reason, as `mock-fulfilment.adapter.ts`.
  // eslint-disable-next-line @typescript-eslint/require-await
  async place(req: PlaceRechargeRequest): Promise<ProviderRecharge> {
    // The vendor refuses a repeated `orderid`, and so does this — it is one
    // of the two idempotency guards the design leans on.
    if (this.orders.has(req.externalOrderId)) {
      throw new RechargeRejection(
        'That orderid has already been used.',
        'DUPLICATE_ORDERID',
      );
    }

    // The vendor's floor. Below it they answer `Failure`, not an error.
    if (inr(req.amountInr).lt(inr('10'))) {
      throw new RechargeRejection(
        'A1Topup refuses a recharge under ₹10.',
        'BELOW_MINIMUM',
      );
    }

    const digit = lastDigit(req.number);
    // Sandbox transaction ids begin 9000.
    const providerTxId = `9000${String(++this.sequence).padStart(4, '0')}`;

    const immediate = digit <= 6 || digit === 9;
    const settlesTo: RechargeState =
      digit === 9 || digit === 7 ? 'FAILURE' : 'SUCCESS';

    this.orders.set(req.externalOrderId, {
      providerTxId,
      settlesTo,
      placedAt: this.now(),
      amountInr: req.amountInr,
      immediate,
    });

    const state: RechargeState = immediate ? settlesTo : 'PENDING';
    return this.answer(providerTxId, state, req.amountInr);
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- see above
  async read(externalOrderId: string): Promise<ProviderRecharge> {
    const order = this.orders.get(externalOrderId);
    if (!order) {
      // The vendor has no record of it, which is a real answer: the recharge
      // never happened. The settlement path refunds on this, correctly.
      throw new RechargeRejection(
        'A1Topup has no record of that orderid.',
        'UNKNOWN_ORDERID',
      );
    }

    const resolved =
      order.immediate ||
      this.now() - order.placedAt >= this.pendingResolvesAfterMs;

    return this.answer(
      order.providerTxId,
      resolved ? order.settlesTo : 'PENDING',
      order.amountInr,
    );
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- see above
  async balanceInr(): Promise<string> {
    return this.balance;
  }

  /**
   * The commission block arrives only once the recharge has resolved — the
   * vendor sends none on a `Pending` reply, and the settlement path has to
   * cope with a cost it does not know yet.
   */
  private answer(
    providerTxId: string,
    state: RechargeState,
    amountInr: string,
  ): ProviderRecharge {
    if (state === 'PENDING') {
      return { providerTxId, state, operatorRef: null, costInr: null };
    }
    if (state === 'FAILURE') {
      return {
        providerTxId,
        state,
        operatorRef: 'Recharge Failed',
        costInr: null,
      };
    }

    const amount = inr(amountInr);
    const commission = amount.times(new Decimal(MOCK_COMMISSION_RATE));
    // Rounded the way money is rounded, to the column's own scale. A cost
    // carrying three decimal places is one `inrFromProviderString` refuses.
    const debited = inr(
      amount.minus(commission).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
    );

    return {
      providerTxId,
      state,
      operatorRef: `MOCK${providerTxId}`,
      costInr: inrString(debited),
    };
  }
}

/**
 * The sandbox keys its outcome off the last digit of the number, so a number
 * that ends in something other than a digit has no defined behaviour. Refused
 * rather than defaulted — a mock that silently answers `Success` to a
 * malformed number teaches the tests the wrong thing.
 */
function lastDigit(number: string): number {
  const trimmed = number.trim();
  const last = trimmed.at(-1) ?? '';
  if (!/^[0-9]$/.test(last)) {
    throw new RechargeFault(
      `The sandbox keys its outcome off the last digit, and ${JSON.stringify(number)} does not end in one.`,
      'BAD_NUMBER',
    );
  }
  return Number(last);
}
