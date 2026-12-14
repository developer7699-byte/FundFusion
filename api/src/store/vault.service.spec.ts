import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import { fixedSettings } from '../settings/platform-settings';
import { BrandRegistryService, type BrandRow } from './brand-registry.service';
import { CatalogueService } from './catalogue.service';
import { CodeFingerprint } from './code-fingerprint';
import type {
  Catalogue,
  FulfilmentProvider,
  PackForOrder,
  Product,
  ProviderOrder,
} from './fulfilment.port';
import { SecretBox } from './secret-box';
import { VaultService, type LoadBatchInput } from './vault.service';

/** A provider whose catalogue the test controls call by call. */
class StubProvider implements FulfilmentProvider {
  products: Product[] = [];
  /** How many times `catalogue()` was actually called — the once-per-batch check. */
  catalogueCalls = 0;

  catalogue(): Promise<Catalogue> {
    this.catalogueCalls += 1;
    return Promise.resolve({
      products: this.products,
      isStale: false,
      syncedAt: new Date(),
    });
  }

  packForOrder(): Promise<PackForOrder | null> {
    throw new Error('not used by VaultService');
  }

  createOrder(): Promise<ProviderOrder> {
    throw new Error('not used by VaultService');
  }

  readOrder(): Promise<ProviderOrder> {
    throw new Error('not used by VaultService');
  }
}

/** 32 bytes, base64 — distinct from secret-box.spec.ts's and code-fingerprint.spec.ts's fixtures. */
const SECRET_KEY = `k1:${Buffer.alloc(32, 7).toString('base64')}`;
const FINGERPRINT_KEY = Buffer.alloc(32, 9).toString('base64');

let t: TestDb;
let provider: StubProvider;
let catalogue: CatalogueService;
let registry: BrandRegistryService;
let audit: AuditService;
let vault: VaultService;
let actorId: string;

beforeAll(() => {
  t = makeTestDb();
}, 30000);

function build() {
  provider = new StubProvider();
  const settings = fixedSettings({ 'giftcard.markupBps': 0 });
  const rateProvider = new MockRateProvider();
  const rates = new RateService(rateProvider, settings);
  catalogue = new CatalogueService(provider, rates, settings);
  registry = new BrandRegistryService(t.db, provider);
  audit = new AuditService(t.db);
  vault = new VaultService(
    t.db,
    registry,
    catalogue,
    new SecretBox(SECRET_KEY),
    new CodeFingerprint(FINGERPRINT_KEY),
    audit,
  );
}

beforeEach(async () => {
  await t.reset();
  // store_brand and vault_card sit outside reset()'s list — see the note in
  // brand-registry.service.spec.ts. Listed together so either table's rows
  // are gone regardless of which one Postgres decides to cascade from.
  await t.pool.query(
    'TRUNCATE TABLE store_brand, vault_card RESTART IDENTITY CASCADE',
  );
  build();
  actorId = await seedUser(t.pool, 'operator@example.test');
});

afterAll(async () => {
  await t.close();
});

/** A brand the provider also carries, with one pack at ₹500 priced at ₹480. */
async function seedBrandWithProviderPack(): Promise<BrandRow> {
  provider.products = [
    {
      productId: 7,
      keyword: 'amazon',
      name: 'Amazon Gift Card',
      category: 'Shopping',
      requiresUid: false,
      uidLabel: null,
      packs: [
        {
          packId: 1,
          label: '₹500',
          faceValueInr: '500.00',
          priceInr: '480.00',
          inStock: true,
        },
      ],
    },
  ];
  await registry.syncFromCatalogue();
  provider.catalogueCalls = 0; // only the loadBatch call(s) under test should count
  return (await registry.bySlug('amazon'))!;
}

/** A brand the provider has never carried — created directly, the way the loader would. */
async function seedVaultOnlyBrand(): Promise<BrandRow> {
  return registry.createVaultOnly('own-stock', 'Own Stock Brand', 'Vault');
}

