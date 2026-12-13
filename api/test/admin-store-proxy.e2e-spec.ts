import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

/**
 * Every route on the engine admin proxy, as the booted application registers
 * them. Listed as data so a route added later without `@UseGuards(AdminGuard)`
 * fails here rather than shipping open — and so the list itself is reviewable
 * in one place.
 *
 * `PATCH` and the `:keyword`/`:id` segments are spelled exactly as the
 * controller declares them: a guard attached to the wrong verb is a real
 * mistake and a route list that normalised it away would hide it.
 */
const PROXY_ROUTES: Array<['get' | 'post' | 'patch', string]> = [
  [
    'post',
    '/api/v1/admin/store/orders/00000000-0000-4000-8000-000000000000/resolve',
  ],
  ['get', '/api/v1/admin/store/engine/health'],
  ['post', '/api/v1/admin/store/engine/pause'],
  ['post', '/api/v1/admin/store/engine/resume'],
  ['get', '/api/v1/admin/store/alerts'],
  ['post', '/api/v1/admin/store/alerts/1/ack'],
  ['post', '/api/v1/admin/store/sync'],
  ['get', '/api/v1/admin/store/stock'],
  ['patch', '/api/v1/admin/store/products/flipkart'],
  ['get', '/api/v1/admin/store/margin'],
  ['post', '/api/v1/admin/store/margin'],
  ['get', '/api/v1/admin/store/held'],
];

/**
 * Who may reach the engine's controls.
 *
 * The controller spec proves what each route forwards. This proves the only
 * thing a unit-level spec cannot: that in the fully booted application, with
 * the global prefix and every global guard in place, not one of these routes
 * answers to a caller who is not a `SUPER_ADMIN`. The engine's admin secret
 * is the most privileged credential in either system, and these routes are
 * the only thing standing in front of it.
 */
describe('The engine admin proxy is SUPER_ADMIN only (e2e)', () => {
  let app: INestApplication;
  let pool: Pool;
  let http: App;
  let jwt: JwtService;
  let customerId: string;
  let supportId: string;

  const accessSecret =
    process.env.JWT_ACCESS_SECRET ?? 'development_only_access_secret';

  function authHeader(userId: string): { Authorization: string } {
    return {
      Authorization: `Bearer ${jwt.sign(
        { sub: userId },
        { secret: accessSecret, expiresIn: '1h' },
      )}`,
    };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL =
      process.env.TEST_DATABASE_URL ??
      'postgresql://fundfusion:fundfusion_dev_only@localhost:5433/fundfusion_test';
    process.env.GIFTCARD_ENCRYPTION_KEYS = `test-key:${Buffer.alloc(
      32,
      7,
    ).toString('base64')}`;

    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query(`TRUNCATE TABLE notification, gift_card_order, audit_log,
      system_setting, user_capability, role_capability, ledger_entry,
      ledger_transaction, wallet_address, wallet_account, wallet,
      blockchain_network, asset, user_role, "user", role
      RESTART IDENTITY CASCADE`);
    await pool.query(
      `INSERT INTO role (name) VALUES ('SUPER_ADMIN'), ('SUPPORT')
       ON CONFLICT (name) DO NOTHING`,
    );

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    http = app.getHttpServer() as App;
    jwt = new JwtService({});

    const customer = await pool.query<{ id: string }>(
      `INSERT INTO "user" (email, password_hash, display_name, status,
         email_verified_at, mfa_enrolled_at)
       VALUES ('proxy-customer@example.test', 'x', 'Customer', 'ACTIVE',
               now(), now())
       RETURNING id`,
    );
    customerId = customer.rows[0].id;

    // SUPPORT, not SUPER_ADMIN. The engine's controls pause fulfilment and
    // resolve held orders holding customer money, which is deliberately above
    // the support role — the same split `held()` already drew.
    const support = await pool.query<{ id: string }>(
      `INSERT INTO "user" (email, password_hash, display_name, status,
         email_verified_at, mfa_enrolled_at)
       VALUES ('proxy-support@example.test', 'x', 'Support', 'ACTIVE',
               now(), now())
       RETURNING id`,
    );
    supportId = support.rows[0].id;
    await pool.query(
      `INSERT INTO user_role (user_id, role_id)
       SELECT $1, id FROM role WHERE name = 'SUPPORT'`,
      [supportId],
    );
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('refuses every admin store route with no session at all', async () => {
    for (const [method, path] of PROXY_ROUTES) {
      const res = await request(http)[method](path).send({ reason: 'none' });
      expect([401, 403]).toContain(res.status);
    }
  });

  it('refuses every admin store route to an ordinary customer', async () => {
    for (const [method, path] of PROXY_ROUTES) {
      await request(http)
        [method](path)
        .set(authHeader(customerId))
        .send({ reason: 'not an admin' })
        .expect(403);
    }
  });

  it('refuses every admin store route to SUPPORT', async () => {
    for (const [method, path] of PROXY_ROUTES) {
      await request(http)
        [method](path)
        .set(authHeader(supportId))
        .send({ reason: 'support is not super admin' })
        .expect(403);
    }
  });
});
