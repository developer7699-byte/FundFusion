import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { parseDisplayId } from './display-id';
import { DisplayIdService } from './display-id.service';

let t: TestDb;
let svc: DisplayIdService;

beforeAll(() => {
  t = makeTestDb();
  svc = new DisplayIdService(t.db);
}, 30000);

afterAll(async () => {
  await t.close();
});

describe('parseDisplayId', () => {
  it('reads the prefix off a well-formed code', () => {
    expect(parseDisplayId('ORD7K2M9XQPTB')).toEqual({ prefix: 'ORD' });
  });

  it('upper-cases before matching, so a pasted lowercase code still parses', () => {
    expect(parseDisplayId('ord7k2m9xqptb')).toEqual({ prefix: 'ORD' });
  });

  it('refuses a code carrying a letter the alphabet excludes', () => {
    // I, L, O and U are not in Crockford base32. A code containing one was
    // mistyped, and resolving it would be guessing at what was meant.
    expect(parseDisplayId('USRIIIIIIIIII')).toBeNull();
    expect(parseDisplayId('USRLLLLLLLLLL')).toBeNull();
  });

  it('refuses a uuid, a short code and an empty string', () => {
    expect(parseDisplayId('3f1a9c42-7b6e-4d51-9a08-2c5de7f4b113')).toBeNull();
    expect(parseDisplayId('ORD7K2M9')).toBeNull();
    expect(parseDisplayId('')).toBeNull();
  });
});

describe('DisplayIdService', () => {
  beforeEach(async () => {
    await t.reset();
  });

  it('resolves a code to the uuid of its row', async () => {
    const userId = await seedUser(t.pool, 'resolve@example.test');
    const r = await t.pool.query<{ display_id: string }>(
      `SELECT display_id FROM "user" WHERE id = $1`,
      [userId],
    );

    expect(await svc.resolve(r.rows[0].display_id)).toBe(userId);
  });

  it('resolves a lowercase code', async () => {
    const userId = await seedUser(t.pool, 'lower@example.test');
    const r = await t.pool.query<{ display_id: string }>(
      `SELECT display_id FROM "user" WHERE id = $1`,
      [userId],
    );

    expect(await svc.resolve(r.rows[0].display_id.toLowerCase())).toBe(userId);
  });

  it('returns null for a valid shape with an unknown prefix', async () => {
    // Must not throw, and must not try to query a table that does not exist.
    expect(await svc.resolve('ZZZ7K2M9XQPTB')).toBeNull();
  });

  it('returns null for a well-formed code with no row behind it', async () => {
    expect(await svc.resolve('USR7K2M9XQPTB')).toBeNull();
  });

  it('passes a uuid through resolveOrSelf unchanged', async () => {
    const userId = await seedUser(t.pool, 'passthrough@example.test');
    expect(await svc.resolveOrSelf(userId)).toBe(userId);
  });

  it('passes unrecognised input through resolveOrSelf unchanged', async () => {
    // The handler behind it already answers 404 for a nonsense id; inventing a
    // different error here would only add a second way to say the same thing.
    expect(await svc.resolveOrSelf('not-an-id')).toBe('not-an-id');
  });

  it('takes no caller and filters by nothing', async () => {
    // The resolver is NOT an authorization boundary. A code for any row
    // resolves; the handler's own ownership check is what refuses. Pinned here
    // so nobody later adds a caller parameter and starts trusting it.
    expect(DisplayIdService.prototype.resolve.length).toBe(1);
    expect(DisplayIdService.prototype.resolveOrSelf.length).toBe(1);
  });
});
