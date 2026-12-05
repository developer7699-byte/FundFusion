import { type EmailSender, PermanentEmailError } from '../auth/v1/email-sender';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { DeliveryService } from './delivery.service';
import { NotificationService } from './notification.service';

class FakeEmail implements EmailSender {
  sent: { to: string; subject: string }[] = [];
  failFor: string | null = null;
  failAlways = false;
  permanently = false;

  send(to: string, subject: string): Promise<void> {
    if (this.failAlways || (this.failFor && subject.includes(this.failFor))) {
      return Promise.reject(
        this.permanently
          ? new PermanentEmailError('that address will never accept it')
          : new Error('the provider refused it'),
      );
    }
    this.sent.push({ to, subject });
    return Promise.resolve();
  }
}

let t: TestDb;
let notifications: NotificationService;
let email: FakeEmail;
let delivery: DeliveryService;
let userId: string;

beforeAll(() => {
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  await t.reset();
  userId = await seedUser(t.pool, 'reader@example.test');
  notifications = new NotificationService(t.db);
  email = new FakeEmail();
  delivery = new DeliveryService(t.db, email);
});

afterAll(async () => {
  await t.close();
});

async function queue(title: string, wantEmail = true) {
  await notifications.post({
    userId,
    type: 'DEPOSIT',
    title,
    body: 'body',
    email: wantEmail,
  });
}

async function state(title: string) {
  const r = await t.pool.query<{
    email_state: string;
    attempts: number;
    delivered_at: string | null;
    due_in_future: boolean;
  }>(
    `SELECT email_state, attempts, delivered_at, next_attempt_at > now() AS due_in_future
       FROM notification WHERE title = $1`,
    [title],
  );
  return r.rows[0];
}

describe('draining the outbox (PRD §10)', () => {
  it('sends a queued row and marks it SENT', async () => {
    await queue('Deposit credited');

    const result = await delivery.deliverOnce();

    expect(result.sent).toBe(1);
    expect(email.sent).toEqual([
      { to: 'reader@example.test', subject: 'Deposit credited' },
    ]);
    expect(await state('Deposit credited')).toMatchObject({
      email_state: 'SENT',
    });
    expect((await state('Deposit credited')).delivered_at).not.toBeNull();
  });

  /** Review Focus #2. A receipt sent twice is a support ticket. */
  it('never sends the same row twice', async () => {
    await queue('Deposit credited');

    await delivery.deliverOnce();
    await delivery.deliverOnce();

    expect(email.sent).toHaveLength(1);
  });

  it('leaves in-app-only rows alone', async () => {
    await queue('No email wanted', false);

    const result = await delivery.deliverOnce();

    expect(result.sent).toBe(0);
    expect(email.sent).toEqual([]);
    expect(await state('No email wanted')).toMatchObject({
      email_state: 'NONE',
    });
  });

  it('counts the attempt before sending, so a crash mid-send cannot loop', async () => {
    await queue('Deposit credited');
    email.failAlways = true;

    await delivery.deliverOnce();

    expect(await state('Deposit credited')).toMatchObject({
      email_state: 'PENDING',
      attempts: 1,
      due_in_future: true,
    });
  });

  it('does not retry a failed row until its backoff has passed', async () => {
    await queue('Deposit credited');
    email.failAlways = true;
    await delivery.deliverOnce();
    email.failAlways = false;

    const result = await delivery.deliverOnce();

    expect(result.sent).toBe(0);
    expect(email.sent).toEqual([]);
  });

  it('retries once the backoff has passed', async () => {
    await queue('Deposit credited');
    email.failAlways = true;
    await delivery.deliverOnce();
    email.failAlways = false;
    await t.pool.query(`UPDATE notification SET next_attempt_at = now()`);

    const result = await delivery.deliverOnce();

    expect(result.sent).toBe(1);
    expect(await state('Deposit credited')).toMatchObject({
      email_state: 'SENT',
      attempts: 2,
    });
  });

  /** A dead letter, not an infinite retry. Someone has to be able to find it. */
  it('gives up after the attempt limit and marks the row FAILED', async () => {
    await queue('Deposit credited');
    email.failAlways = true;

    for (let i = 0; i < DeliveryService.MAX_ATTEMPTS; i++) {
      await t.pool.query(`UPDATE notification SET next_attempt_at = now()`);
      await delivery.deliverOnce();
    }

    expect(await state('Deposit credited')).toMatchObject({
      email_state: 'FAILED',
      attempts: DeliveryService.MAX_ATTEMPTS,
    });
  });

  /**
   * With no verified sending domain, Resend answers "you can only send to
   * your own address" — and will answer it identically in an hour. Spending
   * four more attempts and an hour of backoff on that is how a real reason
   * gets buried under repeats of itself.
   */
  it('dead-letters a permanent failure on the first attempt', async () => {
    await queue('Deposit credited');
    email.failAlways = true;
    email.permanently = true;

    const result = await delivery.deliverOnce();

    expect(result.failed).toBe(1);
    expect(await state('Deposit credited')).toMatchObject({
      email_state: 'FAILED',
      attempts: 1,
    });
  });

  it('still retries an ordinary failure rather than dead-lettering it', async () => {
    await queue('Deposit credited');
    email.failAlways = true;

    await delivery.deliverOnce();

    expect(await state('Deposit credited')).toMatchObject({
      email_state: 'PENDING',
    });
  });

  /** Review Focus #5: one bad row must not stop the queue. */
  it('keeps delivering after one row fails', async () => {
    await queue('Good one');
    await queue('Bad one');
    email.failFor = 'Bad one';

    const result = await delivery.deliverOnce();

    expect(result.sent).toBe(1);
    expect(result.failed).toBe(1);
    expect(email.sent.map((s) => s.subject)).toEqual(['Good one']);
  });

  it('caps how much one pass claims', async () => {
    for (let i = 0; i < DeliveryService.BATCH + 3; i++) {
      await queue(`Notice ${i}`);
    }

    const result = await delivery.deliverOnce();

    expect(result.sent).toBe(DeliveryService.BATCH);
  });

  /**
   * Review Focus #2, the multi-instance half. `SKIP LOCKED` is what makes a
   * second worker take different rows instead of waiting for the first or
   * sending the same ones.
   */
  it('lets a concurrent pass claim different rows', async () => {
    await queue('First');
    await queue('Second');
    const other = new DeliveryService(t.db, email, 1);

    const [a, b] = await Promise.all([
      new DeliveryService(t.db, email, 1).deliverOnce(),
      other.deliverOnce(),
    ]);

    expect(a.sent + b.sent).toBe(2);
    expect(email.sent).toHaveLength(2);
    expect(new Set(email.sent.map((s) => s.subject)).size).toBe(2);
  });
});
