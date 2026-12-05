import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { NotificationService } from './notification.service';

let t: TestDb;
let notifications: NotificationService;
let userId: string;

beforeAll(() => {
  t = makeTestDb();
  notifications = new NotificationService(t.db);
}, 30000);

beforeEach(async () => {
  await t.reset();
  userId = await seedUser(t.pool, 'notified@example.test');
});

afterAll(async () => {
  await t.close();
});

async function rows() {
  const r = await t.pool.query(
    `SELECT type, title, body, email_state, attempts, read_at
       FROM notification ORDER BY created_at`,
  );
  return r.rows as {
    type: string;
    title: string;
    body: string;
    email_state: string;
    attempts: number;
    read_at: string | null;
  }[];
}

describe('writing a notification (PRD §10)', () => {
  it('writes a row the user can read back', async () => {
    await notifications.post({
      userId,
      type: 'DEPOSIT',
      title: 'Deposit credited',
      body: '150.000000000000000000 USDT is available.',
    });

    expect(await rows()).toEqual([
      expect.objectContaining({
        type: 'DEPOSIT',
        title: 'Deposit credited',
        read_at: null,
      }),
    ]);
  });

  /**
   * Review Focus #1. The whole point of the outbox: a notification that
   * survives a rolled-back journal is a message about money that did not
   * move. It has to be impossible, not merely unlikely.
   */
  it('is rolled back with the transaction that wrote it', async () => {
    await expect(
      t.db.transaction(async (tx) => {
        await notifications.post(
          { userId, type: 'SETTLEMENT', title: 'Order complete', body: 'x' },
          tx,
        );
        throw new Error('the journal failed');
      }),
    ).rejects.toThrow('the journal failed');

    expect(await rows()).toEqual([]);
  });

  it('commits with the transaction that wrote it', async () => {
    await t.db.transaction(async (tx) => {
      await notifications.post(
        { userId, type: 'SETTLEMENT', title: 'Order complete', body: 'x' },
        tx,
      );
    });

    expect(await rows()).toHaveLength(1);
  });

  /** PRD §5.1: a notification renders a server string, it never computes one. */
  it('stores the amount exactly as the ledger holds it', async () => {
    await notifications.post({
      userId,
      type: 'DEPOSIT',
      title: 'Deposit credited',
      body: '0.000000000000000001 USDT is available.',
    });

    expect((await rows())[0].body).toContain('0.000000000000000001');
  });
});

describe('the email leg', () => {
  it('is not queued unless the caller asks for it', async () => {
    await notifications.post({
      userId,
      type: 'SETTLEMENT',
      title: 'Order complete',
      body: 'x',
    });

    expect((await rows())[0].email_state).toBe('NONE');
  });

  it('is queued as PENDING when the caller asks for it', async () => {
    await notifications.post({
      userId,
      type: 'DEPOSIT',
      title: 'Deposit credited',
      body: 'x',
      email: true,
    });

    expect((await rows())[0]).toMatchObject({
      email_state: 'PENDING',
      attempts: 0,
    });
  });
});
