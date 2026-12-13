import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { Pool } from 'pg';
import { AppModule } from './../src/app.module';
import { AccountService } from './../src/ledger/account.service';

const WEBHOOK_SECRET = 'e2e-webhook-secret-not-a-real-one';
const CALLBACK_PATH = '/api/internal/fulfillment/order-callback';
const ALERT_PATH = '/api/internal/fulfillment/admin-alert';

/**
 * The engine's own signing scheme
 * (`engine/monitor_bot/core/security.py:sign_webhook_payload`), and its own
 * serialization: `json.dumps(data, separators=(",", ":"))`, which is compact
 * JSON with no spaces. The bytes signed here are the exact bytes sent.
 */
function signed(body: unknown): {
  raw: string;
  timestamp: string;
  signature: string;
} {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const digest = createHmac('sha256', WEBHOOK_SECRET)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), Buffer.from(raw)]))
    .digest('hex');
  return { raw, timestamp, signature: `sha256=${digest}` };
}

/**
 * The engine's callback surface over real HTTP.
 *
 * The money this path moves is proven in
 * `src/store/settle-from-callback.spec.ts` against real PostgreSQL. What is
 * only provable here is the wire contract: that a signed body gets through
 * the guard with its bytes intact, that an unsigned one does not, that the
 * engine's retry burst is not throttled into a delayed settlement, and that
 * none of it appears in the published schema.
 */
