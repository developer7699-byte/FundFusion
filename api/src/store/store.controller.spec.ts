import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { AccountService } from '../ledger/account.service';
import { EmailModule } from '../auth/v1/email.module';
import { CapabilityService } from '../capability/capability.service';
import { DbModule } from '../db/db.module';
import { PostingService } from '../ledger/posting.service';
import { RATE_PROVIDER } from '../rates/rate.module';
import { MockRateProvider } from '../rates/rate.provider';
import { StoreSettlementService } from './settlement.service';
import { StoreModule } from './store.module';

function data<T = Record<string, unknown>>(res: { body: unknown }): T {
  return (res.body as { data: T }).data;
}

/**
 * The store's HTTP surface (Task 10). Built like the other controller e2e
 * suites — a real Postgres, real guards — but users and their JWTs are
 * minted directly rather than walked through `/auth/register` + MFA enrol,
 * because the guards under test (`MoneyGateGuard`, `AdminGuard`) only ever
 * read the database, never the registration flow that produced it.
 */
describe('the store over http', () => {
  let app: INestApplication;
  let moduleFixture: TestingModule;
  let pool: Pool;
  let http: App;
  let jwt: JwtService;
  const accessSecret =
    process.env.JWT_ACCESS_SECRET ?? 'development_only_access_secret';

  let buyerId: string;
  let strangerId: string;
  let adminId: string;
  let completedOrderId: string;
  let heldOrderId: string;
  let revealedCode: string;

  function authHeader(userId: string): { Authorization: string } {
    return {
      Authorization: `Bearer ${jwt.sign({ sub: userId }, { secret: accessSecret, expiresIn: '1h' })}`,
    };
  }

  async function seedUser(
    email: string,
    opts: { verified?: boolean; mfa?: boolean } = {},
  ): Promise<string> {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO "user" (email, password_hash, display_name, status, email_verified_at, mfa_enrolled_at)
       VALUES ($1, 'x', 'Store Test', 'ACTIVE', $2, $3) RETURNING id`,
      [email, opts.verified ? new Date() : null, opts.mfa ? new Date() : null],
    );
    return res.rows[0].id;
  }

  /** Buys through the real route, so the purchase test coverage this suite
   * leans on is the same HTTP surface being tested, not a service bypass. */
  async function buy(
    userId: string,
    packId: number,
    shownPriceInr: string,
    shownUsdt: string,
    idempotencyKey: string,
  ): Promise<string> {
    const res = await request(http)
      .post('/v1/store/orders')
      .set(authHeader(userId))
      .set('Idempotency-Key', idempotencyKey)
      .send({ packId, shownPriceInr, shownUsdt })
      .expect(201);
    return data<{ id: string }>(res).id;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL =
      process.env.TEST_DATABASE_URL ??
      'postgresql://fundfusion:fundfusion_dev_only@localhost:5433/fundfusion_test';
    // A process that can seal codes but not open them destroys money
    // silently (secret-box.ts), so this is required at construction. Any
    // 32-byte key does for a test; what matters is that it round-trips.
    process.env.GIFTCARD_ENCRYPTION_KEYS = `test-key:${Buffer.alloc(32, 7).toString('base64')}`;
    // Rooter has returned Railway's own 404 since 2026-12-10. Absence of
    // this variable is what selects the mock adapter in `store.module.ts` —
    // deleting it rather than trusting the shell's environment proves this
    // suite exercises that path on purpose, not by accident.
    delete process.env.ROOTER_BASE_URL;

    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query(`TRUNCATE TABLE notification, gift_card_order, audit_log,
      system_setting, user_capability, role_capability, ledger_entry,
      ledger_transaction, wallet_address, wallet_account, wallet,
      blockchain_network, asset, user_role, "user", role
      RESTART IDENTITY CASCADE`);
    await pool.query(
      `INSERT INTO asset (symbol, name, decimals, kind) VALUES ('USDT', 'Tether USD', 18, 'CRYPTO')`,
    );
    await pool.query(
      `INSERT INTO role (name) VALUES ('SUPER_ADMIN') ON CONFLICT (name) DO NOTHING`,
    );

    moduleFixture = await Test.createTestingModule({
      imports: [DbModule, EmailModule, StoreModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    http = app.getHttpServer() as App;
    jwt = new JwtService({});

    // Pin the feed so the USDT figures this suite computes by hand
    // (comments below) match whatever `PurchaseService` derives at submit.
    moduleFixture.get<MockRateProvider>(RATE_PROVIDER).next('97.00');

    buyerId = await seedUser(`buyer${Date.now()}@example.test`, {
      verified: true,
      mfa: true,
    });
    strangerId = await seedUser(`stranger${Date.now()}@example.test`, {
      verified: true,
      mfa: true,
    });
    // Deliberately no MFA: the admin route carries no `@RequiresMoneyGate()`,
    // so an admin account with no authenticator must still reach it.
    adminId = await seedUser(`admin${Date.now()}@example.test`, {
      verified: true,
      mfa: false,
    });
    await pool.query(
      `INSERT INTO user_role (user_id, role_id) SELECT $1, id FROM role WHERE name = 'SUPER_ADMIN'`,
      [adminId],
    );

    const capabilities = moduleFixture.get(CapabilityService);
    const accounts = moduleFixture.get(AccountService);
    const posting = moduleFixture.get(PostingService);

    await capabilities.grant(buyerId, 'GIFT_CARD', {
      actorId: null,
      reason: 'store controller spec setup',
    });
    const buyerAccountId = await accounts.ensureAccount(buyerId, 'USDT');
    await posting.post({
      idempotencyKey: 'store-controller-spec-fund',
      memo: 'opening balance',
      lines: [
        {
          accountId: buyerAccountId,
          accountType: 'AVAILABLE',
          direction: 'CREDIT',
          amount: '1000',
          assetSymbol: 'USDT',
        },
        {
          accountType: 'EXTERNAL',
          direction: 'DEBIT',
          amount: '1000',
          assetSymbol: 'USDT',
        },
      ],
    });

    // packId 1 (Google Play ₹500, mock-fulfilment.adapter.ts): priceInr
    // 495.00 with the default 0bps giftcard markup, 495.00 / 97.00 truncates
    // to 5.103092783505154639 USDT (payoutDown, 18 places).
    completedOrderId = await buy(
      buyerId,
      1,
      '495.00',
      '5.103092783505154639',
      'store-spec-complete',
    );
    const settlement = moduleFixture.get(StoreSettlementService);
    // The first advance only submits the order to the provider (a real
    // create call always answers PENDING); the second reads back what the
    // mock decided — COMPLETED, for an ordinary packId.
    await settlement.advance(completedOrderId);
    await settlement.advance(completedOrderId);

    // MOCK_HELD_PACK_ID (998, mock-fulfilment.adapter.ts): always lands in
    // MANUAL_REVIEW on its second advance. priceInr 4900.00 / 97.00 truncates
    // to 50.515463917525773195 USDT.
    heldOrderId = await buy(
      buyerId,
      998,
      '4900.00',
      '50.515463917525773195',
      'store-spec-held',
    );
    await settlement.advance(heldOrderId);
    await settlement.advance(heldOrderId);

    const revealed = await request(http)
      .get(`/v1/store/orders/${completedOrderId}/code`)
      .set(authHeader(buyerId))
      .expect(200);
    revealedCode = data<{ code: string }>(revealed).code;
  }, 60000);

  afterAll(async () => {
    await pool?.end();
    await app?.close();
  });

  it('never returns a cost field or a provider label from the catalogue', async () => {
    const res = await request(http)
      .get('/v1/store/catalogue')
      .set(authHeader(buyerId))
      .expect(200);

    const body = data<{
      products: unknown[];
      reachability: string;
      isStale: boolean;
    }>(res);
    expect(body.products.length).toBeGreaterThan(0);
    expect(body.reachability).toBe('OK');
    expect(JSON.stringify(res.body)).not.toMatch(
      /payable|margin|profit|discount_percent|costInr/i,
    );
  });

  it('refuses a purchase with no Idempotency-Key', async () => {
    await request(http)
      .post('/v1/store/orders')
      .set(authHeader(buyerId))
      .send({ packId: 1, shownPriceInr: '495.00', shownUsdt: '5.1' })
      .expect(400);
  });

  it('never includes a code in the order list', async () => {
    const res = await request(http)
      .get('/v1/store/orders')
      .set(authHeader(buyerId))
      .expect(200);

    const body = JSON.stringify(res.body);
    expect(body).not.toContain(revealedCode);
    expect(body).not.toMatch(/providerCostInr|secretCiphertext/i);
    const rows = data<Array<{ id: string }>>(res);
    expect(rows.map((r) => r.id)).toEqual(
      expect.arrayContaining([completedOrderId, heldOrderId]),
    );
  });

  it('reveals the code to its owner', async () => {
    const res = await request(http)
      .get(`/v1/store/orders/${completedOrderId}/code`)
      .set(authHeader(buyerId))
      .expect(200);

    const body = data<{ code: string; pin: string }>(res);
    expect(body.code).toMatch(/^MOCK-/);
    expect(body.pin).toMatch(/^PIN-/);
  });

  it("refuses to reveal another user's code", async () => {
    await request(http)
      .get(`/v1/store/orders/${completedOrderId}/code`)
      .set(authHeader(strangerId))
      .expect(404);
  });

  it('refuses to reveal a code before the order completed', async () => {
    await request(http)
      .get(`/v1/store/orders/${heldOrderId}/code`)
      .set(authHeader(buyerId))
      .expect(409);
  });

  it('refuses the held queue to a non-admin', async () => {
    await request(http)
      .get('/v1/admin/store/held')
      .set(authHeader(buyerId))
      .expect(403);
  });

  it('lists the held order for an admin, with no code', async () => {
    const res = await request(http)
      .get('/v1/admin/store/held')
      .set(authHeader(adminId))
      .expect(200);

    const rows = data<Array<{ id: string }>>(res);
    expect(rows.map((r) => r.id)).toContain(heldOrderId);
    expect(rows.map((r) => r.id)).not.toContain(completedOrderId);
    expect(JSON.stringify(res.body)).not.toMatch(
      /providerCostInr|secretCiphertext|MOCK-|PIN-/i,
    );
  });

  it('exposes no resolve route', async () => {
    await request(http)
      .post(`/v1/admin/store/held/${heldOrderId}/resolve`)
      .set(authHeader(adminId))
      .expect(404);
  });
});
