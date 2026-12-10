import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { EmailOtpService } from '../auth/v1/email-otp.service';
import { SessionService } from '../auth/v1/session.service';
import { CapabilityService } from '../capability/capability.service';
import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import { fixedSettings } from '../settings/platform-settings';
import { V1Service } from '../v1/v1.service';
import { CatalogueService } from './catalogue.service';
import type {
  Catalogue,
  FulfilmentProvider,
  PackForOrder,
  ProviderOrder,
} from './fulfilment.port';
import { PurchaseService, publicGiftCardOrder } from './purchase.service';

/**
 * One pack, with the figures Task 8's settlement split is pinned to:
 * 858.06 / 104.30 truncates to 8.226845637583892617 USDT, and
 * 849.56 / 104.30 truncates to 8.145349952061361457 — the EXTERNAL leg.
 * The REVENUE leg is the subtraction of those two, never a third division.
 */
const PACK: PackForOrder = {
  packId: 1,
  label: '₹900',
  faceValueInr: '900.00',
  priceInr: '858.06',
  inStock: true,
  productId: 1,
  productName: 'Flipkart Gift Card',
  costInr: '849.56',
};

const RATE = '104.30';
const USDT_AMOUNT = '8.226845637583892617';
const PROVIDER_COST = '849.56';

class StubProvider implements FulfilmentProvider {
  reachable = true;

  catalogue(): Promise<Catalogue> {
    if (!this.reachable) {
      return Promise.reject(new Error('the provider deployment is gone'));
    }
    return Promise.resolve({
      products: [
        {
          productId: PACK.productId,
          keyword: 'flipkart',
          name: PACK.productName,
          category: 'Shopping',
          requiresUid: false,
          uidLabel: null,
          packs: [
            {
              packId: PACK.packId,
              label: PACK.label,
              faceValueInr: PACK.faceValueInr,
              priceInr: PACK.priceInr,
              inStock: PACK.inStock,
            },
          ],
        },
      ],
      isStale: false,
      syncedAt: new Date(),
    });
  }

  packForOrder(packId: number): Promise<PackForOrder | null> {
    return Promise.resolve(packId === PACK.packId ? PACK : null);
  }

  createOrder(): Promise<ProviderOrder> {
    return Promise.reject(new Error('task 7 never places the provider order'));
  }

  readOrder(): Promise<ProviderOrder> {
    return Promise.reject(new Error('task 7 never reads the provider order'));
  }
}

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let provider: StubProvider;
let catalogue: CatalogueService;
let rateProvider: MockRateProvider;
let rates: RateService;
let purchase: PurchaseService;
let userId: string;
let accountId: string;
let strangerId: string;

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  balances = new BalanceService(t.db);
  posting = new PostingService(t.db, accounts, balances);
  capabilities = new CapabilityService(t.db);
}, 30000);

function build(overrides: Record<string, string | number> = {}) {
  const settings = fixedSettings(overrides);
  provider = new StubProvider();
  catalogue = new CatalogueService(provider);
  rateProvider = new MockRateProvider();
  rateProvider.next(RATE);
  rates = new RateService(rateProvider, settings);
  purchase = new PurchaseService(
    t.db,
    catalogue,
    rates,
    capabilities,
    posting,
    accounts,
    new AuditService(t.db),
    settings,
  );
}

beforeEach(async () => {
  await t.reset();
  await t.pool.query(
    `INSERT INTO asset (symbol, name, decimals, kind)
     VALUES ('USDT', 'Tether USD', 18, 'CRYPTO')`,
  );

  build();

  userId = await seedUser(t.pool, 'shopper@example.test');
  strangerId = await seedUser(t.pool, 'stranger@example.test');
  accountId = await accounts.ensureAccount(userId, 'USDT');
  await capabilities.grant(userId, 'GIFT_CARD', {
    actorId: null,
    reason: 'customer onboarding',
  });
  await fund('100');
});

