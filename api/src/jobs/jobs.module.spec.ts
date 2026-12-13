import type { GiftCardOrder } from '../store/purchase.service';
import { sweepStoreOrders } from './jobs.module';

function order(id: string): GiftCardOrder {
  return { id } as GiftCardOrder;
}

/**
 * `pollStoreOrders`'s actual work: read `pending()` and `advance()` each one.
 *
 * The one thing worth a dedicated test here is isolation. `advance()` can
 * reject — a provider timeout, a network error, a row that cannot be
 * submitted — and a rejection on one order must never cost every order
 * behind it its turn that tick. Left unguarded, a single persistently broken
 * row would starve the whole queue.
 */
describe('sweepStoreOrders', () => {
  it('advances every pending order', async () => {
    const advanced: string[] = [];
    const settlement = {
      pending: () => Promise.resolve([order('a'), order('b')]),
      advance: (id: string) => {
        advanced.push(id);
        return Promise.resolve(order(id));
      },
    };

    await sweepStoreOrders(settlement, { error: () => {} });

    expect(advanced).toEqual(['a', 'b']);
  });

  it('isolates one failing order so the sweep reaches the rest', async () => {
    const advanced: string[] = [];
    const logged: string[] = [];
    const settlement = {
      pending: () => Promise.resolve([order('broken'), order('good')]),
      advance: (id: string) => {
        if (id === 'broken') {
          // Shaped like the error this actually catches: a Drizzle failure
          // carries the bound parameters of the statement in its message,
          // `provider_cost_inr` among them. The sweep logs the order id and
          // the error's name — never the message, which would relocate the
          // cost book into an unwatched log.
          return Promise.reject(
            new Error(
              'insert into "gift_card_order" ... params: 849.56, 858.06',
            ),
          );
        }
        advanced.push(id);
        return Promise.resolve(order(id));
      },
    };

    await expect(
      sweepStoreOrders(settlement, { error: (m) => logged.push(m) }),
    ).resolves.toBeUndefined();

    expect(advanced).toEqual(['good']);
    expect(logged.join(' ')).toMatch(/broken/);
    expect(logged.join(' ')).toMatch(/Error/);
    expect(logged.join(' ')).not.toMatch(/849\.56/);
  });

  it('advances the orders behind one whose status it cannot read', async () => {
    // Review Focus 4. The engine is a separate process on its own release
    // cadence: a version of it that adds a status our union has never seen
    // makes `RooterAdapter.toProviderOrderState` throw, and `advance`
    // rejects. That must cost that one order its turn — not every order
    // queued behind it, and not the ones already advanced ahead of it.
    const advanced: string[] = [];
    const logged: string[] = [];
    const settlement = {
      pending: () =>
        Promise.resolve([order('first'), order('unreadable'), order('third')]),
      advance: (id: string) => {
        if (id === 'unreadable') {
          return Promise.reject(
            new Error(
              'Rooter order status "AWAITING_RESTOCK" is not a recognised ' +
                'ProviderOrderState (expected one of PENDING, QUEUED_PAUSED, ' +
                'ALLOCATED, PROCESSING, COMPLETED, FAILED, MANUAL_REVIEW).',
            ),
          );
        }
        advanced.push(id);
        return Promise.resolve(order(id));
      },
    };

    await expect(
      sweepStoreOrders(settlement, { error: (m) => logged.push(m) }),
    ).resolves.toBeUndefined();

    expect(advanced).toEqual(['first', 'third']);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/unreadable/);
  });
});
