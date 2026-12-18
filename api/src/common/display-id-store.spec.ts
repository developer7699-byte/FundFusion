import { publicGiftCardOrder } from '../store/purchase.service';
import { publicRechargeOrder } from '../recharge/recharge.service';
import { VaultService } from '../store/vault.service';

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

describe('the vault card list names its sold order by code', () => {
  it('carries soldOrderDisplayId, not just the raw uuid', () => {
    // The admin vault list shows which order consumed a card. It had the
    // order's uuid, which is the thing this work removes from screens — and a
    // vault card is not an order, so the code has to come from the join.
    const card = (VaultService.prototype as unknown as {
      toPublicCard: (row: unknown, brand: unknown) => {
        displayId: string;
        soldOrderDisplayId: string | null;
      };
    }).toPublicCard(
      {
        id: '3f1a9c42-7b6e-4d51-9a08-2c5de7f4b113',
        displayId: 'VLT4P8T2N6VWXY',
        faceValueInr: '500.00',
        codeMasked: 'ABCD----',
        hasPin: false,
        expiresAt: null,
        status: 'SOLD',
        exposedAt: null,
        soldOrderId: '8b2e4d61-0c3a-4f72-9e15-6a7d8f2c4b90',
        soldOrderDisplayId: 'GFT7K2M9XQPTB',
        createdAt: new Date('2026-12-18T00:00:00.000Z'),
      },
      { slug: 'amazon', name: 'Amazon' },
    );

    expect(card.soldOrderDisplayId).toBe('GFT7K2M9XQPTB');
    expect(card.displayId).toBe('VLT4P8T2N6VWXY');
  });

  it('leaves soldOrderDisplayId null on a card nobody has bought', () => {
    const card = (VaultService.prototype as unknown as {
      toPublicCard: (row: unknown, brand: unknown) => {
        displayId: string;
        soldOrderDisplayId: string | null;
      };
    }).toPublicCard(
      {
        id: '3f1a9c42-7b6e-4d51-9a08-2c5de7f4b113',
        displayId: 'VLT4P8T2N6VWXY',
        faceValueInr: '500.00',
        codeMasked: 'ABCD----',
        hasPin: false,
        expiresAt: null,
        status: 'AVAILABLE',
        exposedAt: null,
        soldOrderId: null,
        soldOrderDisplayId: null,
        createdAt: new Date('2026-12-18T00:00:00.000Z'),
      },
      { slug: 'amazon', name: 'Amazon' },
    );

    expect(card.soldOrderDisplayId).toBeNull();
  });
});
