import { makeTestDb, type TestDb } from '../ledger/test-db';

/**
 * PRD §13.4: never mock PostgreSQL here. The behaviour under test IS the
 * database — `gen_display_id` is a SQL function, and whether it is volatile
 * is a property only the planner can answer.
 */
let t: TestDb;

beforeAll(() => {
  t = makeTestDb();
}, 30000);

afterAll(async () => {
  await t.close();
});

describe('gen_display_id', () => {
  it('returns a prefixed ten-character Crockford code', async () => {
    const r = await t.pool.query<{ c: string }>(
      `SELECT gen_display_id('ORD') AS c`,
    );
    expect(r.rows[0].c).toMatch(/^ORD[0-9A-HJKMNP-TV-Z]{10}$/);
  });

  it('never emits I, L, O or U', async () => {
    const r = await t.pool.query<{ c: string }>(
      `SELECT string_agg(gen_display_id(''), '') AS c
       FROM generate_series(1, 200)`,
    );
    expect(r.rows[0].c).toHaveLength(2000);
    expect(r.rows[0].c).not.toMatch(/[ILOU]/);
  });

  it('is volatile — a thousand calls in one statement give a thousand codes', async () => {
    const r = await t.pool.query<{ n: string }>(
      `SELECT count(DISTINCT gen_display_id('ORD')) AS n
       FROM generate_series(1, 1000)`,
    );
    expect(r.rows[0].n).toBe('1000');
  });
});
