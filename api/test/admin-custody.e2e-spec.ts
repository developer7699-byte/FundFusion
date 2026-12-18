import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { Pool } from 'pg';
import { AppModule } from './../src/app.module';
import { timeCounter, totpCode } from './../src/auth/v1/totp';

function data<T = Record<string, unknown>>(res: { body: unknown }): T {
  return (res.body as { data: T }).data;
}

interface Party {
  userId: string;
  token: string;
  secret: string;
}

/**
 * The custody read (PRD §8.1, §8.3, §13.1).
 *
 * Two things are proven here and nowhere else. The route is SUPER_ADMIN only,
 * unlike the admin reads beside it — the float position is the company's own
 * money, not support's business. And with no token contract configured, which
 * is the normal CI and fresh-testnet state (DEPENDENCIES §2.4), it says the
 * chain is not configured rather than answering with zeros that look like a
 * solvent platform holding nothing.
 */
describe('admin custody read (e2e)', () => {
  let app: INestApplication;
  let pool: Pool;
  let http: App;

  const CODE = '135791';

  let admin: Party;
  let support: Party;
  let customer: Party;
  let tokenAddressBefore: string | undefined;

  beforeAll(async () => {
    process.env.OTP_STATIC_DEV = CODE;
    // Deliberately unconfigured, and deliberately not left to the environment:
    // a developer with a deployed stand-in token in their .env would otherwise
    // run this spec against a live RPC and a CI box would not, so the two
    // would be testing different code paths. `ChainModule.register()` reads
    // this when the module compiles, so it is set before the fixture below.
    tokenAddressBefore = process.env.USDT_CONTRACT_ADDRESS;
    delete process.env.USDT_CONTRACT_ADDRESS;
    process.env.DATABASE_URL =
      process.env.TEST_DATABASE_URL ??
      'postgresql://fundfusion:fundfusion_dev_only@localhost:5433/fundfusion_test';
    process.env.ALLOW_SEED = 'true';

    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query(`TRUNCATE TABLE audit_log, system_setting, user_capability,
      role_capability, session, otp_challenge, ledger_entry, ledger_transaction,
      merchant_assignment, p2p_order, p2p_quote, merchant_profile,
      withdrawal, withdrawal_address, deposit, chain_cursor,
      wallet_address, wallet_account, wallet, blockchain_network, asset,
      user_role, "user", role
      RESTART IDENTITY CASCADE`);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    http = app.getHttpServer() as App;

    await request(http).post('/api/v1/admin/seed').expect(201);

    admin = await signUp('custodyadmin');
    support = await signUp('custodysupport');
    customer = await signUp('custodycustomer');
    await grantRole(admin.userId, 'SUPER_ADMIN');
    await grantRole(support.userId, 'SUPPORT');
  }, 90000);

  afterAll(async () => {
    if (tokenAddressBefore === undefined) {
      delete process.env.USDT_CONTRACT_ADDRESS;
    } else {
      process.env.USDT_CONTRACT_ADDRESS = tokenAddressBefore;
    }
    await pool?.end();
    await app?.close();
  });

  async function signUp(name: string): Promise<Party> {
    const email = `${name}${Date.now()}${Math.floor(Math.random() * 1000)}@example.test`;
    const registered = await request(http)
      .post('/api/v1/auth/register')
      .send({ email, password: 'Example!Demo1', displayName: name })
      .expect(201);
    const userId = data<{ userId: string }>(registered).userId;

    const verified = await request(http)
      .post('/api/v1/auth/register/verify')
      .send({ email, code: CODE })
      .expect(201);
    const token = data<{ accessToken: string }>(verified).accessToken;

    const begun = await request(http)
      .post('/api/v1/auth/mfa/begin')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    const secret = data<{ secret: string }>(begun).secret;

    await request(http)
      .post('/api/v1/auth/mfa/confirm')
      .set('Authorization', `Bearer ${token}`)
      .send({ code: totpCode(secret, timeCounter(Date.now())) })
      .expect(201);

    return { userId, token, secret };
  }

  async function grantRole(userId: string, role: string) {
    await pool.query(
      `INSERT INTO user_role (user_id, role_id)
       SELECT $1, id FROM role WHERE name = $2`,
      [userId, role],
    );
  }

  function asUser(party: Party, path: string) {
    return request(http).get(path).set('Authorization', `Bearer ${party.token}`);
  }

  it('refuses a SUPPORT account', async () => {
    await asUser(support, '/api/v1/admin/custody').expect(403);
  });

  it('refuses an ordinary customer', async () => {
    await asUser(customer, '/api/v1/admin/custody').expect(403);
  });

  it('refuses a request with no token at all', async () => {
    await request(http).get('/api/v1/admin/custody').expect(401);
  });

  it('tells a SUPER_ADMIN the chain is not configured', async () => {
    // No USDT_CONTRACT_ADDRESS in the e2e environment, which is the normal
    // state of CI and of a fresh testnet.
    const res = await asUser(admin, '/api/v1/admin/custody').expect(200);

    expect(data(res)).toEqual({ configured: false });
  });
});