function baseInput(overrides: Partial<LoadBatchInput> = {}): LoadBatchInput {
  return {
    brandSlug: 'own-stock',
    faceValueInr: '500.00',
    costInr: '470.00',
    codes: 'CODE1\nCODE2\nCODE3',
    actorId,
    ...overrides,
  };
}

async function vaultCardRows() {
  const res = await t.pool.query(
    'SELECT * FROM vault_card ORDER BY created_at ASC',
  );
  return res.rows as Array<{
    face_value_inr: string;
    price_inr: string;
    cost_inr: string;
    secret_ciphertext: string;
    secret_nonce: string;
    secret_tag: string;
    secret_key_id: string;
    fingerprint: string;
    expires_at: Date | null;
    batch_id: string;
  }>;
}

async function auditRows(entityId: string) {
  const res = await t.pool.query(
    `SELECT * FROM audit_log WHERE entity = 'vault_card_batch' AND entity_id = $1`,
    [entityId],
  );
  return res.rows as Array<{
    actor_id: string;
    reason: string;
    new_value: unknown;
  }>;
}

/** The id of the one card loaded under this code — found by its fingerprint
 * rather than assuming row order, so it works inside a multi-line batch. */
async function cardId(code: string): Promise<string> {
  const fp = new CodeFingerprint(FINGERPRINT_KEY);
  const res = await t.pool.query(
    `SELECT id FROM vault_card WHERE fingerprint = $1`,
    [fp.of(code)],
  );
  return (res.rows[0] as { id: string }).id;
}

async function cardRow(id: string) {
  const res = await t.pool.query('SELECT * FROM vault_card WHERE id = $1', [
    id,
  ]);
  return res.rows[0] as {
    status: string;
    exposed_at: Date | null;
    voided_at: Date | null;
    void_reason: string | null;
  };
}

async function entityAuditRows(entityId: string, action: string) {
  const res = await t.pool.query(
    `SELECT * FROM audit_log WHERE entity = 'vault_card' AND entity_id = $1 AND action = $2`,
    [entityId, action],
  );
  return res.rows as Array<{
    actor_id: string;
    reason: string;
    new_value: unknown;
  }>;
}

