import { makeTestDb, type TestDb } from '../ledger/test-db';
import { BrandRegistryService } from './brand-registry.service';
import type {
  Catalogue,
  FulfilmentProvider,
  PackForOrder,
  Product,
  ProviderOrder,
} from './fulfilment.port';

/** A provider whose catalogue the test controls call by call. */
class StubProvider implements FulfilmentProvider {
  products: Product[] = [];

  catalogue(): Promise<Catalogue> {
    return Promise.resolve({
      products: this.products,
      isStale: false,
      syncedAt: new Date(),
    });
  }

  packForOrder(): Promise<PackForOrder | null> {
    throw new Error('not used by BrandRegistryService');
  }

  createOrder(): Promise<ProviderOrder> {
    throw new Error('not used by BrandRegistryService');
  }

  readOrder(): Promise<ProviderOrder> {
    throw new Error('not used by BrandRegistryService');
  }
}

function product(overrides: Partial<Product> = {}): Product {
  return {
    productId: 1,
    keyword: 'google-play',
    name: 'Google Play Gift Card',
    category: 'Entertainment',
    requiresUid: false,
    uidLabel: null,
    packs: [],
    ...overrides,
  };
}

let t: TestDb;
let provider: StubProvider;
let registry: BrandRegistryService;

beforeAll(() => {
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  // store_brand and vault_card sit outside ledger/test-db's reset() list —
  // they did not exist when that list was written — so this file truncates
  // its own table rather than teaching that helper about slice 3.
  await t.pool.query('TRUNCATE TABLE store_brand RESTART IDENTITY CASCADE');
  provider = new StubProvider();
  registry = new BrandRegistryService(t.db, provider);
});

afterAll(async () => {
  await t.close();
});

describe('syncFromCatalogue', () => {
  it('creates one brand per catalogue product, keyed on its keyword', async () => {
    provider.products = [
      product({
        productId: 1,
        keyword: 'google-play',
        name: 'Google Play Gift Card',
        category: 'Entertainment',
      }),
      product({
        productId: 2,
        keyword: 'swiggy',
        name: 'Swiggy Gift Card',
        category: 'Food & Dining',
      }),
    ];

    const result = await registry.syncFromCatalogue();
    expect(result).toEqual({ created: 2, updated: 0 });

    const bySlug = new Map(
      (await registry.list()).map((brand) => [brand.slug, brand]),
    );
    expect(bySlug.get('google-play')).toMatchObject({
      name: 'Google Play Gift Card',
      category: 'Entertainment',
      productId: 1,
    });
    expect(bySlug.get('swiggy')).toMatchObject({
      name: 'Swiggy Gift Card',
      category: 'Food & Dining',
      productId: 2,
    });
  });

  it('updates a renamed product without creating a second row', async () => {
    provider.products = [
      product({
        productId: 1,
        keyword: 'google-play',
        name: 'Google Play Gift Card',
      }),
    ];
    await registry.syncFromCatalogue();
    const before = await registry.bySlug('google-play');

    provider.products = [
      product({
        productId: 1,
        keyword: 'google-play',
        name: 'Google Play eGift Card',
      }),
    ];
    const result = await registry.syncFromCatalogue();

    expect(result).toEqual({ created: 0, updated: 1 });
    const brands = await registry.list();
    expect(brands).toHaveLength(1);
    expect(brands[0]?.name).toBe('Google Play eGift Card');

    // `colour` is deliberately absent from the upsert's `set` clause — see
    // the doc comment on `syncFromCatalogue`. A rename must not recolour a
    // brand a customer already recognises by its chip.
    const after = await registry.bySlug('google-play');
    expect(after?.colour).toBe(before?.colour);
  });

  it('leaves a vault-only brand (no catalogue product at all) untouched by a sync', async () => {
    // Seeded directly, the way the loader (Task 5) creates one: a brand the
    // provider has never carried, so `syncFromCatalogue` — which only ever
    // iterates the provider's own catalogue — has no product to match it
    // against and must neither touch nor drop it.
    await t.pool.query(
      `INSERT INTO store_brand (slug, name, category, colour, product_id)
       VALUES ('vault-only', 'Vault Only Brand', 'Vault', '#000000', NULL)`,
    );

    provider.products = [product({ productId: 1, keyword: 'google-play' })];
    const result = await registry.syncFromCatalogue();

    expect(result).toEqual({ created: 1, updated: 0 });
    const vaultOnly = await registry.bySlug('vault-only');
    expect(vaultOnly).toMatchObject({
      name: 'Vault Only Brand',
      category: 'Vault',
      colour: '#000000',
      productId: null,
    });
  });

  it('never deletes a brand whose product the catalogue dropped', async () => {
    provider.products = [
      product({ productId: 1, keyword: 'google-play' }),
      product({
        productId: 2,
        keyword: 'swiggy',
        name: 'Swiggy Gift Card',
        category: 'Food & Dining',
      }),
    ];
    await registry.syncFromCatalogue();

    // Rooter drops swiggy from its catalogue the next sync.
    provider.products = [product({ productId: 1, keyword: 'google-play' })];
    const result = await registry.syncFromCatalogue();

    expect(result).toEqual({ created: 0, updated: 1 });
    const slugs = (await registry.list()).map((brand) => brand.slug).sort();
    expect(slugs).toEqual(['google-play', 'swiggy']);

    const dropped = await registry.bySlug('swiggy');
    expect(dropped?.name).toBe('Swiggy Gift Card');
  });

  it('gives a brand the same colour the browser derives for it', async () => {
    provider.products = [product({ keyword: 'google-play' })];
    await registry.syncFromCatalogue();

    const brand = await registry.bySlug('google-play');
    // Hand-derived from web/src/features/store/brand-assets.ts's own
    // hashKeyword/PALETTE formula, independently of the ported copy under
    // test: hash('google-play') = 381007288, % 10 = 8, PALETTE[8] = '#64748B'.
    expect(brand?.colour).toBe('#64748B');
  });
});

describe('setLowStockThreshold', () => {
  it('bounds the low-stock threshold to 0..10000', async () => {
    provider.products = [product({ keyword: 'google-play' })];
    await registry.syncFromCatalogue();

    await expect(
      registry.setLowStockThreshold('google-play', -1),
    ).rejects.toThrow();
    await expect(
      registry.setLowStockThreshold('google-play', 10_001),
    ).rejects.toThrow();

    const atLowerBound = await registry.setLowStockThreshold('google-play', 0);
    expect(atLowerBound.lowStockThreshold).toBe(0);

    const atUpperBound = await registry.setLowStockThreshold(
      'google-play',
      10_000,
    );
    expect(atUpperBound.lowStockThreshold).toBe(10_000);
  });
});
