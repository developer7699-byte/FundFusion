import { BadRequestException, ConflictException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import * as schema from '../db/schema';
import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { NotificationService } from '../notifications/notification.service';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import { fixedSettings } from '../settings/platform-settings';
import { BrandRegistryService } from './brand-registry.service';
import { CatalogueService } from './catalogue.service';
import { CodeFingerprint } from './code-fingerprint';
import type {
  Catalogue,
  FulfilmentProvider,
  PackForOrder,
  ProviderOrder,
} from './fulfilment.port';
import { PurchaseService } from './purchase.service';
import { ReplacementService } from './replacement.service';
import { SecretBox } from './secret-box';
import { StorefrontService } from './storefront.service';
import { VaultService } from './vault.service';

/**
 * Rule 21: the voucher we sold does not work.
 *
 * Real PostgreSQL — the interesting assertions are "no journal was written"
 * and "the refund was a journal rather than an edit", neither of which a
 * mock can be trusted about.
 */

const SECRET_KEY = `k1:${Buffer.alloc(32, 7).toString('base64')}`;
const FINGERPRINT_KEY = Buffer.alloc(32, 9).toString('base64');
const RATE = '100.00';

const PACK = {
  packId: 1,
  productId: 11,
  productName: 'Amazon Gift Card',
  keyword: 'amazon',
  label: '₹500',
  faceValueInr: '500.00',
  priceInr: '495.00',
  costInr: '470.00',
  inStock: true,
  requiresUid: false,
  uidLabel: null,
};

class StubProvider implements FulfilmentProvider {
  catalogue(): Promise<Catalogue> {
    return Promise.resolve({
      products: [
        {
          productId: PACK.productId,
          keyword: PACK.keyword,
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
              inStock: true,
            },
          ],
        },
      ],
      isStale: false,
      syncedAt: new Date(),
    });
  }
  packForOrder(): Promise<PackForOrder | null> {
    return Promise.resolve(PACK);
  }
  createOrder(): Promise<ProviderOrder> {
    return Promise.resolve({
      providerOrderId: 'p1',
      state: 'PENDING',
      deliveryType: null,
      code: null,
      pin: null,
      errorCode: null,
    });
  }
  readOrder(): Promise<ProviderOrder> {
    return Promise.resolve({
      providerOrderId: 'p1',
      state: 'PENDING',
      deliveryType: null,
      code: null,
      pin: null,
      errorCode: null,
    });
  }
}

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let vault: VaultService;
let purchase: PurchaseService;
let replacements: ReplacementService;
let buyerId: string;
let buyerAccount: string;
let adminId: string;
let operatorId: string;

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  balances = new BalanceService(t.db);
  posting = new PostingService(t.db, accounts, balances);
  capabilities = new CapabilityService(t.db);
}, 30000);

beforeEach(async () => {
  await t.reset();
  await t.pool.query(
    'TRUNCATE TABLE store_brand, vault_card, gift_card_sourcing RESTART IDENTITY CASCADE',
  );
  await t.pool.query(
    `INSERT INTO asset (symbol, name, decimals, kind)
     VALUES ('USDT', 'Tether USD', 18, 'CRYPTO')`,
  );

  const settings = fixedSettings({ 'giftcard.markupBps': 0 });
  const rateProvider = new MockRateProvider();
  rateProvider.next(RATE);
  const rates = new RateService(rateProvider, settings);
  const provider = new StubProvider();
  const catalogue = new CatalogueService(provider, rates, settings);
  const registry = new BrandRegistryService(t.db, provider);
  await registry.syncFromCatalogue();

  vault = new VaultService(
    t.db,
    registry,
    catalogue,
    new SecretBox(SECRET_KEY),
    new CodeFingerprint(FINGERPRINT_KEY),
    new AuditService(t.db),
    settings,
  );
  purchase = new PurchaseService(
    t.db,
    new StorefrontService(catalogue, vault),
    vault,
    rates,
    capabilities,
    posting,
    accounts,
    new AuditService(t.db),
    new NotificationService(t.db),
    settings,
  );
  replacements = new ReplacementService(
    t.db,
    vault,
    posting,
    new AuditService(t.db),
    new NotificationService(t.db),
  );

  buyerId = await seedUser(t.pool, 'shopper@example.test');
  adminId = await seedUser(t.pool, 'admin@example.test');
  operatorId = await seedUser(t.pool, 'operator@example.test');
  buyerAccount = await accounts.ensureAccount(buyerId, 'USDT');
  await capabilities.grant(buyerId, 'GIFT_CARD', {
    actorId: null,
    reason: 'customer onboarding',
  });
  await posting.post({
    idempotencyKey: 'opening',
    memo: 'opening balance',
    lines: [
      {
        accountId: buyerAccount,
        accountType: 'AVAILABLE',
        direction: 'CREDIT',
        amount: '100',
        assetSymbol: 'USDT',
      },
      {
        accountType: 'EXTERNAL',
        direction: 'DEBIT',
        amount: '100',
        assetSymbol: 'USDT',
      },
    ],
  });
});

afterAll(async () => {
  await t.close();
});

/** Loads `codes` into the vault and sells one of them. */
async function soldVaultOrder(codes = 'DEAD1\nSPARE1'): Promise<string> {
  await vault.loadBatch({
    brandSlug: 'amazon',
    faceValueInr: '500.00',
    costInr: '450.00',
    priceInr: '480.00',
    codes,
    actorId: operatorId,
  });
  const order = await purchase.buy({
    userId: buyerId,
    optionId: 'amazon:500.00',
    shownPriceInr: '480.00',
    shownUsdt: '4.800000000000000000',
    idempotencyKey: 'k1',
  });
  return order.id;
}