describe('loadBatch', () => {
  it('loads one card per pasted line, sealed, never in plaintext', async () => {
    await seedVaultOnlyBrand();
    const report = await vault.loadBatch(baseInput());

    expect(report.loaded).toBe(3);
    expect(report.rejected).toEqual([]);

    const rows = await vaultCardRows();
    expect(rows).toHaveLength(3);

    const fp = new CodeFingerprint(FINGERPRINT_KEY);
    const box = new SecretBox(SECRET_KEY);
    const codes = ['CODE1', 'CODE2', 'CODE3'];
    for (const [i, row] of rows.entries()) {
      expect(row.secret_ciphertext).not.toContain(codes[i]);
      expect(row.fingerprint).toBe(fp.of(codes[i]));
      const opened = JSON.parse(
        box.open({
          ciphertext: row.secret_ciphertext,
          nonce: row.secret_nonce,
          tag: row.secret_tag,
          keyId: row.secret_key_id,
        }),
      ) as { code: string; pin: string | null };
      expect(opened).toEqual({ code: codes[i], pin: null });
    }
  });

  it('seals each code under the current key id', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput());

    const rows = await vaultCardRows();
    for (const row of rows) {
      expect(row.secret_key_id).toBe('k1');
    }
  });

  it('rejects a code already in the vault and loads the rest', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'AAA1\nBBB2\nCCC3' }));

    const report = await vault.loadBatch(
      baseInput({ codes: 'DDD4\nBBB2\nEEE5' }),
    );

    expect(report.loaded).toBe(2);
    expect(report.rejected).toHaveLength(1);
    expect(report.rejected[0]?.line).toBe(2);
    expect(report.rejected[0]?.reason).toContain('already in the vault');

    const rows = await vaultCardRows();
    expect(rows).toHaveLength(5); // 3 from the first batch, 2 from the second
  });

  it('rejects the same paste submitted twice, loading nothing the second time', async () => {
    await seedVaultOnlyBrand();
    const input = baseInput({ codes: 'SAME1\nSAME2\nSAME3' });

    const first = await vault.loadBatch(input);
    expect(first.loaded).toBe(3);
    expect(first.rejected).toEqual([]);

    const second = await vault.loadBatch(input);
    expect(second.loaded).toBe(0);
    expect(second.rejected).toHaveLength(3);
    for (const r of second.rejected) {
      expect(r.reason).toContain('already in the vault');
    }

    const rows = await vaultCardRows();
    expect(rows).toHaveLength(3); // the resubmit added nothing
  });

  it('reports each rejected line by its line number and reason', async () => {
    await seedVaultOnlyBrand();
    const tooLongPin = 'x'.repeat(65);
    const report = await vault.loadBatch(
      baseInput({
        codes: [
          'GOOD1',
          ',bad',
          `GOOD2,${tooLongPin}`,
          'GOOD2,1234',
          'A,B,C',
        ].join('\n'),
      }),
    );

    expect(report.loaded).toBe(2); // GOOD1, GOOD2
    expect(report.rejected.map((r) => r.line)).toEqual([2, 3, 5]);
    expect(report.rejected[0]?.reason).toContain('blank code');
    expect(report.rejected[1]?.reason).toContain('malformed pin');
    expect(report.rejected[2]?.reason).toContain('more than 2 comma-separated');
  });

  it('accepts a pin with a hyphen or other separator — no shape rule, only a length bound', async () => {
    await seedVaultOnlyBrand();
    const report = await vault.loadBatch(
      baseInput({ codes: 'HYPHENPIN,1234-5678-90' }),
    );

    expect(report.loaded).toBe(1);
    expect(report.rejected).toEqual([]);

    const [row] = await vaultCardRows();
    const box = new SecretBox(SECRET_KEY);
    const opened = JSON.parse(
      box.open({
        ciphertext: row.secret_ciphertext,
        nonce: row.secret_nonce,
        tag: row.secret_tag,
        keyId: row.secret_key_id,
      }),
    ) as { code: string; pin: string | null };
    expect(opened.pin).toBe('1234-5678-90');
  });

  it('ignores a single trailing newline rather than reporting a spurious blank line', async () => {
    await seedVaultOnlyBrand();
    const report = await vault.loadBatch(
      baseInput({ codes: 'TRAIL1\nTRAIL2\n' }),
    );

    expect(report.loaded).toBe(2);
    expect(report.rejected).toEqual([]);
  });

  it('resolves a race between two batches naming the same new brand', async () => {
    const settled = await Promise.allSettled([
      vault.loadBatch(
        baseInput({
          brandSlug: 'race-brand',
          brandName: 'Race Brand',
          codes: 'RACE1',
        }),
      ),
      vault.loadBatch(
        baseInput({
          brandSlug: 'race-brand',
          brandName: 'Race Brand',
          codes: 'RACE2',
        }),
      ),
    ]);

    // Neither side of the race should surface as a 500 — the loser catches
    // the unique violation on `store_brand.slug` and reads the winner's row
    // back rather than failing.
    for (const result of settled) {
      expect(result.status).toBe('fulfilled');
    }
    const loadedCounts = settled.map((r) =>
      r.status === 'fulfilled' ? r.value.loaded : -1,
    );
    expect(loadedCounts).toEqual([1, 1]);

    const brandRows = await t.pool.query(
      `SELECT * FROM store_brand WHERE slug = 'race-brand'`,
    );
    expect(brandRows.rows).toHaveLength(1);

    const cardRows = await vaultCardRows();
    expect(cardRows).toHaveLength(2);
  });

  it('defaults the sell price by rule 17 and echoes it', async () => {
    await seedBrandWithProviderPack();
    const report = await vault.loadBatch(
      baseInput({ brandSlug: 'amazon', codes: 'AMZN1' }),
    );

    expect(report.priceInr).toBe('480.00');
    const [row] = await vaultCardRows();
    expect(row.price_inr).toBe('480.00');
  });

  it('defaults to face value when the provider does not carry the brand at all', async () => {
    await seedVaultOnlyBrand();
    const report = await vault.loadBatch(
      baseInput({ faceValueInr: '500.00', codes: 'OWN1' }),
    );

    expect(report.priceInr).toBe('500.00');
  });

  it('refuses a batch priced above the provider', async () => {
    await seedBrandWithProviderPack();

    await expect(
      vault.loadBatch(
        baseInput({
          brandSlug: 'amazon',
          priceInr: '481.00',
          codes: 'AMZN1',
        }),
      ),
    ).rejects.toThrow(BadRequestException);

    const rows = await vaultCardRows();
    expect(rows).toHaveLength(0);
  });

  it('records what we paid on the row and in no read path', async () => {
    await seedVaultOnlyBrand();
    const report = await vault.loadBatch(
      baseInput({ costInr: '123.45', codes: 'COST1' }),
    );

    const [row] = await vaultCardRows();
    expect(row.cost_inr).toBe('123.45');

    expect(JSON.stringify(report)).not.toContain('123.45');

    const [auditRow] = await auditRows(report.batchId);
    expect(JSON.stringify(auditRow.new_value)).not.toContain('123.45');
  });

  it('writes one audit row for the batch, with no code in it', async () => {
    await seedVaultOnlyBrand();
    const report = await vault.loadBatch(
      baseInput({ codes: 'SECRETCODE1\nSECRETCODE2' }),
    );

    const rows = await auditRows(report.batchId);
    expect(rows).toHaveLength(1);
    expect(rows[0].actor_id).toBe(actorId);

    const serialized = JSON.stringify(rows[0]);
    expect(serialized).not.toContain('SECRETCODE1');
    expect(serialized).not.toContain('SECRETCODE2');
  });

  it('accepts a card with no expiry', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ expiresAt: null, codes: 'NOEXP1' }));

    const [row] = await vaultCardRows();
    expect(row.expires_at).toBeNull();
  });

  it('creates a brand that does not exist yet when a name is supplied', async () => {
    const report = await vault.loadBatch(
      baseInput({
        brandSlug: 'brand-new',
        brandName: 'Brand New Gift Card',
        brandCategory: 'Shopping',
        codes: 'NEWBRAND1',
      }),
    );

    expect(report.loaded).toBe(1);
    const res = await t.pool.query(
      `SELECT * FROM store_brand WHERE slug = 'brand-new'`,
    );
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({
      name: 'Brand New Gift Card',
      category: 'Shopping',
      product_id: null,
    });
  });

  it('refuses a batch naming an unknown brand with no brandName', async () => {
    await expect(
      vault.loadBatch(baseInput({ brandSlug: 'ghost-brand' })),
    ).rejects.toThrow(BadRequestException);

    const rows = await vaultCardRows();
    expect(rows).toHaveLength(0);
  });

  it('reads the provider price once per batch, not once per line', async () => {
    await seedBrandWithProviderPack();
    await vault.loadBatch(
      baseInput({
        brandSlug: 'amazon',
        codes: ['L1', 'L2', 'L3', 'L4', 'L5'].join('\n'),
      }),
    );

    expect(provider.catalogueCalls).toBe(1);
  });

  it('refuses malformed money with a 400, not a RangeError', async () => {
    await seedVaultOnlyBrand();

    await expect(
      vault.loadBatch(baseInput({ faceValueInr: '500.001' })),
    ).rejects.toThrow(BadRequestException);
    await expect(
      vault.loadBatch(baseInput({ costInr: '470.001' })),
    ).rejects.toThrow(BadRequestException);
    await expect(
      vault.loadBatch(baseInput({ priceInr: '470.001' })),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses a malformed priceInr before creating a brand new to the registry', async () => {
    await expect(
      vault.loadBatch(
        baseInput({
          brandSlug: 'never-created',
          brandName: 'Never Created',
          priceInr: '470.001',
        }),
      ),
    ).rejects.toThrow(BadRequestException);

    // The whole point: a batch refused for a bad priceInr must leave no
    // trace at all, not even the brand row `resolveBrand` would otherwise
    // have created on its way to the refusal.
    const res = await t.pool.query(
      `SELECT * FROM store_brand WHERE slug = 'never-created'`,
    );
    expect(res.rows).toHaveLength(0);
  });
});