afterAll(async () => {
  await t.close();
});

async function fund(amount: string) {
  await posting.post({
    idempotencyKey: `fund-${amount}`,
    memo: 'opening balance',
    lines: [
      {
        accountId,
        accountType: 'AVAILABLE',
        direction: 'CREDIT',
        amount,
        assetSymbol: 'USDT',
      },
      {
        accountType: 'EXTERNAL',
        direction: 'DEBIT',
        amount,
        assetSymbol: 'USDT',
      },
    ],
  });
}

function base(over: Partial<Parameters<PurchaseService['buy']>[0]> = {}) {
  return {
    userId,
    packId: PACK.packId,
    shownPriceInr: PACK.priceInr,
    shownUsdt: USDT_AMOUNT,
    idempotencyKey: 'k1',
    ...over,
  };
}

async function countOrders(): Promise<number> {
  const res = await t.pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM gift_card_order`,
  );
  return Number(res.rows[0].n);
}

describe('the purchase moves money (PRD §5)', () => {
  it('debits AVAILABLE into LOCKED and nothing else', async () => {
    const o = await purchase.buy(base());

    expect(o.status).toBe('PENDING');
    expect(o.usdtAmount).toBe(USDT_AMOUNT);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '91.773154362416107383',
      LOCKED: USDT_AMOUNT,
      BONDED: '0.000000000000000000',
      PENDING: '0.000000000000000000',
    });
  });

  it('freezes the rate on the order row', async () => {
    const o = await purchase.buy(base());

    // The rate the debit was computed at, not whatever the feed says when
    // settlement runs. Task 8 refunds this exact figure on FAILED.
    expect(o.rateInr).toBe('104.30');

    rateProvider.next('109.00');
    const again = await purchase.buy(
      base({
        idempotencyKey: 'k2',
        shownUsdt: '7.872110091743119266', // 858.06 / 109.00
      }),
    );
    expect(again.rateInr).toBe('109.00');
    expect(again.usdtAmount).toBe('7.872110091743119266');

    const reread = await t.pool.query<{ rate_inr: string }>(
      `SELECT rate_inr FROM gift_card_order WHERE id = $1`,
      [o.id],
    );
    expect(reread.rows[0].rate_inr).toBe('104.30');
  });

  it('stores what the card cost us, because the settlement split needs it', async () => {
    const o = await purchase.buy(base());

    expect(o.providerCostInr).toBe(PROVIDER_COST);
    expect(o.priceInr).toBe('858.06');
    expect(o.faceValueInr).toBe('900.00');
  });

  it('records the pack identity the settlement memo and the screen both need', async () => {
    const o = await purchase.buy(base());

    expect(o.productId).toBe(PACK.productId);
    expect(o.productName).toBe(PACK.productName);
    expect(o.packId).toBe(PACK.packId);
    expect(o.packLabel).toBe(PACK.label);
    expect(o.source).toBe('PROVIDER');
    expect(o.providerOrderId).toBeNull();
    expect(o.secretCiphertext).toBeNull();
    expect(o.secretKeyId).toBeNull();
  });

  it('locks nothing when the order row cannot be written', async () => {
    // The journal is posted before the row is inserted, so the dangerous
    // case is a posting that commits against an order that never existed:
    // money locked with nothing to settle it and nothing to release it.
    // A trigger makes the insert fail for real, in the database, after the
    // journal has already been written inside the same transaction.
    await t.pool.query(`
      CREATE OR REPLACE FUNCTION fail_gift_card_insert() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'injected insert failure'; END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER fail_gift_card_insert_trigger
        BEFORE INSERT ON gift_card_order
        FOR EACH ROW EXECUTE FUNCTION fail_gift_card_insert();
    `);

    try {
      await expect(purchase.buy(base())).rejects.toThrow();
    } finally {
      await t.pool.query(
        `DROP TRIGGER fail_gift_card_insert_trigger ON gift_card_order`,
      );
    }

    await expect(countOrders()).resolves.toBe(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
      LOCKED: '0.000000000000000000',
    });
    const journals = await t.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ledger_transaction WHERE idempotency = 'giftcard:k1'`,
    );
    expect(Number(journals.rows[0].n)).toBe(0);
  });

  it('refuses a purchase the balance cannot cover, writing no order', async () => {
    await capabilities.grant(strangerId, 'GIFT_CARD', {
      actorId: null,
      reason: 'customer onboarding',
    });

    await expect(
      purchase.buy(base({ userId: strangerId, idempotencyKey: 'broke' })),
    ).rejects.toThrow(/insufficient/i);
    await expect(countOrders()).resolves.toBe(0);
  });
});

