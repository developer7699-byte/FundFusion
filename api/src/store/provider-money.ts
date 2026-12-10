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