describe('Fulfilment callbacks (e2e)', () => {
  let app: INestApplication<App>;
  let pool: Pool;
  let http: App;
  let orderId: string;

  beforeAll(async () => {
    // Before the module is compiled: `InternalModule` reads the secret once,
    // at wiring time, exactly as the deployed application does.
    process.env.ROOTER_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.DATABASE_URL =
      process.env.TEST_DATABASE_URL ??
      'postgresql://fundfusion:fundfusion_dev_only@localhost:5433/fundfusion_test';

    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query(`TRUNCATE TABLE gift_card_order, audit_log, system_setting,
      user_capability, role_capability, session, otp_challenge, ledger_entry,
      ledger_transaction, merchant_assignment, p2p_order, p2p_quote,
      merchant_profile, wallet_address, wallet_account, wallet,
      blockchain_network, asset, user_role, "user", role
      RESTART IDENTITY CASCADE`);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    // `rawBody: true` is what `main.ts` bootstraps with, and the signature
    // guard verifies bytes — without it every callback below would be
    // refused for the right reason and prove nothing about the rest.
    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    http = app.getHttpServer();

    await request(http).post('/api/v1/admin/seed').expect(201);

    // One order the engine could plausibly be calling back about. Built
    // through `AccountService` rather than by inserting a wallet account by
    // hand, because the account's own invariants are its service's business.
    const user = await pool.query<{ id: string }>(
      `INSERT INTO "user" (email, password_hash, display_name, email_verified_at)
       VALUES ('callback@example.test', 'x', 'Callback Shopper', now())
       RETURNING id`,
    );
    const userId = user.rows[0].id;
    const accountId = await app
      .get(AccountService)
      .ensureAccount(userId, 'USDT');

    const order = await pool.query<{ id: string }>(
      `INSERT INTO gift_card_order
         (user_id, account_id, source, provider_order_id, product_id,
          product_name, product_keyword, pack_id, pack_label, face_value_inr,
          price_inr, provider_cost_inr, rate_inr, usdt_amount, status,
          idempotency)
       VALUES ($1, $2, 'PROVIDER', 'ORD_E2E1', 1,
               'Flipkart Gift Card', 'flipkart', 1, '₹900', '900.00',
               '858.06', '849.56', '104.30', '8.226845637583892617', 'PENDING',
               'e2e-callback-1')
       RETURNING id`,
      [userId, accountId],
    );
    orderId = order.rows[0].id;
  }, 60000);

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  async function statusOf(id: string): Promise<string | undefined> {
    const res = await pool.query<{ status: string }>(
      `SELECT status FROM gift_card_order WHERE id = $1`,
      [id],
    );
    return res.rows[0]?.status;
  }

  function deliver(body: unknown) {
    const { raw, timestamp, signature } = signed(body);
    return request(http)
      .post(CALLBACK_PATH)
      .set('content-type', 'application/json')
      .set('x-webhook-timestamp', timestamp)
      .set('x-webhook-signature', signature)
      .send(raw);
  }

  it('answers 200 and settles', async () => {
    // PROCESSING on purpose: it is the one transition that moves no money, so
    // this test proves the wire path — guard, raw body, controller, service,
    // database — without re-proving the ledger arithmetic that
    // `settle-from-callback.spec.ts` already pins against real PostgreSQL.
    await deliver({
      external_order_id: orderId,
      order_id: 'ORD_E2E1',
      status: 'PROCESSING',
      code: null,
      pin: null,
      error_code: null,
      // The fields the engine really sends alongside, cost book included.
      // They must not 400 against the global ValidationPipe and must not
      // reach anything of ours.
      rooter_payable_price: 849.56,
      margin_percent: 1.0,
      net_profit: 8.5,
    }).expect(200);

    await expect(statusOf(orderId)).resolves.toBe('PROCESSING');
  });

  it('answers 200 for an order id we do not have', async () => {
    // Review Focus 1. The engine reads any non-2xx as "retry four times, then
    // alert a human", so a 404 here turns a stale re-fire into an incident.
    await deliver({
      external_order_id: '00000000-0000-4000-8000-000000000000',
      order_id: 'ORD_NOPE',
      status: 'COMPLETED',
      code: 'SOME-CODE',
      pin: null,
      error_code: null,
    }).expect(200);
  });

  it('answers 200 for a status this release does not recognise', async () => {
    await deliver({
      external_order_id: orderId,
      order_id: 'ORD_E2E1',
      status: 'AWAITING_RESTOCK',
      code: null,
      pin: null,
      error_code: null,
    }).expect(200);

    // Left exactly where it was, for the sweep.
    await expect(statusOf(orderId)).resolves.toBe('PROCESSING');
  });

  it('answers 401 for a bad signature', async () => {
    const { raw, timestamp } = signed({ external_order_id: orderId });
    await request(http)
      .post(CALLBACK_PATH)
      .set('content-type', 'application/json')
      .set('x-webhook-timestamp', timestamp)
      .set('x-webhook-signature', 'sha256=deadbeef')
      .send(raw)
      .expect(401);
  });

  it('answers 401 for a body re-serialized after signing', async () => {
    // The whitespace proof, over real HTTP this time: the signature is over
    // the bytes the engine sent, so anything that re-emits the same JSON
    // differently is refused.
    const { timestamp, signature } = signed({ external_order_id: orderId });
    await request(http)
      .post(CALLBACK_PATH)
      .set('content-type', 'application/json')
      .set('x-webhook-timestamp', timestamp)
      .set('x-webhook-signature', signature)
      .send(`{"external_order_id": "${orderId}"}`)
      .expect(401);
  });

  it('accepts a signed admin alert and answers 200', async () => {
    const { raw, timestamp, signature } = signed({
      alert_type: 'ACCOUNT_EXHAUSTED',
      severity: 'CRITICAL',
      title: 'All five accounts are out of balance',
      order_id: 'ORD_E2E1',
    });
    await request(http)
      .post(ALERT_PATH)
      .set('content-type', 'application/json')
      .set('x-webhook-timestamp', timestamp)
      .set('x-webhook-signature', signature)
      .send(raw)
      .expect(200);
  });

  it('absorbs the engine retry burst without throttling a settlement', async () => {
    // M7 put a 120/minute limit on every route. The engine delivers each
    // callback up to four times and an alert storm arrives all at once, and a
    // 429 is a settlement demoted to the slower sweep — so this route carries
    // a limit of its own. 125 is chosen to be past the general limit: under it
    // this test would pass with no override at all and prove nothing.
    const statuses: number[] = [];
    for (let i = 0; i < 125; i++) {
      const res = await deliver({
        external_order_id: '00000000-0000-4000-8000-000000000000',
        order_id: `ORD_BURST_${i}`,
        status: 'COMPLETED',
        code: null,
        pin: null,
        error_code: null,
      });
      statuses.push(res.status);
    }

    expect(statuses.filter((s) => s === 429)).toHaveLength(0);
    expect(statuses.every((s) => s === 200)).toBe(true);
  }, 60000);

  it('is absent from the API documentation', () => {
    // The published schema is a map of the attack surface. These routes have
    // exactly one caller, which already knows them.
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('FundFusion API').setVersion('1').build(),
    );

    const internal = Object.keys(document.paths).filter((p) =>
      p.includes('internal'),
    );
    expect(internal).toEqual([]);
  });
});
