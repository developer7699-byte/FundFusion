import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { makeTestDb, type TestDb } from '../ledger/test-db';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import { fixedSettings } from '../settings/platform-settings';
import { BrandRegistryService } from './brand-registry.service';
import { CatalogueService } from './catalogue.service';
import { CodeFingerprint } from './code-fingerprint';
import type { FulfilmentProvider } from './fulfilment.port';
import { SecretBox } from './secret-box';
import { VaultService, type ClaimedCard } from './vault.service';

/**
 * Rule 19, and the vault's half of PRD §15 item 4: two buyers reaching for
 * the same denomination at the same instant. `vault.service.spec.ts` proves
 * what `claim` picks; this file proves that two of them running at once
 * cannot pick the same row.
 *
 * PRD §5 rule 4 — never mock PostgreSQL here. The behaviour under test is
 * `FOR UPDATE SKIP LOCKED` against two live transactions on two live
 * connections, which is the database's and nothing else's. Both tests fail
 * if that clause is weakened: drop `SKIP LOCKED` and the second claim blocks
 * on the first instead of moving on (this file's barrier would never
 * release); drop `FOR UPDATE` and both claims hand back the same card,
 * because `claim` deliberately does not write `status` — the row still reads
 * `AVAILABLE` to the second caller until the caller that won it marks it
 * SOLD in its own transaction (Task 8).
 */

/** `claim` reaches neither the registry nor the catalogue — these exist only
 * because the constructor takes them, and every method throws to say so. */
const unusedProvider = new Proxy({} as FulfilmentProvider, {
  get: () => () => {
    throw new Error('claim touches no provider');
  },
});

const FACE_VALUE = '500.00';

let t: TestDb;
let vault: VaultService;

beforeAll(() => {
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  await t.reset();
  // store_brand and vault_card sit outside reset()'s list — see the note in
  // brand-registry.service.spec.ts.
  await t.pool.query(
    'TRUNCATE TABLE store_brand, vault_card RESTART IDENTITY CASCADE',
  );

  const settings = fixedSettings();
  vault = new VaultService(
    t.db,
    new BrandRegistryService(t.db, unusedProvider),
    new CatalogueService(
      unusedProvider,
      new RateService(new MockRateProvider(), settings),
      settings,
    ),
    new SecretBox(`k1:${Buffer.alloc(32, 7).toString('base64')}`),
    new CodeFingerprint(Buffer.alloc(32, 9).toString('base64')),
    new AuditService(t.db),
    settings,
  );
});

afterAll(async () => {
  await t.close();
});

async function seedBrand(): Promise<string> {
  const res = await t.pool.query(
    `INSERT INTO store_brand (slug, name, category, colour)
     VALUES ('own-stock', 'Own Stock Brand', 'Vault', '#123456')
     RETURNING id`,
  );
  return (res.rows[0] as { id: string }).id;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** One `AVAILABLE` card, expiring well outside the 30-day floor so the only
 * thing deciding who gets it is the lock. Same shape as the direct insert in
 * `vault.service.spec.ts`: every NOT NULL column filled with a throwaway. */
async function insertCard(
  brandId: string,
  expiryDays: number,
): Promise<string> {
  const res = await t.pool.query(
    `INSERT INTO vault_card (
       brand_id, face_value_inr, price_inr, cost_inr,
       secret_ciphertext, secret_nonce, secret_tag, secret_key_id,
       fingerprint, code_masked, has_pin, expires_at, batch_id
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     RETURNING id`,
    [
      brandId,
      FACE_VALUE,
      '480.00',
      '400.00',
      `ct-${randomUUID()}`,
      `nonce-${randomUUID()}`,
      `tag-${randomUUID()}`,
      'k1',
      randomUUID(),
      'MASK----',
      false,
      new Date(Date.now() + expiryDays * DAY_MS),
      randomUUID(),
    ],
  );
  return (res.rows[0] as { id: string }).id;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * Two claims for the same brand and denomination, overlapping for real: the
 * first holds its transaction — and so its row lock — open until the second
 * has finished claiming inside a transaction of its own, on a second pooled
 * connection. Without the overlap both calls would simply run in turn and
 * prove nothing.
 *
 * The wait is bounded because the failure this file is guarding against is a
 * block, not a wrong answer: a `claim` that waited on the winner's lock would
 * otherwise hang here until Jest's own timeout, with nothing on screen saying
 * why.
 */
async function claimTwiceAtOnce(
  brandId: string,
): Promise<[ClaimedCard | null, ClaimedCard | null]> {
  const now = Date.now();
  const firstHasClaimed = deferred();
  const secondIsDone = deferred();

  const first = t.db.transaction(async (tx) => {
    const card = await vault.claim(tx, brandId, FACE_VALUE, now);
    firstHasClaimed.resolve();

    let blocked: NodeJS.Timeout;
    try {
      await Promise.race([
        secondIsDone.promise,
        new Promise((_, reject) => {
          blocked = setTimeout(
            () =>
              reject(
                new Error(
                  'the second claim never returned — it is blocking on the first claim’s row lock',
                ),
              ),
            5_000,
          );
        }),
      ]);
    } finally {
      // Cleared on the ordinary path too, or the timer outlives the run and
      // Jest hangs on to the process waiting for it.
      clearTimeout(blocked!);
    }
    return card;
  });

  const second = firstHasClaimed.promise.then(() =>
    t.db.transaction(async (tx) => {
      try {
        return await vault.claim(tx, brandId, FACE_VALUE, now);
      } finally {
        secondIsDone.resolve();
      }
    }),
  );

  return Promise.all([first, second]);
}

describe('two claims at the same instant', () => {
  it('gives the last card of a denomination to exactly one of two concurrent claims', async () => {
    const brandId = await seedBrand();
    const theOnlyCard = await insertCard(brandId, 60);

    const [first, second] = await claimTwiceAtOnce(brandId);

    expect(first?.id).toBe(theOnlyCard);
    expect(second).toBeNull();
  });

  it('lets the loser claim the next card rather than blocking on the winner', async () => {
    const brandId = await seedBrand();
    const earliest = await insertCard(brandId, 60);
    const next = await insertCard(brandId, 90);

    const [first, second] = await claimTwiceAtOnce(brandId);

    // Rule 20 still holds under contention: the winner takes the earliest
    // expiry, and the second claim takes the next one down the ordering
    // rather than waiting for a row it is never going to get.
    expect(first?.id).toBe(earliest);
    expect(second?.id).toBe(next);
  });
});
