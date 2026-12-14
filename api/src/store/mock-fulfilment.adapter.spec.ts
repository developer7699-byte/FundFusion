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

  it('serves a frozen catalogue of four real products, plus the reserved one', async () => {
    const c = await adapter.catalogue();

    // Four sellable brands across four categories, and a fifth product that
    // exists only so a demo or a test can reach a terminal state on purpose.
    // It is listed rather than hidden because a purchase is addressed by
    // brand and face value, and an unlisted pack has no address.
    expect(c.products).toHaveLength(5);
    const real = c.products.filter((p) => p.keyword !== 'mock-terminal');
    expect(real).toHaveLength(4);
    expect(new Set(real.map((p) => p.category)).size).toBe(4);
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

  it('reports a keyword on a pack for order', async () => {
    const pack = await adapter.packForOrder(1);
    expect(pack!.keyword).toBe('google-play');
  });

  it('reports a keyword on the reserved packs too', async () => {
    // These hang off a product only for its name on the ledger memo, so a
    // keyword is the one field they could plausibly be missing — and the
    // engine's create call addresses a product by keyword and nothing else.
    const held = await adapter.packForOrder(MOCK_HELD_PACK_ID);
    const failed = await adapter.packForOrder(MOCK_FAIL_PACK_ID);
    expect(held!.keyword).toBe('mock-terminal');
    expect(failed!.keyword).toBe('mock-terminal');
  });

  it('drives an order PENDING then COMPLETED with a code and pin', async () => {
    const created = await adapter.createOrder({
      packId: 1,
      productKeyword: 'google-play',
      amountInr: '487.50',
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
      productKeyword: 'mock-terminal',
      amountInr: '4820.00',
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
      productKeyword: 'mock-terminal',
      amountInr: '960.00',
      externalOrderId: 'e3',
      idempotencyKey: 'k3',
    });
    await expect(
      adapter.readOrder(created.providerOrderId),
    ).resolves.toMatchObject({ state: 'FAILED', errorCode: 'INVALID_UID' });
  });

  it('completes a game top-up with no code, the way a real one arrives', async () => {
    // Pack 5 hangs off the `free-fire` product, whose `requiresUid` is true.
    // The engine answers such an order COMPLETED with `delivery_type:
    // "DIRECT_TOPUP"` and `code: None` — the delivery is the credit to the
    // player's account. A mock that handed back a code here would be the one
    // lie that matters: settlement's codeless path would never be exercised
    // by anyone running without an engine.
    const created = await adapter.createOrder({
      packId: 5,
      productKeyword: 'free-fire',
      amountInr: '96.00',
      externalOrderId: 'e6',
      idempotencyKey: 'k6',
      gamingUid: '1700000001',
    });

    await expect(
      adapter.readOrder(created.providerOrderId),
    ).resolves.toMatchObject({ state: 'COMPLETED', code: null, pin: null });
  });

  it('replays an idempotency key to the same provider order', async () => {
    const a = await adapter.createOrder({
      packId: 1,
      productKeyword: 'google-play',
      amountInr: '487.50',
      externalOrderId: 'e4',
      idempotencyKey: 'same',
    });
    const b = await adapter.createOrder({
      packId: 1,
      productKeyword: 'google-play',
      amountInr: '487.50',
      externalOrderId: 'e5',
      idempotencyKey: 'same',
    });
    expect(b.providerOrderId).toBe(a.providerOrderId);
  });
});
