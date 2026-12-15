import { Decimal, inr, inrString } from '../money/money';

/**
 * The one boundary in the whole system where money is allowed to arrive as a
 * JavaScript number (PRD §5.1 rule 3): Rooter's catalogue and order payloads
 * send `customer_price: 858.06`, `face_value: 899.0` etc. as JSON numbers,
 * not strings. Every other function in the codebase takes money as a string;
 * this is the only place that takes `unknown` and is willing to see a number
 * come through it.
 *
 * Two checks happen here, in order:
 *  1. A float round-trip check. `new Decimal(String(value))` recovers
 *     whatever JavaScript's shortest round-trip stringification produced for
 *     the float. If that carries more than 2 decimal places, the original
 *     number cannot have been an exact NUMERIC(20,2) value to begin with —
 *     either Rooter sent more precision than the column scale allows, or (as
 *     with 858.0600000000001) a float that was never exactly 858.06 leaked
 *     through. Either way we refuse it rather than silently rounding, because
 *     a silently-rounded cost is exactly the kind of error a ledger can't
 *     catch after the fact.
 *  2. The existing `inr()` range check (NUMERIC(20,2) has 18 integer digits),
 *     so a provider bug sending something absurd like 1e20 fails the same way
 *     every other INR value in the system already does.
 */
export function inrFromProvider(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(
      `Rooter sent a non-numeric INR amount: ${JSON.stringify(value)}.`,
    );
  }

  const decimal = new Decimal(String(value));
  if (decimal.decimalPlaces() > 2) {
    throw new RangeError(
      `Rooter's INR amount ${decimal.toFixed()} does not round-trip through ` +
        `NUMERIC(20,2): it carries more than 2 decimal places as a JavaScript ` +
        `number, so it cannot be trusted to be the exact value the provider meant.`,
    );
  }

  return inrString(inr(decimal));
}

/**
 * The same boundary check for a provider that sends money as a **string**.
 *
 * A1Topup does (`"amount": "10"`, `"debited": "9.90"`), where Rooter sends
 * JSON numbers — so there is no float to round-trip and the first of
 * `inrFromProvider`'s two checks has nothing to do. What remains is worth
 * doing anyway: a string is only better than a float if somebody checks it
 * parses, has no more precision than the column holds, and is not negative.
 *
 * Lives here rather than in the recharge module because this file is already
 * the one place that knows how to take money from a third party and refuse
 * it, and two copies of that judgement is one more than should exist.
 */
export function inrFromProviderString(
  value: unknown,
  provider = 'The provider',
): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(
      `${provider} sent a non-string INR amount: ${JSON.stringify(value)}.`,
    );
  }

  let decimal: Decimal;
  try {
    decimal = new Decimal(value.trim());
  } catch {
    throw new TypeError(
      `${provider} sent an INR amount that is not a number: ${JSON.stringify(value)}.`,
    );
  }

  if (!decimal.isFinite()) {
    throw new RangeError(`${provider} sent a non-finite INR amount.`);
  }
  if (decimal.isNegative()) {
    // Not merely invalid — a negative cost would invert the revenue leg and
    // credit the platform for money it never received.
    throw new RangeError(
      `${provider} sent a negative INR amount: ${decimal.toFixed()}.`,
    );
  }
  if (decimal.decimalPlaces() > 2) {
    throw new RangeError(
      `${provider}'s INR amount ${decimal.toFixed()} does not round-trip ` +
        `through NUMERIC(20,2): it carries more than 2 decimal places.`,
    );
  }

  return inrString(inr(decimal));
}
