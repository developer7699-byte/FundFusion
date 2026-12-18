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
 * The review desk for a queued withdrawal (PRD §8.4, §9.2).
 *
 * A withdrawal over `withdrawal.autoApproveUsdt` queues for a human instead
 * of broadcasting. `WithdrawalService.approve`/`reject` have always existed
 * and been unit tested — with no route reaching either, so a queued
 * withdrawal held the customer's money in LOCKED with no way out of the
 * product. This spec is the HTTP surface that was missing, and it is
 * deliberately not gated on a chain: nothing here broadcasts, so CI runs it.
 */
describe('admin withdrawal review (e2e)', () => {
  let app: INestApplication;
  let pool: Pool;
  let http: App;

  const CODE = '246810';
  const DESTINATION = '0x000000000000000000000000000000000000dEaD';

  let customer: Party;
  let admin: Party;
  let support: Party;

  beforeAll(async () => {
    process.env.OTP_STATIC_DEV = CODE;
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
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    http = app.getHttpServer() as App;

    await request(http).post('/api/v1/admin/seed').expect(201);

    customer = await signUp('cust');
    admin = await signUp('admin');
    support = await signUp('support');
    await grantRole(admin.userId, 'SUPER_ADMIN');
    await grantRole(support.userId, 'SUPPORT');

    await fund(customer, '1000');

    await asUser(customer, 'post', '/api/v1/wallet/allowlist')
      .send({
        address: DESTINATION,
        code: await freshCode(customer),
        label: 'cold',
      })
      .expect(201);
    // The cooldown is proven in `allowlist.service.spec.ts`; waiting it out
    // here would prove nothing it does not.
    await pool.query(
      `UPDATE withdrawal_address SET usable_from = now() - interval '1 hour'`,
    );
  }, 90000);

  afterAll(async () => {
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

  async function fund(party: Party, amount: string) {
    await asUser(party, 'get', '/api/v1/wallet/balances').expect(200);
    const account = await pool.query(
      `SELECT wa.id FROM wallet_account wa
         JOIN wallet w ON w.id = wa.wallet_id WHERE w.user_id = $1`,
      [party.userId],
    );
    const tx = await pool.query(
      `INSERT INTO ledger_transaction (reference, memo, idempotency, fingerprint)
       VALUES (gen_random_uuid()::text, 'opening balance', $1, $1) RETURNING id`,
      [`fund-${party.userId}`],
    );
    await pool.query(
      `INSERT INTO ledger_entry (transaction_id, account_id, account_type, direction, amount, asset_symbol)
       VALUES ($1, $2, 'AVAILABLE', 'CREDIT', $3, 'USDT'),
              ($1, NULL, 'EXTERNAL', 'DEBIT', $3, 'USDT')`,
      [
        (tx.rows[0] as { id: string }).id,
        (account.rows[0] as { id: string }).id,
        amount,
      ],
    );
  }

  function asUser(party: Party, method: 'post' | 'get', path: string) {
    return request(http)
      [method](path)
      .set('Authorization', `Bearer ${party.token}`);
  }

  async function freshCode(party: Party): Promise<string> {
    await pool.query(
      `UPDATE "user" SET mfa_last_counter = NULL WHERE id = $1`,
      [party.userId],
    );
    return totpCode(party.secret, timeCounter(Date.now()));
  }

  async function available(party: Party): Promise<string> {
    const res = await asUser(party, 'get', '/api/v1/wallet/balances').expect(
      200,
    );
    return data<Record<string, string>>(res).AVAILABLE;
  }

  /**
   * Over the auto-approve ceiling (100 USDT), so it waits for a human — and
   * small enough that seven of them stay inside one user's rolling daily cap
   * (`withdrawal.dailyCapUsdt`, 1000). Only a rejected withdrawal releases its
   * capacity, so the six that stand here have to sum under that, or this desk
   * suite starts failing on a limit it is not testing.
   */
  async function queueWithdrawal(amount: string, key: string): Promise<string> {
    const res = await asUser(customer, 'post', '/api/v1/wallet/withdrawals')
      .set('Idempotency-Key', key)
      .send({ address: DESTINATION, amount, code: await freshCode(customer) })
      .expect(201);
    const row = data<{ id: string; status: string }>(res);
    expect(row.status).toBe('QUEUED');
    return row.id;
  }

  it('lists a queued withdrawal for the desk', async () => {
    const id = await queueWithdrawal('110', 'review-list');

    const res = await asUser(admin, 'get', '/api/v1/admin/withdrawals').expect(
      200,
    );
    const queue = data<{ id: string; status: string; amount: string }[]>(res);

    expect(queue.map((w) => w.id)).toContain(id);
  });

  /**
   * The whole point. Before this route existed the money stopped here: no
   * approval, and the payout job only ever reads APPROVED.
   */
  it('approves a queued withdrawal so the payout job can see it', async () => {
    const id = await queueWithdrawal('120', 'review-approve');

    const res = await asUser(
      admin,
      'post',
      `/api/v1/admin/withdrawals/${id}/approve`,
    )
      .send({ reason: 'KYC checked against the bank record' })
      .expect(201);

    expect(data<{ status: string }>(res).status).toBe('APPROVED');

    // Approval clears it for sending; it does not release the lock, because
    // the money has not gone anywhere yet.
    const row = await pool.query(
      `SELECT status, review_reason, reviewed_by FROM withdrawal WHERE id = $1`,
      [id],
    );
    expect(row.rows[0]).toMatchObject({
      status: 'APPROVED',
      reviewed_by: admin.userId,
    });
  });

  it('refusing one returns the money to the customer', async () => {
    const before = await available(customer);
    const id = await queueWithdrawal('130', 'review-reject');

    const held = await available(customer);
    expect(held).not.toBe(before);

    await asUser(admin, 'post', `/api/v1/admin/withdrawals/${id}/reject`)
      .send({ reason: 'destination belongs to a sanctioned exchange' })
      .expect(201);

    // Amount AND fee come back — a refused withdrawal costs the customer
    // nothing (PRD §5 rule 1: a compensating journal, never a balance edit).
    expect(await available(customer)).toBe(before);
  });

  it('refuses a decision with no reason, because the audit log reads it', async () => {
    const id = await queueWithdrawal('140', 'review-blank');

    await asUser(admin, 'post', `/api/v1/admin/withdrawals/${id}/approve`)
      .send({ reason: '   ' })
      .expect(400);

    const row = await pool.query(
      `SELECT status FROM withdrawal WHERE id = $1`,
      [id],
    );
    expect((row.rows[0] as { status: string }).status).toBe('QUEUED');
  });

  /**
   * PRD §9.2. Reading the queue is support's job; releasing money is not.
   * A support account able to approve its own withdrawal is the insider path
   * this split exists to close.
   */
  it('lets support read the queue but not approve', async () => {
    const id = await queueWithdrawal('150', 'review-support');

    await asUser(support, 'get', '/api/v1/admin/withdrawals').expect(200);

    await asUser(support, 'post', `/api/v1/admin/withdrawals/${id}/approve`)
      .send({ reason: 'trying it on' })
      .expect(403);
  });

  it('refuses an ordinary customer outright', async () => {
    const id = await queueWithdrawal('160', 'review-customer');

    await asUser(customer, 'get', '/api/v1/admin/withdrawals').expect(403);
    await asUser(customer, 'post', `/api/v1/admin/withdrawals/${id}/approve`)
      .send({ reason: 'mine now' })
      .expect(403);
  });

  it('will not review the same withdrawal twice', async () => {
    const id = await queueWithdrawal('170', 'review-twice');

    await asUser(admin, 'post', `/api/v1/admin/withdrawals/${id}/reject`)
      .send({ reason: 'first decision' })
      .expect(201);

    await asUser(admin, 'post', `/api/v1/admin/withdrawals/${id}/approve`)
      .send({ reason: 'second thoughts' })
      .expect(409);
  });
});
