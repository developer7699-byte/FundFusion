import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import { fixedSettings } from '../settings/platform-settings';
import { CatalogueService, usdtForInr } from './catalogue.service';
import type {
  Catalogue,
  CreateOrderRequest,
  FulfilmentProvider,
  PackForOrder,
  Product,
  ProviderOrder,
} from './fulfilment.port';
import { inr, usdtString } from '../money/money';

/** A `RateService` backed by `MockRateProvider`, the same pairing
 *  `purchase.service.spec.ts` and `settlement.service.spec.ts` use — real
 *  class, fake feed. `mid: '0'` exercises the "rate unavailable" path:
 *  `RateService.indicative()` itself refuses a non-positive tick. */
function stubRates(mid = '90.00'): RateService {
  const provider = new MockRateProvider();
  provider.next(mid);
  return new RateService(provider, fixedSettings());
}

/**
 * A fixed point unrelated to the real clock. Real `Date.now()` during a test
 * run is always decades past this, which matters for the one test
 * (`packForOrder` while UNREACHABLE) that calls the service with no `now` of
 * its own — it must still land well outside the 30-minute grace window.
 */
const t0 = 1_700_000_000_000;

const UID_PRODUCT: Product = {
  productId: 3,
  keyword: 'free-fire',
  name: 'Free Fire Diamonds',
  category: 'Gaming',
  requiresUid: true,
  uidLabel: 'Free Fire Player UID',
  packs: [
    {
      packId: 5,
      label: '₹100',
      faceValueInr: '100.00',
      priceInr: '99.00',
      inStock: true,
    },
  ],
};

const VOUCHER_PRODUCT: Product = {
  productId: 1,
  keyword: 'google-play',
  name: 'Google Play Gift Card',
  category: 'Entertainment',
  requiresUid: false,
  uidLabel: null,
  packs: [
    {
      packId: 1,
      label: '₹500',
      faceValueInr: '500.00',
      priceInr: '495.00',
      inStock: true,
    },
  ],
};

function freshCatalogue(syncedAt: number): Catalogue {
  return {
    products: [VOUCHER_PRODUCT, UID_PRODUCT],
    isStale: false,
    syncedAt: new Date(syncedAt),
  };
}

const SAMPLE_PACK_FOR_ORDER: PackForOrder = {
  packId: 1,
  label: '₹500',
  faceValueInr: '500.00',
  priceInr: '495.00',
  inStock: true,
  productId: 1,
  productName: 'Google Play Gift Card',
  keyword: 'google-play',
  costInr: '487.50',
  requiresUid: false,
  uidLabel: null,
};

/**
 * A hand-rolled stub rather than `MockFulfilmentAdapter`: these tests need to
 * flip `catalogue()` between resolving and rejecting mid-run to drive the
 * cache through OK/GRACE/UNREACHABLE, which calls for jest.fn() control the
 * frozen mock adapter doesn't offer.
 */
function stubProvider(): FulfilmentProvider & {
  catalogue: jest.Mock<Promise<Catalogue>, []>;
  packForOrder: jest.Mock<Promise<PackForOrder | null>, [number]>;
} {
  return {
    catalogue: jest.fn().mockResolvedValue(freshCatalogue(t0)),
    packForOrder: jest.fn().mockResolvedValue(SAMPLE_PACK_FOR_ORDER),
    createOrder: jest.fn<Promise<ProviderOrder>, [CreateOrderRequest]>(),
    readOrder: jest.fn<Promise<ProviderOrder>, [string]>(),
  };
}

