import { publicGiftCardOrder } from '../store/purchase.service';
import { publicRechargeOrder } from '../recharge/recharge.service';

/**
 * The store and recharge surfaces project their rows through one mapper each,
 * so the contract to pin is that the mapper forwards `displayId`.
 *
 * That the database puts a correctly-prefixed value in the column is proved in
 * `src/db/schema/display-id.spec.ts` against real Postgres; this is the other
 * half of the chain — the value reaching the wire rather than being dropped on
 * the way out.
 */
const CODE = /^[A-Z]{3}[0-9A-HJKMNP-TV-Z]{10}$/;

describe('display ids on the store and recharge shapes', () => {
  it('forwards the GFT code on a gift card order', () => {
    const view = publicGiftCardOrder({
      id: '3f1a9c42-7b6e-4d51-9a08-2c5de7f4b113',
      displayId: 'GFT7K2M9XQPTB',
    } as never);

    expect(view.displayId).toBe('GFT7K2M9XQPTB');
    expect(view.displayId).toMatch(CODE);
  });

  it('forwards the RCH code on a recharge order', () => {
    const view = publicRechargeOrder({
      id: '3f1a9c42-7b6e-4d51-9a08-2c5de7f4b113',
      displayId: 'RCH7K2M9XQPTB',
    } as never);

    expect(view.displayId).toBe('RCH7K2M9XQPTB');
    expect(view.displayId).toMatch(CODE);
  });

  it('does not leak the uuid into the code field', () => {
    const view = publicGiftCardOrder({
      id: '3f1a9c42-7b6e-4d51-9a08-2c5de7f4b113',
      displayId: 'GFT7K2M9XQPTB',
    } as never);

    expect(view.displayId).not.toBe(view.id);
  });
});