describe('list', () => {
  it('masks every code in the list', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'MASKMASKMASK1' }));

    const { cards } = await vault.list({ withMoney: false });

    expect(cards).toHaveLength(1);
    expect(cards[0].codeMasked).toMatch(/^MASK-+$/);
    expect(cards[0].codeMasked).not.toBe('MASKMASKMASK1');
    expect(JSON.stringify(cards)).not.toContain('MASKMASKMASK1');
  });

  // Minor 4: `parseLine` enforces no minimum code length, so a short code
  // must never be disclosed in full behind decorative dashes.
  it('never discloses a short code in full behind its own mask', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'AB\nABCD' }));

    const { cards } = await vault.list({ withMoney: false });

    for (const card of cards) {
      expect(card.codeMasked).not.toBe('AB');
      expect(card.codeMasked).not.toBe('ABCD');
      expect(card.codeMasked).toMatch(/-{4,}$/);
    }
    expect(JSON.stringify(cards)).not.toContain('"AB"');
    expect(JSON.stringify(cards)).not.toContain('ABCD-');
  });

  // Review Focus #4: a SUPPORT caller must never see what we paid, what we
  // sell for, or the margin between them.
  it('omits cost, price and margin unless money is asked for', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'MONEY1', costInr: '400.00' }));

    const withoutMoney = await vault.list({ withMoney: false });
    expect(withoutMoney.cards[0]).not.toHaveProperty('costInr');
    expect(withoutMoney.cards[0]).not.toHaveProperty('priceInr');
    expect(withoutMoney.cards[0]).not.toHaveProperty('marginInr');
    expect(withoutMoney.totals).toBeUndefined();
    expect(JSON.stringify(withoutMoney)).not.toContain('400.00');

    const withMoney = await vault.list({ withMoney: true });
    expect(withMoney.cards[0].costInr).toBe('400.00');
    expect(withMoney.cards[0].priceInr).toBeDefined();
    expect(withMoney.cards[0].marginInr).toBeDefined();
    expect(withMoney.totals).toBeDefined();
  });

  it('sums the totals in SQL, as strings', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(
      baseInput({
        codes: 'SUM1\nSUM2',
        costInr: '100.00',
        priceInr: '150.00',
      }),
    );

    const { totals } = await vault.list({ withMoney: true });

    expect(totals).toEqual({
      costInr: '200.00',
      priceInr: '300.00',
      marginInr: '100.00',
    });
  });

  it('hides voided cards from the default list and keeps the row', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'KEEP1\nGONE1' }));
    const goneId = await cardId('GONE1');
    await vault.voidCard(goneId, actorId, 'duplicate paste, pulled by hand');

    const { cards } = await vault.list({ withMoney: false });
    expect(cards.map((c) => c.id)).not.toContain(goneId);
    expect(cards).toHaveLength(1);

    const { cards: withVoided } = await vault.list({
      withMoney: false,
      status: 'VOIDED',
    });
    expect(withVoided.map((c) => c.id)).toContain(goneId);

    // Rule 19: the row is never physically removed.
    const row = await cardRow(goneId);
    expect(row).toBeDefined();
    expect(row.status).toBe('VOIDED');
  });
});