describe('CatalogueService', () => {
  it('serves the provider catalogue and caches it for 60 seconds', async () => {
    const provider = stubProvider();
    const service = new CatalogueService(provider, stubRates());

    const r1 = await service.browse(t0);
    const r2 = await service.browse(t0 + 30_000); // inside the 60s TTL

    // `provider` is a plain object literal whose methods are jest.fn()
    // mocks, not a class instance — there is no `this` to lose by
    // referencing them unbound, which is what this rule otherwise guards
    // against. `FulfilmentProvider` (fulfilment.port.ts) is final, so the
    // interface cannot be annotated `this: void` to quiet it at the source.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    expect(provider.catalogue).toHaveBeenCalledTimes(1);
    expect(r1.reachability).toBe('OK');
    expect(r2.reachability).toBe('OK');
    expect(r1.products.map((p) => p.productId)).toEqual([1]);
  });

  it('fetches again once the 60 second cache has expired', async () => {
    const provider = stubProvider();
    const service = new CatalogueService(provider, stubRates());

    await service.browse(t0);
    await service.browse(t0 + 61_000);

    // eslint-disable-next-line @typescript-eslint/unbound-method -- see above
    expect(provider.catalogue).toHaveBeenCalledTimes(2);
  });

  it('filters out products that require a UID while top-ups are off', async () => {
    const provider = stubProvider();
    const service = new CatalogueService(provider, stubRates());

    const r = await service.browse(t0);

    expect(r.products.every((p) => !p.requiresUid)).toBe(true);
    expect(r.products).toHaveLength(1);
  });

  it('serves them, with the game’s own label, once top-ups are on', async () => {
    const provider = stubProvider();
    const service = new CatalogueService(
      provider,
      stubRates(),
      fixedSettings({ 'giftcard.topupsEnabled': 1 }),
    );

    const r = await service.browse(t0);

    expect(r.products.map((p) => p.keyword)).toContain('free-fire');
    expect(r.products.find((p) => p.keyword === 'free-fire')).toMatchObject({
      requiresUid: true,
      uidLabel: 'Free Fire Player UID',
    });
  });

  it('attaches an indicative USDT figure to every pack, computed off the rate feed', async () => {
    const provider = stubProvider();
    const service = new CatalogueService(provider, stubRates('100.00'));

    const r = await service.browse(t0);

    const pack = r.products[0].packs[0];
    expect(pack.priceInr).toBe('495.00'); // 0% markup by default (fixedSettings)
    // 495.00 / 100.00 — the exact formula `usdtForInr` applies, so the
    // expected value is read off the same production function rather than
    // hand-derived, catching a regression in rounding/formatting either way.
    expect(pack.usdtAmount).toBe(
      usdtString(usdtForInr(inr('495.00'), inr('100.00'))),
    );
    expect(pack.usdtAmount).toBe('4.950000000000000000');
  });

  it('leaves usdtAmount absent, not a fallback figure, when the rate feed cannot be trusted', async () => {
    const provider = stubProvider();
    const service = new CatalogueService(provider, stubRates('0'));

    const r = await service.browse(t0);

    expect(r.products[0].packs.every((p) => p.usdtAmount === null)).toBe(true);
  });

  it('fetches again at exactly the 60 second boundary, not only strictly after it', async () => {
    const provider = stubProvider();
    const service = new CatalogueService(provider, stubRates());

    await service.browse(t0);
    await service.browse(t0 + 60_000); // the literal boundary

    // eslint-disable-next-line @typescript-eslint/unbound-method -- see above
    expect(provider.catalogue).toHaveBeenCalledTimes(2);
  });

  it("surfaces the provider's own sync staleness even while fully reachable", async () => {
    const provider = stubProvider();
    provider.catalogue = jest.fn().mockResolvedValue({
      products: [VOUCHER_PRODUCT],
      isStale: true, // the provider's own sync_status.is_stale, not ours
      syncedAt: new Date(t0),
    });
    const service = new CatalogueService(provider, stubRates());

    const r = await service.browse(t0);

    expect(r.reachability).toBe('OK'); // we reached it just fine
    expect(r.isStale).toBe(true); // but its own data is behind
    expect(r.products.length).toBeGreaterThan(0);
  });

  describe('provider outage', () => {
    it('reports GRACE and still serves products when the provider fails inside 30 minutes', async () => {
      const provider = stubProvider();
      const service = new CatalogueService(provider, stubRates());

      await service.browse(t0); // seeds a last-good catalogue
      provider.catalogue = jest.fn().mockRejectedValue(new Error('404'));

      const r = await service.browse(t0 + 20 * 60_000);

      expect(r.reachability).toBe('GRACE');
      expect(r.products.length).toBeGreaterThan(0);
      expect(r.isStale).toBe(true);
    });

    it('flips reachability on the very first failed fetch, not after the grace period', async () => {
      const provider = stubProvider();
      const service = new CatalogueService(provider, stubRates());

      await service.browse(t0);
      provider.catalogue = jest.fn().mockRejectedValue(new Error('404'));

      // Just past the 60s TTL, so this browse actually attempts a fetch (and
      // fails) rather than serving straight from cache. The single failed
      // fetch has barely begun its 30-minute grace window, but reachability
      // must already have flipped away from OK rather than waiting for the
      // window to run out.
      const r = await service.browse(t0 + 61_000);
      expect(r.reachability).not.toBe('OK');
    });

    it('reports UNREACHABLE and serves nothing past 30 minutes', async () => {
      const provider = stubProvider();
      const service = new CatalogueService(provider, stubRates());

      await service.browse(t0);
      provider.catalogue = jest.fn().mockRejectedValue(new Error('404'));
      await service.browse(t0 + 20 * 60_000); // GRACE, as above

      const r = await service.browse(t0 + 31 * 60_000);

      expect(r.reachability).toBe('UNREACHABLE');
      expect(r.products).toEqual([]);
    });

    it('recovers to OK when the provider answers again', async () => {
      const provider = stubProvider();
      const service = new CatalogueService(provider, stubRates());

      await service.browse(t0);
      provider.catalogue = jest.fn().mockRejectedValue(new Error('404'));
      await service.browse(t0 + 20 * 60_000);

      provider.catalogue = jest
        .fn()
        .mockResolvedValue(freshCatalogue(t0 + 20 * 60_000 + 61_000));
      const r = await service.browse(t0 + 20 * 60_000 + 61_000);

      expect(r.reachability).toBe('OK');
      expect(r.isStale).toBe(false);
      expect(r.products.length).toBeGreaterThan(0);
    });

    it('measures grace from the most recent success, not the first one ever seen', async () => {
      const provider = stubProvider();
      const service = new CatalogueService(provider, stubRates());

      await service.browse(t0); // success #1

      provider.catalogue = jest.fn().mockRejectedValue(new Error('404'));
      await service.browse(t0 + 20 * 60_000); // fails -> GRACE

      // Recovery: a second, later success. If grace were (wrongly) measured
      // from the *original* t0 forever, everything from here on on this
      // timeline would already be past the 30-minute window.
      const recoveredAt = t0 + 20 * 60_000 + 61_000;
      provider.catalogue = jest
        .fn()
        .mockResolvedValue(freshCatalogue(recoveredAt));
      await service.browse(recoveredAt); // success #2

      // Fails again, 25 minutes after the *second* success but ~46 minutes
      // after the *first*. A buggy implementation that never re-stamps
      // `lastSuccessAt` on the second success would report UNREACHABLE here;
      // measuring from the most recent success correctly reports GRACE.
      provider.catalogue = jest.fn().mockRejectedValue(new Error('404 again'));
      const failsAgainAt = recoveredAt + 25 * 60_000;
      const r = await service.browse(failsAgainAt);

      expect(failsAgainAt - t0).toBeGreaterThan(30 * 60_000); // outside the original window
      expect(failsAgainAt - recoveredAt).toBeLessThanOrEqual(30 * 60_000); // inside the new one
      expect(r.reachability).toBe('GRACE');
      expect(r.products.length).toBeGreaterThan(0);
    });

    it('goes straight to UNREACHABLE when the very first fetch ever attempted fails', async () => {
      // No prior success to grace from at all — there is no "last good"
      // catalogue, so there is nothing to serve, unlike the GRACE case.
      const provider = stubProvider();
      provider.catalogue = jest.fn().mockRejectedValue(new Error('404'));
      const service = new CatalogueService(provider, stubRates());

      const r = await service.browse(t0);

      expect(r.reachability).toBe('UNREACHABLE');
      expect(r.products).toEqual([]);
    });

    it('still allows packForOrder to reach the live provider during GRACE', async () => {
      const provider = stubProvider();
      const service = new CatalogueService(provider, stubRates());

      await service.browse(t0);
      provider.catalogue = jest.fn().mockRejectedValue(new Error('404'));
      await service.browse(t0 + 20 * 60_000); // GRACE, not UNREACHABLE

      const pack = await service.packForOrder(1, t0 + 20 * 60_000);

      expect(pack).toEqual(SAMPLE_PACK_FOR_ORDER);
      // eslint-disable-next-line @typescript-eslint/unbound-method -- see above
      expect(provider.packForOrder).toHaveBeenCalledWith(1);
    });

    it('refuses to serve a pack for order while UNREACHABLE', async () => {
      const provider = stubProvider();
      const service = new CatalogueService(provider, stubRates());

      await service.browse(t0); // one old success, decades before "now"
      provider.catalogue = jest.fn().mockRejectedValue(new Error('404'));

      await expect(service.packForOrder(1)).resolves.toBeNull();
      // eslint-disable-next-line @typescript-eslint/unbound-method -- see above
      expect(provider.packForOrder).not.toHaveBeenCalled();
    });
  });

  describe('packForOrder', () => {
    it('delegates to the provider while reachable', async () => {
      const provider = stubProvider();
      const service = new CatalogueService(provider, stubRates());

      const pack = await service.packForOrder(1, t0);

      expect(pack).toEqual(SAMPLE_PACK_FOR_ORDER);
      // eslint-disable-next-line @typescript-eslint/unbound-method -- see above
      expect(provider.packForOrder).toHaveBeenCalledWith(1);
    });

    it('passes through a null for a pack the provider does not recognise', async () => {
      const provider = stubProvider();
      provider.packForOrder = jest.fn().mockResolvedValue(null);
      const service = new CatalogueService(provider, stubRates());

      await expect(service.packForOrder(999, t0)).resolves.toBeNull();
    });
  });
});
