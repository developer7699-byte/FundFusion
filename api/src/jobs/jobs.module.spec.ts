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
          return Promise.reject(new Error('provider timeout'));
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
    expect(logged.join(' ')).toMatch(/provider timeout/);
  });
});