describe('voidCard', () => {
  it('voids an unsold card with a reason and an audit row', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'VOID1' }));
    const id = await cardId('VOID1');

    const result = await vault.voidCard(
      id,
      actorId,
      'loader fat-fingered this code',
    );

    expect(result.status).toBe('VOIDED');

    const row = await cardRow(id);
    expect(row.status).toBe('VOIDED');
    expect(row.void_reason).toBe('loader fat-fingered this code');
    expect(row.voided_at).not.toBeNull();

    const rows = await entityAuditRows(id, 'VAULT_CARD_VOID');
    expect(rows).toHaveLength(1);
    expect(rows[0].actor_id).toBe(actorId);
    expect(rows[0].reason).toBe('loader fat-fingered this code');
  });

  it('refuses to void a sold card', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'SOLD1' }));
    const id = await cardId('SOLD1');
    await t.pool.query(`UPDATE vault_card SET status = 'SOLD' WHERE id = $1`, [
      id,
    ]);

    await expect(
      vault.voidCard(id, actorId, 'attempted void of a sold card'),
    ).rejects.toThrow(ConflictException);

    const row = await cardRow(id);
    expect(row.status).toBe('SOLD');
    expect(row.voided_at).toBeNull();
  });

  it('refuses a blank reason without mutating the row', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'BLANKVOID1' }));
    const id = await cardId('BLANKVOID1');

    await expect(vault.voidCard(id, actorId, '   ')).rejects.toThrow(
      BadRequestException,
    );

    const row = await cardRow(id);
    expect(row.status).toBe('AVAILABLE');
  });

  it('answers not found for a card that does not exist', async () => {
    await expect(
      vault.voidCard(
        '00000000-0000-0000-0000-000000000000',
        actorId,
        'no such card',
      ),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('reveal', () => {
  it('reveals an unsold code with a reason, an audit row, and the exposed flag', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'REVEAL1,9999' }));
    const id = await cardId('REVEAL1');

    const opened = await vault.reveal(
      id,
      actorId,
      'checking a code typed wrong on a support ticket',
    );

    expect(opened).toEqual({ code: 'REVEAL1', pin: '9999' });

    const row = await cardRow(id);
    expect(row.exposed_at).not.toBeNull();
    // Rule 16: exposed is a flag, not a block.
    expect(row.status).toBe('AVAILABLE');

    const rows = await entityAuditRows(id, 'VAULT_CARD_REVEAL');
    expect(rows).toHaveLength(1);
    expect(rows[0].actor_id).toBe(actorId);
    const serialized = JSON.stringify(rows[0]);
    expect(serialized).not.toContain('REVEAL1');
    expect(serialized).not.toContain('9999');
  });

  it('refuses a reveal with a blank reason', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'BLANKREVEAL1' }));
    const id = await cardId('BLANKREVEAL1');

    await expect(vault.reveal(id, actorId, '   ')).rejects.toThrow(
      BadRequestException,
    );

    const row = await cardRow(id);
    expect(row.exposed_at).toBeNull();
  });

  it('refuses to reveal a sold card', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'SOLDREVEAL1' }));
    const id = await cardId('SOLDREVEAL1');
    await t.pool.query(`UPDATE vault_card SET status = 'SOLD' WHERE id = $1`, [
      id,
    ]);

    await expect(vault.reveal(id, actorId, 'trying anyway')).rejects.toThrow(
      ConflictException,
    );

    const row = await cardRow(id);
    expect(row.exposed_at).toBeNull();
  });

  it('leaves an exposed card sellable', async () => {
    await seedVaultOnlyBrand();
    await vault.loadBatch(baseInput({ codes: 'SELLABLE1' }));
    const id = await cardId('SELLABLE1');

    await vault.reveal(id, actorId, 'typo check for a support ticket');

    const row = await cardRow(id);
    expect(row.status).toBe('AVAILABLE');

    const { cards } = await vault.list({ withMoney: false });
    expect(cards.find((c) => c.id === id)?.status).toBe('AVAILABLE');
  });

  it('answers not found for a card that does not exist', async () => {
    await expect(
      vault.reveal(
        '00000000-0000-0000-0000-000000000000',
        actorId,
        'no such card',
      ),
    ).rejects.toThrow(NotFoundException);
  });
});
