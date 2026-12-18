import { makeTestDb, seedAsset, seedUser, type TestDb } from './test-db';

/**
 * The suite's own reset is load-bearing: every spec calls it in `beforeEach`,
 * and jest's default hook budget is 5000 ms. When it drifts past that, specs
 * fail with "Exceeded timeout of 5000 ms for a hook" and the failure looks like
 * a bug in whatever spec happened to be running.
 *
 * That is exactly what the fourteen new unique indexes caused: TRUNCATE
 * recreates a relation file per table AND per index, so on Docker's filesystem
 * reset went from ~680 ms to ~2250 ms median with a 5509 ms spike.
 */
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

describe('the test database reset', () => {
  it('empties every table in the public schema, not only the named ones', async () => {
    await seedAsset(t.pool);
    await seedUser(t.pool, 'reset@example.test');
    await t.pool.query(
      `INSERT INTO audit_log (action, entity, entity_id)
       VALUES ('RESET_TEST', 'test', gen_random_uuid()::text)`,
    );

    await t.reset();

    const tables = await t.pool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND tablename <> '__drizzle_migrations'`,
    );
    const counts = await t.pool.query<{ t: string; n: number }>(
      tables.rows
        .map((r) => `SELECT '${r.tablename}' AS t, count(*)::int AS n FROM "${r.tablename}"`)
        .join(' UNION ALL '),
    );

    expect(counts.rows.filter((r) => r.n > 0)).toEqual([]);
  });

  it('clears audit_log, whose trigger refuses an ordinary DELETE', async () => {
    // `audit_log_no_update` fires BEFORE DELETE OR UPDATE for each row, so a
    // plain DELETE is refused. The reset has to get past it to leave a clean
    // database — TRUNCATE did by bypassing row triggers, and the replacement
    // must too.
    await t.pool.query(
      `INSERT INTO audit_log (action, entity, entity_id)
       VALUES ('RESET_TRIGGER_TEST', 'test', gen_random_uuid()::text)`,
    );

    await expect(t.reset()).resolves.toBeUndefined();

    const left = await t.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_log`,
    );
    expect(left.rows[0].n).toBe(0);
  });

  it('stays well inside the 5000 ms hook budget every spec depends on', async () => {
    const worst = await (async () => {
      let max = 0;
      for (let i = 0; i < 5; i++) {
        const started = Date.now();
        await t.reset();
        max = Math.max(max, Date.now() - started);
      }
      return max;
    })();

    // Three orders of magnitude of headroom on the measured 1 ms, so this is a
    // regression alarm rather than a stopwatch.
    expect(worst).toBeLessThan(1000);
  });
});
