import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/current-user';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';

let t: TestDb;
let controller: NotificationController;
let notifications: NotificationService;
let me: string;
let someoneElse: string;

const as = (sub: string) => ({ sub }) as AuthUser;

beforeAll(() => {
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  await t.reset();
  me = await seedUser(t.pool, 'me@example.test');
  someoneElse = await seedUser(t.pool, 'them@example.test');
  notifications = new NotificationService(t.db);
  controller = new NotificationController(t.db);
});

afterAll(async () => {
  await t.close();
});

async function give(userId: string, title: string) {
  await notifications.post({ userId, type: 'DEPOSIT', title, body: 'b' });
  const r = await t.pool.query<{ id: string }>(
    `SELECT id FROM notification WHERE title = $1 AND user_id = $2`,
    [title, userId],
  );
  return r.rows[0].id;
}

describe('reading the centre (PRD §10, §13.5)', () => {
  it('lists my notifications, newest first', async () => {
    await give(me, 'older');
    await give(me, 'newer');

    const res = await controller.list(as(me));

    expect(res.data.rows.map((r) => r.title)).toEqual(['newer', 'older']);
  });

  /** Review Focus #3. In a demo where every account is yours, this is invisible. */
  it('never lists another user’s notifications', async () => {
    await give(someoneElse, 'theirs');
    await give(me, 'mine');

    const res = await controller.list(as(me));

    expect(res.data.rows.map((r) => r.title)).toEqual(['mine']);
  });

  it('counts only my unread ones', async () => {
    await give(someoneElse, 'theirs');
    await give(me, 'one');
    const read = await give(me, 'two');
    await controller.read(as(me), read);

    const res = await controller.list(as(me));

    expect(res.data.unreadCount).toBe(1);
  });

  it('caps the page size', async () => {
    for (let i = 0; i < 5; i++) await give(me, `n${i}`);

    const res = await controller.list(as(me), '3');

    expect(res.data.rows).toHaveLength(3);
  });

  it('refuses a nonsense page size rather than guessing', async () => {
    await expect(controller.list(as(me), 'all')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('marking read', () => {
  it('marks one of mine read', async () => {
    const id = await give(me, 'mine');

    await controller.read(as(me), id);

    const res = await controller.list(as(me));
    expect(res.data.rows[0].readAt).not.toBeNull();
  });

  /** Review Focus #3, the write half. */
  it('refuses to mark another user’s notification read', async () => {
    const theirs = await give(someoneElse, 'theirs');

    await expect(controller.read(as(me), theirs)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    const still = await t.pool.query<{ read_at: string | null }>(
      `SELECT read_at FROM notification WHERE id = $1`,
      [theirs],
    );
    expect(still.rows[0].read_at).toBeNull();
  });

  it('marks all of mine and none of theirs', async () => {
    await give(me, 'a');
    await give(me, 'b');
    await give(someoneElse, 'theirs');

    const res = await controller.readAll(as(me));

    expect(res.data.marked).toBe(2);
    const theirs = await t.pool.query<{ read_at: string | null }>(
      `SELECT read_at FROM notification WHERE user_id = $1`,
      [someoneElse],
    );
    expect(theirs.rows[0].read_at).toBeNull();
  });
});
