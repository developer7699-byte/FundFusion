import {
  MockFulfilmentAdapter,
  MOCK_HELD_PACK_ID,
  MOCK_FAIL_PACK_ID,
} from './mock-fulfilment.adapter';

describe('MockFulfilmentAdapter', () => {
  let adapter: MockFulfilmentAdapter;

  beforeEach(() => {
    adapter = new MockFulfilmentAdapter();
  });

  it('serves a frozen catalogue of four products across four categories', async () => {
    const c = await adapter.catalogue();
    expect(c.products).toHaveLength(4);
    expect(new Set(c.products.map((p) => p.category)).size).toBe(4);
  });

  it('exposes no cost field on any pack', async () => {
    const c = await adapter.catalogue();
    const keys = Object.keys(c.products[0].packs[0]);
    expect(keys).toEqual([
      'packId',
      'label',
      'faceValueInr',
      'priceInr',
      'inStock',
    ]);
  });

  it('builds its own label from the face value', async () => {
    const c = await adapter.catalogue();
    expect(c.products[0].packs[0].label).toBe('₹500');
  });

  it('drives an order PENDING then COMPLETED with a code and pin', async () => {
    const created = await adapter.createOrder({
      packId: 1,
      externalOrderId: 'e1',
      idempotencyKey: 'k1',
    });
    expect(created.state).toBe('PENDING');
    const settled = await adapter.readOrder(created.providerOrderId);
    expect(settled.state).toBe('COMPLETED');
    expect(settled.code).toMatch(/^MOCK-/);
  });

  it('returns MANUAL_REVIEW for the pack reserved to that outcome', async () => {
    const created = await adapter.createOrder({
      packId: MOCK_HELD_PACK_ID,
      externalOrderId: 'e2',
      idempotencyKey: 'k2',
    });
    await expect(
      adapter.readOrder(created.providerOrderId),
    ).resolves.toMatchObject({ state: 'MANUAL_REVIEW', code: null });
  });

  it('returns FAILED with INVALID_UID for the pack reserved to that outcome', async () => {
    const created = await adapter.createOrder({
      packId: MOCK_FAIL_PACK_ID,
      externalOrderId: 'e3',
      idempotencyKey: 'k3',
    });
    await expect(
      adapter.readOrder(created.providerOrderId),
    ).resolves.toMatchObject({ state: 'FAILED', errorCode: 'INVALID_UID' });
  });

  it('replays an idempotency key to the same provider order', async () => {
    const a = await adapter.createOrder({
      packId: 1,
      externalOrderId: 'e4',
      idempotencyKey: 'same',
    });
    const b = await adapter.createOrder({
      packId: 1,
      externalOrderId: 'e5',
      idempotencyKey: 'same',
    });
    expect(b.providerOrderId).toBe(a.providerOrderId);
  });
});
