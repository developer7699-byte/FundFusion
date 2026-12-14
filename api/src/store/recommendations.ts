import type { Product } from './fulfilment.port';

export interface ProductPopularity {
  productId: number;
  orderCount: number;
}

const IST_OFFSET_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;

/**
 * Picks up to `limit` recommended product IDs from the live catalogue by
 * combining real recent purchase popularity (`COMPLETED` orders) with a
 * deterministic daily rotation anchored to midnight IST (`UTC+05:30`).
 *
 * Returns `[]` when `minCatalogueSizeForSpotlight` is not met so small
 * catalogues don't repeat the entire grid in a spotlight strip.
 */
/**
 * A catalogue product the provider carries. A brand only our own vault
 * stocks has no `productId` and no provider order history keyed on one, so
 * it cannot be ranked here at all — it still renders as a tile, it just
 * never takes a recommendation slot. The caller filters; this signature is
 * what makes forgetting to a compile error rather than a `null` in the
 * returned id list.
 */
export type RankableProduct = Product & { productId: number };

export function selectRecommendedProductIds(
  products: readonly RankableProduct[],
  popularity: readonly ProductPopularity[],
  opts: {
    now?: Date;
    limit?: number;
    minCatalogueSizeForSpotlight?: number;
  } = {},
): number[] {
  const limit = opts.limit ?? 4;
  const minCatalogue = opts.minCatalogueSizeForSpotlight ?? limit + 1;

  if (products.length < minCatalogue) return [];

  const inStock = products.filter((p) => p.packs.some((pack) => pack.inStock));
  const pool = inStock.length >= limit ? inStock : products;
  if (pool.length === 0) return [];

  const nowMs = (opts.now ?? new Date()).getTime();
  const istDayIndex = Math.floor((nowMs + IST_OFFSET_MS) / DAY_MS);

  const poolById = new Map(pool.map((p) => [p.productId, p]));
  const trending = [...popularity]
    .filter((entry) => entry.orderCount > 0 && poolById.has(entry.productId))
    .sort((a, b) => b.orderCount - a.orderCount || a.productId - b.productId);

  const picked: number[] = [];
  const pickedSet = new Set<number>();

  // Reserve 1 spotlight slot for a top-ordered brand (rotated daily among
  // the top few best-sellers) whenever real order history exists.
  if (trending.length > 0) {
    const topBand = trending.slice(0, Math.min(trending.length, limit));
    const featured = topBand[istDayIndex % topBand.length];
    picked.push(featured.productId);
    pickedSet.add(featured.productId);
  }

  // Fill the remaining slots with a deterministic daily rotation over the
  // rest of the catalogue so every brand surfaces across consecutive days.
  const remaining = pool.filter((p) => !pickedSet.has(p.productId));
  const slotsNeeded = Math.min(limit - picked.length, remaining.length);
  if (slotsNeeded > 0) {
    const start = (istDayIndex * slotsNeeded) % remaining.length;
    for (let i = 0; i < slotsNeeded; i++) {
      const product = remaining[(start + i) % remaining.length];
      picked.push(product.productId);
      pickedSet.add(product.productId);
    }
  }

  return picked;
}

/** ISO timestamp for the next 00:00 IST refresh boundary. */
export function nextIstMidnightIso(now: Date = new Date()): string {
  const istDayIndex = Math.floor((now.getTime() + IST_OFFSET_MS) / DAY_MS);
  const nextMidnightUtcMs = (istDayIndex + 1) * DAY_MS - IST_OFFSET_MS;
  return new Date(nextMidnightUtcMs).toISOString();
}
