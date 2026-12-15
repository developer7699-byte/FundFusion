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
  email: string;
}

/**
 * The seam nothing else crosses: a sell settles, and the merchant withdraws
 * what settled into their balance.
 *
 * `p2p.e2e-spec.ts` proves the sell settles. `wallet-v1.e2e-spec.ts` proves a
 * withdrawal succeeds. Neither proves that the balance one produces is the
 * balance the other can draw on — which is the whole of a merchant's reason to
 * be here.
 *
 * Deliberately NOT gated on `isChainConfigured()`. Requesting a withdrawal
 * locks funds in the ledger and reaches no RPC: `wallet-v1.controller.ts:158`
 * calls `withdrawals.request(...)` directly, and only the deposit-address
 * routes go through the chain guard. Broadcasting is `PayoutService`, which
 * this spec never reaches. So this runs on every push, with no seed.
 */
describe('sell to withdraw (e2e)', () => {
  let app: INestApplication;
  let pool: Pool;
  let http: App;

  const CODE = '246810';
  /**
   * Stands in for the customer's own external wallet. Deliberately the burn
   * address and deliberately NOT `0x570ec515914CC54da8Ebc50c6AC69f0330727455`
   * — that one appears as a generic placeholder in `wallet-v1.dto.ts:11` and
   * in `wallet-v1.e2e-spec.ts:29`, and it is in fact this project's **gas
   * wallet**. Nothing broadcasts in this spec, so either would pass; using the
   * gas wallet as an example withdrawal destination is a trap for whoever
   * copies it somewhere that does broadcast.
   */
  const METAMASK = '0x000000000000000000000000000000000000dEaD';

  let customer: Party;
  let merchant: Party;

  beforeAll(async () => {
    process.env.OTP_STATIC_DEV = CODE;
    process.env.DATABASE_URL =
      process.env.TEST_DATABASE_URL ??
      'postgresql://fundfusion:fundfusion_dev_only@localhost:5433/fundfusion_test';

    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query(`TRUNCATE TABLE audit_log, system_setting, user_capability,
      role_capability, session, otp_challenge, ledger_entry, ledger_transaction,
      merchant_assignment, payment_proof, p2p_order, p2p_quote, merchant_profile,
      withdrawal, withdrawal_address, deposit, chain_cursor,
      wallet_address, wallet_account, wallet, blockchain_network, asset,
      user_role, "user", role
      RESTART IDENTITY CASCADE`);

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

    await request(http).post('/api/v1/admin/seed').expect(201);

    customer = await signUp('journeycustomer');
    merchant = await signUp('journeymerchant');
    await becomeMerchant(merchant.userId, 'journey-desk');

    // The customer needs USDT to sell; the merchant needs enough to bond the
    // obligation plus its buffer (PRD §6.5).
    await fund(customer, '1000');
    await fund(merchant, '1000');

    // The customer receives the rupees on a sell, so they need a payee
    // destination before one can bind (PRD §6.3).
    await asUser(customer, 'post', '/api/v1/wallet/payment-methods')
      .send({
        type: 'BANK',
        label: 'Primary',
        holderName: 'Account Holder',
        accountNumber: '50100123456789',
        ifsc: 'HDFC0001234',
      })
      .expect(201);
  }, 90000);

  afterAll(async () => {
    await pool?.end();
    await app?.close();
  });

  async function signUp(name: string): Promise<Party> {
    const email = `${name}${Date.now()}@example.test`;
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

    return { userId, token, secret, email };
  }

  async function becomeMerchant(userId: string, desk: string) {
    await pool.query(
      `INSERT INTO merchant_profile (user_id, desk_name, status, buy_enabled, sell_enabled)
       VALUES ($1, $2, 'ACTIVE', true, true)`,
      [userId, desk],
    );
    await pool.query(
      `INSERT INTO user_role (user_id, role_id)
       SELECT $1, id FROM role WHERE name = 'MERCHANT'`,
      [userId],
    );
  }

  /** An opening balance, posted as a journal like every other movement. */
  async function fund(party: Party, amount: string) {
    // The wallet account is created on first use, and reading a balance is a
    // first use. Nothing else here would create it.
    await asUser(party, 'get', '/api/v1/wallet/balances').expect(200);

    const account = await pool.query(
      `SELECT wa.id FROM wallet_account wa
         JOIN wallet w ON w.id = wa.wallet_id
        WHERE w.user_id = $1`,
      [party.userId],
    );
    const accountId = (account.rows[0] as { id: string }).id;

    const tx = await pool.query(
      `INSERT INTO ledger_transaction (reference, memo, idempotency, fingerprint)
       VALUES (gen_random_uuid()::text, 'opening balance', $1, $1) RETURNING id`,
      [`fund-${party.userId}`],
    );
    await pool.query(
      `INSERT INTO ledger_entry (transaction_id, account_id, account_type, direction, amount, asset_symbol)
       VALUES ($1, $2, 'AVAILABLE', 'CREDIT', $3, 'USDT'),
              ($1, NULL, 'EXTERNAL', 'DEBIT', $3, 'USDT')`,
      [(tx.rows[0] as { id: string }).id, accountId, amount],
    );
  }

  function asUser(party: Party, method: 'post' | 'get', path: string) {
    return request(http)
      [method](path)
      .set('Authorization', `Bearer ${party.token}`);
  }

  /**
   * A code is accepted once and only within one window either side, so a test
   * doing several authenticated operations inside thirty seconds runs out of
   * valid codes. The replay rule is proven in `mfa.service.spec.ts`; here the
   * subject is the journey, so the counter is cleared rather than waited out.
   */
  async function freshCode(party: Party): Promise<string> {
    await pool.query(
      `UPDATE "user" SET mfa_last_counter = NULL WHERE id = $1`,
      [party.userId],
    );
    return totpCode(party.secret, timeCounter(Date.now()));
  }

  async function available(party: Party): Promise<string> {
    const res = await asUser(party, 'get', '/api/v1/wallet/summary').expect(
      200,
    );
    return data<{ balances: Record<string, string> }>(res).balances.AVAILABLE;
  }

  it('settles a sell and lets the merchant withdraw the proceeds', async () => {
    const before = await available(merchant);

    const quote = data<{ id: string; inrAmount: string }>(
      await asUser(customer, 'post', '/api/v1/p2p/quotes')
        .send({ side: 'SELL', usdtAmount: '100' })
        .expect(201),
    );

    const order = data<{ id: string }>(
      await asUser(customer, 'post', '/api/v1/p2p/orders')
        .set('Idempotency-Key', 'journey-order')
        .send({ quoteId: quote.id })
        .expect(201),
    );

    await asUser(merchant, 'post', `/api/v1/p2p/orders/${order.id}/accept`)
      .set('Idempotency-Key', 'journey-accept')
      .send({})
      .expect(201);

    // The merchant pays the rupees and records the reference. This is the step
    // that had no screen until the control added alongside this spec.
    await asUser(merchant, 'post', `/api/v1/p2p/orders/${order.id}/utr`)
      .send({ utr: 'UTR-JOURNEY-0001' })
      .expect(201);

    await asUser(customer, 'post', `/api/v1/p2p/orders/${order.id}/confirm`)
      .set('Idempotency-Key', 'journey-settle')
      .expect(201);

    const settled = data<{ status: string; inrAmount: string }>(
      await asUser(customer, 'get', `/api/v1/p2p/orders/${order.id}`).expect(
        200,
      ),
    );
    expect(settled.status).toBe('COMPLETED');

    // The quote snapshot is law: the order settles at the rupee figure it was
    // quoted at, however far the market moved. The figure itself comes from a
    // live rate feed, so it is compared to the snapshot and never to a
    // hard-coded number.
    expect(settled.inrAmount).toBe(quote.inrAmount);

    // PRD §15.1. The platform's 3% is taken from the USDT quantity, not from
    // the rupees it never touches, so these two figures hold at any rate.
    const revenue = await pool.query(
      `SELECT COALESCE(SUM(CASE WHEN direction='CREDIT' THEN amount ELSE -amount END),0)::text AS v
         FROM ledger_entry WHERE account_type = 'REVENUE'`,
    );
    expect((revenue.rows[0] as { v: string }).v).toBe('3.000000000000000000');

    // 97.00 of the 100 reached the merchant, and the 100 they bonded came
    // back: available is up by exactly the payout. Compared as strings — a
    // JavaScript number never holds money (PRD §5.1), in a test as anywhere.
    expect(before).toBe('1000.000000000000000000');
    expect(await available(merchant)).toBe('1097.000000000000000000');

    // ...and that balance is real money, not a number on a screen.
    await asUser(merchant, 'post', '/api/v1/wallet/allowlist')
      .send({
        address: METAMASK,
        code: await freshCode(merchant),
        label: 'metamask',
      })
      .expect(201);

    // The 24-hour cooldown is proven in `allowlist.service.spec.ts`; waiting it
    // out here would prove nothing it does not. The script does the same.
    await pool.query(
      `UPDATE withdrawal_address SET usable_from = now() - interval '1 hour'`,
    );

    const withdrawal = data<{ status: string }>(
      await asUser(merchant, 'post', '/api/v1/wallet/withdrawals')
        .set('Idempotency-Key', 'journey-withdraw')
        .send({
          address: METAMASK,
          amount: '97',
          code: await freshCode(merchant),
        })
        .expect(201),
    );
    expect(withdrawal.status).toBe('APPROVED');

    // Locked against the withdrawal, drawn from what settlement delivered.
    const res = await asUser(merchant, 'get', '/api/v1/wallet/summary').expect(
      200,
    );
    expect(
      data<{ balances: Record<string, string> }>(res).balances.LOCKED,
    ).toBe('97.000000000000000000');
  }, 60000);

  /**
   * Review Focus #1. A UTR is the evidence a dispute is decided on, so the
   * route has to care *who* filed it: a desk that was never assigned the order
   * must be refused, not recorded. `settlement.submitUtr` checks the payer
   * before it checks the status (`settlement.service.ts:72`), which is the
   * order that makes this a refusal rather than a state error.
   */
  it('refuses a UTR from a desk the order was not assigned to', async () => {
    const other = await signUp('journeyother');
    await becomeMerchant(other.userId, 'other-desk');
    await fund(other, '1000');

    const quote = data<{ id: string }>(
      await asUser(customer, 'post', '/api/v1/p2p/quotes')
        .send({ side: 'SELL', usdtAmount: '10' })
        .expect(201),
    );
    const order = data<{ id: string }>(
      await asUser(customer, 'post', '/api/v1/p2p/orders')
        .set('Idempotency-Key', 'idor-order')
        .send({ quoteId: quote.id })
        .expect(201),
    );
    await asUser(merchant, 'post', `/api/v1/p2p/orders/${order.id}/accept`)
      .set('Idempotency-Key', 'idor-accept')
      .send({})
      .expect(201);

    await asUser(other, 'post', `/api/v1/p2p/orders/${order.id}/utr`)
      .send({ utr: 'UTR-NOT-YOURS' })
      .expect(403);

    // Refused, and nothing recorded: the order is still waiting on its own
    // desk to pay.
    const detail = data<{ status: string; utr: string | null }>(
      await asUser(merchant, 'get', `/api/v1/p2p/orders/${order.id}`).expect(
        200,
      ),
    );
    expect(detail.status).toBe('ACCEPTED');
    expect(detail.utr ?? null).toBeNull();
  }, 60000);
});
