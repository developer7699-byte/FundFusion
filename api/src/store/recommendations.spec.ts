import type { Product } from './fulfilment.port';
import { selectRecommendedProductIds } from './recommendations';

function makeProducts(
  count: number,
  opts: { outOfStockIds?: number[] } = {},
): Product[] {
  const oos = new Set(opts.outOfStockIds ?? []);
  return Array.from({ length: count }, (_, idx) => {
    const productId = idx + 1;
    return {
      productId,
      keyword: `brand-${productId}`,
      name: `Brand ${productId}`,
      category: idx % 2 === 0 ? 'Shopping' : 'Gaming',
      requiresUid: false,
      uidLabel: null,
      packs: [
        {
          packId: 1000 + productId,
          label: '₹100',
          faceValueInr: '100.00',
          priceInr: '99.00',
          inStock: !oos.has(productId),
        },
      ],
    };
  });
}

describe('selectRecommendedProductIds', () => {
  it('returns [] when the catalogue is too small to justify a spotlight', () => {
    expect(selectRecommendedProductIds(makeProducts(4), [])).toEqual([]);
  });

  it('picks 4 in-stock products and rotates them across consecutive IST days', () => {
    const products = makeProducts(12);
    const day1 = selectRecommendedProductIds(products, [], {
      now: new Date('2026-12-13T06:30:00.000Z'), // 12:00 IST on Dec 13
    });
    const day2 = selectRecommendedProductIds(products, [], {
      now: new Date('2026-12-14T06:30:00.000Z'), // 12:00 IST on Dec 14
    });

    expect(day1).toHaveLength(4);
    expect(day2).toHaveLength(4);
    expect(new Set(day1).size).toBe(4);
    expect(day2).not.toEqual(day1);
  });

  it('prioritizes a top-ordered brand while rotating the remaining slots', () => {
    const products = makeProducts(10);
    const popularity = [{ productId: 9, orderCount: 25 }];

    const day1 = selectRecommendedProductIds(products, popularity, {
      now: new Date('2026-12-13T06:30:00.000Z'),
    });
    const day2 = selectRecommendedProductIds(products, popularity, {
      now: new Date('2026-12-14T06:30:00.000Z'),
    });

    expect(day1).toContain(9);
    expect(day2).toContain(9);
    expect(day1.slice(1)).not.toEqual(day2.slice(1));
  });

  it('skips out-of-stock brands when enough in-stock brands are available', () => {
    const products = makeProducts(8, { outOfStockIds: [1, 2, 3] });
    const picked = selectRecommendedProductIds(products, [
      { productId: 1, orderCount: 50 },
    ]);

    expect(picked).toHaveLength(4);
    expect(picked).not.toContain(1);
    expect(picked).not.toContain(2);
    expect(picked).not.toContain(3);
  });
});
