import { ConflictException } from '@nestjs/common';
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
import { SecretBox } from './secret-box';
import { StorefrontService } from './storefront.service';
import { VaultService } from './vault.service';

/**
 * Decision rule 12: our own stock sells first, and it settles in one journal.
 *
 * Real PostgreSQL throughout — CLAUDE.md money rule 4. The behaviour under
 * test is the claim's row lock and the journal that commits with it, neither
 * of which a mock can have an opinion about.
 */

const SECRET_KEY = `k1:${Buffer.alloc(32, 7).toString('base64')}`;
const FINGERPRINT_KEY = Buffer.alloc(32, 9).toString('base64');
const RATE = '100.00';

/** The provider also carries Amazon at ₹500, dearer than our own stock. */
const PROVIDER_PACK = {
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

const UID_PACK = {
  packId: 5,
  productId: 3,
  productName: 'Free Fire Diamonds',
  keyword: 'free-fire',
  label: '₹100',
  faceValueInr: '100.00',
  priceInr: '99.00',
  costInr: '96.00',
  inStock: true,
  requiresUid: true,
  uidLabel: 'Free Fire Player UID',
};

class StubProvider implements FulfilmentProvider {
  /** Flipped by the test that proves the vault is tried first regardless. */
  amazonInStock = true;

  catalogue(): Promise<Catalogue> {
    return Promise.resolve({
      products: [
        {
          productId: PROVIDER_PACK.productId,
          keyword: PROVIDER_PACK.keyword,
          name: PROVIDER_PACK.productName,
          category: 'Shopping',
          requiresUid: false,
          uidLabel: null,
          packs: [
            {
              packId: PROVIDER_PACK.packId,
              label: PROVIDER_PACK.label,
              faceValueInr: PROVIDER_PACK.faceValueInr,
              priceInr: PROVIDER_PACK.priceInr,
              inStock: this.amazonInStock,
            },
          ],
        },
        {
          productId: UID_PACK.productId,
          keyword: UID_PACK.keyword,
          name: UID_PACK.productName,
          category: 'Gaming',
          requiresUid: true,
          uidLabel: UID_PACK.uidLabel,
          packs: [
            {
              packId: UID_PACK.packId,
              label: UID_PACK.label,
              faceValueInr: UID_PACK.faceValueInr,
              priceInr: UID_PACK.priceInr,
              inStock: true,
            },
          ],
        },
      ],
      isStale: false,
      syncedAt: new Date(),
    });
  }

  packForOrder(packId: number): Promise<PackForOrder | null> {
    if (packId === UID_PACK.packId) return Promise.resolve(UID_PACK);
    if (packId !== PROVIDER_PACK.packId) return Promise.resolve(null);
    return Promise.resolve({
      ...PROVIDER_PACK,
      inStock: this.amazonInStock,
    });
  }

  createOrder(): Promise<ProviderOrder> {
    return Promise.reject(new Error('a vault sale never reaches the provider'));
  }
  readOrder(): Promise<ProviderOrder> {
    return Promise.reject(new Error('a vault sale never reaches the provider'));
  }
}

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let provider: StubProvider;
let vault: VaultService;
let purchase: PurchaseService;
let userId: string;
let accountId: string;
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
    'TRUNCATE TABLE store_brand, vault_card RESTART IDENTITY CASCADE',
  );
  await t.pool.query(
    `INSERT INTO asset (symbol, name, decimals, kind)
     VALUES ('USDT', 'Tether USD', 18, 'CRYPTO')`,
  );

  const settings = fixedSettings({ 'giftcard.markupBps': 0 });
  const rateProvider = new MockRateProvider();
  rateProvider.next(RATE);
  const rates = new RateService(rateProvider, settings);

  provider = new StubProvider();
  const catalogue = new CatalogueService(provider, rates, settings);
  const registry = new BrandRegistryService(t.db, provider);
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

  await registry.syncFromCatalogue();

  userId = await seedUser(t.pool, 'shopper@example.test');
  operatorId = await seedUser(t.pool, 'operator@example.test');
  accountId = await accounts.ensureAccount(userId, 'USDT');
  await capabilities.grant(userId, 'GIFT_CARD', {
    actorId: null,
    reason: 'customer onboarding',
  });
  await posting.post({
    idempotencyKey: 'opening',
    memo: 'opening balance',
    lines: [
      {
        accountId,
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

/** Our own Amazon ₹500 stock, priced below the provider's ₹495. */
async function loadStock(codes = 'VAULTCODE1') {
  await vault.loadBatch({
    brandSlug: 'amazon',
    faceValueInr: '500.00',
    costInr: '450.00',
    priceInr: '480.00',
    codes,
    actorId: operatorId,
  });
}

/** ₹480 at 100.00 the dollar, payoutDown to 18 places. */
const VAULT_USDT = '4.800000000000000000';
const PROVIDER_USDT = '4.950000000000000000';

function buy(over: Record<string, string> = {}) {
  return purchase.buy({
    userId,
    optionId: 'amazon:500.00',
    shownPriceInr: '480.00',
    shownUsdt: VAULT_USDT,
    idempotencyKey: 'k1',
    ...over,
  });
}

/** Every leg of every gift card journal, in a stable order. */
async function giftCardLegs() {
  const res = await t.pool.query<{
    account_type: string;
    direction: string;
    amount: string;
  }>(
    `SELECT e.account_type, e.direction, e.amount::text AS amount
       FROM ledger_entry e
       JOIN ledger_transaction x ON x.id = e.transaction_id
      WHERE x.memo LIKE 'gift card%'
      ORDER BY e.account_type`,
  );
  return res.rows;
}

describe('a vault sale', () => {
  it('posts AVAILABLE to REVENUE in one journal, with no LOCKED and no EXTERNAL leg', async () => {
    await loadStock();

    await buy();

    // Our own stock was paid for outside this platform long before it sold,
    // so there is nobody to owe (rule 18) and nothing to wait for — the
    // whole payment is revenue the moment the code changes hands.
    expect(await giftCardLegs()).toEqual([
      { account_type: 'AVAILABLE', direction: 'DEBIT', amount: VAULT_USDT },
      { account_type: 'REVENUE', direction: 'CREDIT', amount: VAULT_USDT },
    ]);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '95.200000000000000000',
      LOCKED: '0.000000000000000000',
    });
  });

  it('writes the order already COMPLETED, carrying the card’s sealed code', async () => {
    await loadStock();

    const order = await buy();

    expect(order.status).toBe('COMPLETED');
    expect(order.source).toBe('VAULT');
    const [row] = await t.db
      .select()
      .from(schema.giftCardOrder)
      .where(eq(schema.giftCardOrder.id, order.id));
    // Copied across, not re-sealed: opening it here would put the plaintext
    // on the purchase path, and only the privileged reveal may do that.
    expect(row.secretCiphertext).not.toBeNull();
    expect(
      JSON.parse(
        new SecretBox(SECRET_KEY).open({
          ciphertext: row.secretCiphertext!,
          nonce: row.secretNonce!,
          tag: row.secretTag!,
          keyId: row.secretKeyId!,
        }),
      ),
    ).toMatchObject({ code: 'VAULTCODE1' });
    // Our own purchase cost, not the provider's, and never on a read path.
    expect(row.providerCostInr).toBe('450.00');
    expect(order).not.toHaveProperty('providerCostInr');
  });

  it('marks the claimed card SOLD against the order', async () => {
    await loadStock();

    const order = await buy();

    const [card] = await t.db.select().from(schema.vaultCard);
    expect(card.status).toBe('SOLD');
    expect(card.soldOrderId).toBe(order.id);
  });

  it('posts one journal for a replayed Idempotency-Key, and sells one card', async () => {
    await loadStock('VAULTCODE1\nVAULTCODE2');

    const first = await buy();
    const second = await buy();

    expect(second.id).toBe(first.id);
    expect(await giftCardLegs()).toHaveLength(2);
    const sold = await t.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM vault_card WHERE status = 'SOLD'`,
    );
    expect(Number(sold.rows[0].n)).toBe(1);
  });

  it('never serves a game top-up from the vault', async () => {
    // Rule 13. A top-up is an action on a live game account, not a string,
    // so `requiresUid` routes past our own stock rather than being refused
    // by it after the fact.
    await expect(
      purchase.buy({
        userId,
        optionId: 'free-fire:100.00',
        shownPriceInr: '99.00',
        shownUsdt: '0.990000000000000000',
        gamingUid: '1700000001',
        idempotencyKey: 'topup',
      }),
    ).rejects.toThrow(/not on sale right now/i);
  });
});

describe('the router', () => {
  it('prefers the vault over the provider when both hold the denomination', async () => {
    await loadStock();

    const order = await buy();

    expect(order.source).toBe('VAULT');
    // The provider's own ₹495 was never charged, and the provider was never
    // called — its createOrder rejects loudly if it is.
    expect(order.priceInr).toBe('480.00');
    expect(order.packId).toBe(PROVIDER_PACK.packId);
  });

  it('falls through to the provider when the vault is empty', async () => {
    const order = await buy({
      shownPriceInr: '495.00',
      shownUsdt: PROVIDER_USDT,
    });

    expect(order.source).toBe('PROVIDER');
    expect(order.status).toBe('PENDING');
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: PROVIDER_USDT,
    });
  });

  it('refuses when neither source holds it', async () => {
    provider.amazonInStock = false;

    await expect(
      buy({ shownPriceInr: '495.00', shownUsdt: PROVIDER_USDT }),
    ).rejects.toThrow(ConflictException);

    const orders = await t.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM gift_card_order`,
    );
    expect(Number(orders.rows[0].n)).toBe(0);
  });

  it('still sells our own stock when the provider is out of it', async () => {
    provider.amazonInStock = false;
    await loadStock();

    const order = await buy();

    expect(order.source).toBe('VAULT');
  });
});