describe('the price echo', () => {
  it('refuses when the rupee price the customer saw has changed', async () => {
    await expect(
      purchase.buy(base({ shownPriceInr: '820.00' })),
    ).rejects.toThrow(/price/i);
    await expect(countOrders()).resolves.toBe(0);
  });

  it('refuses when the USDT figure drifted past the tolerance', async () => {
    // 8.30 against 8.2268… is ~89 bps of drift; the tolerance is 50.
    await expect(
      purchase.buy(base({ shownUsdt: '8.300000000000000000' })),
    ).rejects.toThrow(/USDT/i);
    await expect(countOrders()).resolves.toBe(0);
  });

  it('accepts a USDT figure inside the tolerance', async () => {
    // ~10 bps: the rate ticked between the screen rendering and the tap.
    const o = await purchase.buy(base({ shownUsdt: '8.235000000000000000' }));

    // Debited at the figure computed now, never at the stale one shown.
    expect(o.usdtAmount).toBe(USDT_AMOUNT);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });
});

describe('the gates', () => {
  it('refuses without the GIFT_CARD capability', async () => {
    await expect(
      purchase.buy(base({ userId: strangerId, idempotencyKey: 'nocap' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(countOrders()).resolves.toBe(0);
  });

  it('refuses an empty Idempotency-Key', async () => {
    await expect(
      purchase.buy(base({ idempotencyKey: '  ' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(countOrders()).resolves.toBe(0);
  });

  it('refuses when the provider is UNREACHABLE', async () => {
    provider.reachable = false;

    await expect(purchase.buy(base())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(countOrders()).resolves.toBe(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: '0.000000000000000000',
    });
  });

  it('refuses a pack the provider does not sell', async () => {
    await expect(purchase.buy(base({ packId: 4242 }))).rejects.toThrow();
    await expect(countOrders()).resolves.toBe(0);
  });

  it('fails closed when pricing is unavailable, writing no order and moving no money', async () => {
    rates.quote = jest
      .fn()
      .mockRejectedValue(new ServiceUnavailableException('no feed'));

    await expect(purchase.buy(base())).rejects.toThrow();
    await expect(countOrders()).resolves.toBe(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: '0.000000000000000000',
      AVAILABLE: '100.000000000000000000',
    });
  });
});

describe('idempotency', () => {
  it('returns the first order when the same Idempotency-Key arrives twice', async () => {
    const a = await purchase.buy(base({ idempotencyKey: 'same' }));
    const b = await purchase.buy(base({ idempotencyKey: 'same' }));

    expect(b.id).toBe(a.id);
    await expect(countOrders()).resolves.toBe(1);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });

  it('replays before the capability check, so a retry is not refused for a reason the first attempt consumed', async () => {
    const a = await purchase.buy(base({ idempotencyKey: 'revoked' }));
    await capabilities.deny(userId, 'GIFT_CARD', {
      actorId: null,
      reason: 'risk hold after the first attempt',
    });

    const b = await purchase.buy(base({ idempotencyKey: 'revoked' }));
    expect(b.id).toBe(a.id);
  });

  it('refuses to hand someone else’s order back on a guessed key', async () => {
    await purchase.buy(base({ idempotencyKey: 'guessed' }));
    await capabilities.grant(strangerId, 'GIFT_CARD', {
      actorId: null,
      reason: 'customer onboarding',
    });

    await expect(
      purchase.buy(base({ userId: strangerId, idempotencyKey: 'guessed' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('debits once when two concurrent buys share an Idempotency-Key', async () => {
    const settled = await Promise.allSettled([
      purchase.buy(base({ idempotencyKey: 'race' })),
      purchase.buy(base({ idempotencyKey: 'race' })),
    ]);

    // The unique index on `idempotency` arbitrates and the loser's whole
    // transaction — journal included — rolls back; the loser then reads the
    // committed winner back, so both callers see one order, not an error.
    const ids = settled.map((r) =>
      r.status === 'fulfilled' ? r.value.id : `rejected: ${String(r.reason)}`,
    );
    expect(new Set(ids).size).toBe(1);
    await expect(countOrders()).resolves.toBe(1);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
      AVAILABLE: '91.773154362416107383',
    });
  });
});

describe('the cost never crosses the boundary', () => {
  it('leaves providerCostInr out of the browser-facing projection', async () => {
    const o = await purchase.buy(base());
    const published = publicGiftCardOrder(o);

    expect(o.providerCostInr).toBe(PROVIDER_COST);
    expect(JSON.stringify(published)).not.toContain(PROVIDER_COST);
    expect(Object.keys(published)).not.toContain('providerCostInr');
  });

  it('keeps the cost out of the ledger memo and the audit trail', async () => {
    const o = await purchase.buy(base());

    const memos = await t.pool.query<{ memo: string }>(
      `SELECT memo FROM ledger_transaction WHERE idempotency = 'giftcard:k1'`,
    );
    expect(memos.rows[0].memo).not.toContain(PROVIDER_COST);

    const audit = await t.pool.query<{ new_value: unknown }>(
      `SELECT new_value FROM audit_log WHERE entity = 'gift_card_order' AND entity_id = $1`,
      [o.id],
    );
    expect(audit.rowCount).toBe(1);
    expect(JSON.stringify(audit.rows[0].new_value)).not.toContain(
      PROVIDER_COST,
    );
  });
});

/**
 * Carried from Task 1's review: nothing anywhere asserted that the seed and
 * the migration actually hand CUSTOMER the grant this service reads, nor
 * that the staff roles stay clear of it. A grant that quietly vanishes from
 * `V1Service.seed()` would leave every e2e suite — which TRUNCATEs
 * `role_capability` and rebuilds from the seed — buying nothing at all.
 */
describe('the GIFT_CARD grant (PRD §9.3)', () => {
  async function runSeed() {
    const v1 = new V1Service(
      t.db,
      accounts,
      balances,
      capabilities,
      new SessionService(t.db),
      new AuditService(t.db),
      new EmailOtpService(t.db),
    );
    await v1.seed();
  }

  async function grantsFor(role: string): Promise<string[]> {
    const res = await t.pool.query<{ capability: string }>(
      `SELECT capability FROM role_capability WHERE role = $1`,
      [role],
    );
    return res.rows.map((r) => r.capability);
  }

  it('grants GIFT_CARD to CUSTOMER', async () => {
    await runSeed();
    expect(await grantsFor('CUSTOMER')).toContain('GIFT_CARD');
  });

  it('grants the store to no staff role', async () => {
    await runSeed();
    for (const role of ['SUPPORT', 'SUPER_ADMIN', 'MERCHANT']) {
      const grants = await grantsFor(role);
      expect(grants).not.toContain('GIFT_CARD');
      expect(grants).not.toContain('UTILITY');
    }
  });

  it('grants UTILITY to nobody, because recharge does not exist yet', async () => {
    await runSeed();
    const res = await t.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM role_capability WHERE capability = 'UTILITY'`,
    );
    expect(Number(res.rows[0].n)).toBe(0);
  });
});
