import { makeTestDb, seedUser, type TestDb } from '../../ledger/test-db';
import { hasRole } from './roles';

let t: TestDb;

beforeAll(() => {
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  await t.reset();
});

afterAll(async () => {
  await t.close();
});

async function grantRole(userId: string, name: string): Promise<void> {
  await t.pool.query(
    `INSERT INTO role (name) VALUES ($1) ON CONFLICT (name) DO NOTHING`,
    [name],
  );
  await t.pool.query(
    `INSERT INTO user_role (user_id, role_id)
     SELECT $1, id FROM role WHERE name = $2`,
    [userId, name],
  );
}

describe('hasRole', () => {
  it('is true for a user holding the role, false otherwise', async () => {
    const adminId = await seedUser(t.pool, 'admin@example.test');
    await grantRole(adminId, 'SUPER_ADMIN');
    const supportId = await seedUser(t.pool, 'support@example.test');
    await grantRole(supportId, 'SUPPORT');
    const customerId = await seedUser(t.pool, 'customer@example.test');

    await expect(hasRole(t.db, adminId, 'SUPER_ADMIN')).resolves.toBe(true);
    await expect(hasRole(t.db, supportId, 'SUPPORT')).resolves.toBe(true);

    // Holding one role is not holding another.
    await expect(hasRole(t.db, supportId, 'SUPER_ADMIN')).resolves.toBe(false);
    await expect(hasRole(t.db, adminId, 'SUPPORT')).resolves.toBe(false);

    // A user with no role at all holds none.
    await expect(hasRole(t.db, customerId, 'SUPER_ADMIN')).resolves.toBe(false);
  });
});
