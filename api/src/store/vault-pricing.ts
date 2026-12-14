import { BadRequestException } from '@nestjs/common';
import { inr, inrString } from '../money/money';

/**
 * Rule 17 (`docs/decisions/2026-12-10-own-inventory-enters-the-store.md`): a
 * vault card's sell price defaults to the provider's `customer_price` for
 * the same brand and face value, falling back to face value only where the
 * provider does not carry that brand at all.
 *
 * Face value as the default was tried and rejected. Rooter sells *below*
 * face value, so defaulting our own stock to face made it the dearer tile on
 * every brand the provider also carries, and the browse screen steered every
 * shopper straight past us to the provider's cheaper one. Mirroring the
 * provider's price instead ties the two tiles by default, so the ceiling in
 * `assertNotAboveProvider` below is the only thing standing between "tied"
 * and "ours is dearer" — and `providerPriceInr` null is the one escape from
 * that ceiling, because there is no provider price left to be dearer than.
 */
export function defaultSellPriceInr(
  providerPriceInr: string | null,
  faceValueInr: string,
): string {
  return inrString(
    inr(providerPriceInr === null ? faceValueInr : providerPriceInr),
  );
}

/**
 * Rule 17's ceiling: a vault card may be priced below the provider's price,
 * never above it. `providerPriceInr` null means the provider does not carry
 * the brand at all — nothing to be dearer than, so the ceiling does not
 * apply, and only `defaultSellPriceInr`'s face-value fallback governs that
 * row's price.
 *
 * The refusal names both figures. "Price too high" with no numbers leaves an
 * operator who mis-priced a batch unable to see what they typed against what
 * the ceiling actually was.
 */
export function assertNotAboveProvider(
  priceInr: string,
  providerPriceInr: string | null,
): void {
  const price = inr(priceInr);
  if (price.lte(0)) {
    throw new BadRequestException(
      `A vault sell price must be positive; "${priceInr}" is not.`,
    );
  }

  if (providerPriceInr === null) return;

  const ceiling = inr(providerPriceInr);
  if (price.gt(ceiling)) {
    throw new BadRequestException(
      `A vault sell price cannot exceed the provider's price: "${priceInr}" is above the provider's "${providerPriceInr}".`,
    );
  }
}