async function journalCount(): Promise<number> {
  const res = await t.pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM ledger_transaction WHERE memo LIKE 'gift card%'`,
  );
  return Number(res.rows[0].n);
}

async function openCode(orderId: string): Promise<string> {
  const [row] = await t.db
    .select()
    .from(schema.giftCardOrder)
    .where(eq(schema.giftCardOrder.id, orderId));
  const opened = JSON.parse(
    new SecretBox(SECRET_KEY).open({
      ciphertext: row.secretCiphertext!,
      nonce: row.secretNonce!,
      tag: row.secretTag!,
      keyId: row.secretKeyId!,
    }),
  ) as { code: string };
  return opened.code;
}

describe('replacing from stock', () => {
  it('voids the dead card, delivers the next one, and moves no money', async () => {
    const orderId = await soldVaultOrder();
    const before = await journalCount();

    const outcome = await replacements.replace(
      orderId,
      adminId,
      'customer reports the code was already redeemed',
    );

    expect(outcome.kind).toBe('REPLACED');
    // The customer already paid for exactly what they are finally getting.
    expect(await journalCount()).toBe(before);

    const cards = await t.pool.query<{ status: string }>(
      `SELECT status FROM vault_card ORDER BY status`,
    );
    expect(cards.rows.map((r) => r.status)).toEqual(['SOLD', 'VOIDED']);
  });

  it('leaves the customer revealing the new code on the same order', async () => {
    const orderId = await soldVaultOrder();
    const dead = await openCode(orderId);

    await replacements.replace(orderId, adminId, 'dead code');

    const fresh = await openCode(orderId);
    expect(fresh).not.toBe(dead);
    expect(['DEAD1', 'SPARE1']).toContain(fresh);
  });

  it('writes an audit row naming the dead card and its replacement', async () => {
    const orderId = await soldVaultOrder();

    await replacements.replace(orderId, adminId, 'already redeemed');

    const res = await t.pool.query<{ actor_id: string; new_value: unknown }>(
      `SELECT actor_id, new_value FROM audit_log
        WHERE action = 'GIFT_CARD_REPLACEMENT' AND entity_id = $1`,
      [orderId],
    );
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].actor_id).toBe(adminId);
    expect(res.rows[0].new_value).toMatchObject({
      deadCardId: expect.any(String) as unknown,
      replacementCardId: expect.any(String) as unknown,
    });
  });
});

describe('with nothing left to give', () => {
  it('refunds the exact USDT the customer paid, at the frozen rate', async () => {
    // One card loaded, so there is no spare.
    const orderId = await soldVaultOrder('DEAD1');

    const outcome = await replacements.replace(orderId, adminId, 'dead code');

    expect(outcome).toEqual({
      kind: 'REFUNDED',
      usdtAmount: '4.800000000000000000',
      rateInr: RATE,
    });
    // Rule 21: the figure is read off the order, never re-quoted at
    // whatever the rate happens to be now.
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
    });
  });

  it('posts the refund as a compensating journal, never as an edit', async () => {
    const orderId = await soldVaultOrder('DEAD1');
    const before = await journalCount();

    await replacements.replace(orderId, adminId, 'dead code');

    expect(await journalCount()).toBe(before + 1);
    const legs = await t.pool.query<{
      account_type: string;
      direction: string;
    }>(
      `SELECT e.account_type, e.direction FROM ledger_entry e
         JOIN ledger_transaction x ON x.id = e.transaction_id
        WHERE x.memo LIKE 'gift card replacement refund%'
        ORDER BY e.account_type`,
    );
    // The exact reverse of what the vault sale posted.
    expect(legs.rows).toEqual([
      { account_type: 'AVAILABLE', direction: 'CREDIT' },
      { account_type: 'REVENUE', direction: 'DEBIT' },
    ]);
  });

  it('marks the order FAILED with a code support can read', async () => {
    const orderId = await soldVaultOrder('DEAD1');

    await replacements.replace(orderId, adminId, 'dead code');

    const [row] = await t.db
      .select()
      .from(schema.giftCardOrder)
      .where(eq(schema.giftCardOrder.id, orderId));
    expect(row.status).toBe('FAILED');
    expect(row.errorCode).toBe('DEAD_CODE_NO_REPLACEMENT');
  });
});

describe('what it refuses', () => {
  it('refuses a blank reason', async () => {
    const orderId = await soldVaultOrder();

    await expect(replacements.replace(orderId, adminId, '   ')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('refuses an order that is not COMPLETED', async () => {
    const orderId = await soldVaultOrder();
    await t.pool.query(
      `UPDATE gift_card_order SET status = 'PENDING' WHERE id = $1`,
      [orderId],
    );

    await expect(
      replacements.replace(orderId, adminId, 'dead code'),
    ).rejects.toThrow(ConflictException);
  });

  it('refuses a provider order', async () => {
    const orderId = await soldVaultOrder();
    await t.pool.query(
      `UPDATE gift_card_order SET source = 'PROVIDER' WHERE id = $1`,
      [orderId],
    );

    await expect(
      replacements.replace(orderId, adminId, 'dead code'),
    ).rejects.toThrow(/provider/i);
  });

  it('refuses a merchant-sourced order, which has its own path', async () => {
    // Tier 3 credited the desk, not REVENUE, so this route's compensating
    // journal would be the wrong one. A dead sourced code comes out of the
    // desk's bond instead.
    const orderId = await soldVaultOrder();
    await t.pool.query(
      `UPDATE gift_card_order SET source = 'MERCHANT' WHERE id = $1`,
      [orderId],
    );

    await expect(
      replacements.replace(orderId, adminId, 'dead code'),
    ).rejects.toThrow(/bond/i);
  });
});
