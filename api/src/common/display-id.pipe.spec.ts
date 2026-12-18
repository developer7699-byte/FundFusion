import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { DisplayIdService } from './display-id.service';
import { DisplayIdPipe } from './display-id.pipe';

let t: TestDb;
let pipe: DisplayIdPipe;

beforeAll(() => {
  t = makeTestDb();
  pipe = new DisplayIdPipe(new DisplayIdService(t.db));
}, 30000);

beforeEach(async () => {
  await t.reset();
});

afterAll(async () => {
  await t.close();
});

async function codeFor(userId: string): Promise<string> {
  const r = await t.pool.query<{ display_id: string }>(
    `SELECT display_id FROM "user" WHERE id = $1`,
    [userId],
  );
  return r.rows[0].display_id;
}

describe('DisplayIdPipe', () => {
  it('hands the handler a uuid when given a display id', async () => {
    const userId = await seedUser(t.pool, 'pipe@example.test');

    expect(await pipe.transform(await codeFor(userId))).toBe(userId);
  });

  it('hands a uuid straight through', async () => {
    const userId = await seedUser(t.pool, 'pipe-uuid@example.test');

    expect(await pipe.transform(userId)).toBe(userId);
  });

  it('hands an unknown code through unchanged, so the handler answers for it', async () => {
    // Not an error here: the handler behind the pipe already answers 404 for an
    // id matching nothing, and raising here would tell a prober which codes are
    // well-formed.
    expect(await pipe.transform('ORD7K2M9XQPTB')).toBe('ORD7K2M9XQPTB');
  });

  it('resolves a code for a record the caller does not own', async () => {
    // The pipe is NOT an authorization boundary and has no caller to check.
    // It converts an identifier; the handler's own ownership check then refuses
    // exactly as it would for the uuid. Resolve, then authorize.
    const other = await seedUser(t.pool, 'someone-else@example.test');

    expect(await pipe.transform(await codeFor(other))).toBe(other);
  });
});
