import { approxInr, usdt, usdtString } from '../../money/money';
import type { Bucket } from '../../ledger/ledger.types';

/**
 * A customer's owned USDT across the spendable/escrowed/incoming buckets.
 * BONDED is a merchant's collateral reserve against a rupee obligation, not a
 * free balance, so it is excluded. The sum is decimal, never a JS number
 * (PRD §5.1), and its indicative INR is server-computed so no screen multiplies
 * money.
 */
export function walletTotals(
  balances: Record<Bucket, string>,
  usdtInrRate: string | null,
): { total: string; totalInr: string | null } {
  const total = usdtString(
    usdt(balances.AVAILABLE)
      .plus(usdt(balances.LOCKED))
      .plus(usdt(balances.PENDING)),
  );
  return {
    total,
    totalInr: usdtInrRate === null ? null : approxInr(total, usdtInrRate),
  };
}
