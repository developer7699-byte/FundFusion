import { RooterAdapter } from './rooter.adapter';

const BASE_URL = 'https://rooter.example.test';
const SECRET = 'website-secret-xyz';

/**
 * One pack, reused across tests, built from the real Flipkart-shaped trap
 * documented in rooter-observed-api.md: label AND denomination both carry our
 * cost, and the catalogue repeats rooter_payable_price / margin_percent /
 * net_profit. Numbers are simplified so the face value rounds to a clean
 * "₹10" label while keeping cost and price distinct and round-trippable.
 */
const PACK_JSON = {
  pack_id: 14894,
  label: '10 ₹9.75 ₹10 -2.5%',
  denomination: '10 ₹9.75 ₹10 -2.5%',
  face_value: 10,
  rooter_payable_price: 9.75,
  rooter_discount_percent: 2.5,
  margin_percent: 1.0,
  customer_price: 9.85,
  in_stock: true,
  updated_at: '2026-12-08T18:02:34.280968',
};

function catalogJsonWithPacks(packs: unknown[]) {
  return {
    global_margin_percent: 1.0,
    sync_status: {
      is_running: false,
      interval_minutes: 10,
      is_stale: false,
      last_successful_sync_at: '2026-12-08T18:02:46.953694+00:00',
      last_run: null,
    },
    products: [
      {
        product_id: 7,
        keyword: 'flipkart',
        name: 'Flipkart Gift Card',
        category: 'Shopping',
        stock_status: 'in_stock',
        is_out_of_stock: false,
        in_stock_pack_count: packs.length,
        out_of_stock_pack_count: 0,
        allow_custom: false,
        min_custom: null,
        max_custom: null,
        requires_uid: false,
        uid_label: null,
        is_topup_mode: false,
        margin_percent: 1.0,
        margin_is_custom_override: false,
        last_synced_at: '2026-12-08T18:02:34.280968',
        packs,
      },
    ],
  };
}

const ORDER_JSON = {
  order_id: 'ord-14894',
  status: 'COMPLETED',
  code: 'CODE123',
  pin: 'PIN456',
  error_code: null,
  rooter_payable_price: 9.75,
  margin_percent: 1.0,
  net_profit: 0.1,
};

/** Records every call and answers canned JSON keyed by method + path. */
function makeStubFetch(responses: {
  catalog?: unknown;
  order?: unknown;
  createOrder?: unknown;
}) {
  const calls: Array<{
    url: string;
    method: string;
    headers: Record<string, string>;
    body: unknown;
  }> = [];

  // This stub matches `typeof fetch`'s async signature so it can stand in
  // for it, but every response below is already in memory — there is
  // nothing to await.
  // eslint-disable-next-line @typescript-eslint/require-await
  const stub = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (init?.headers) {
      for (const [k, v] of Object.entries(
        init.headers as Record<string, string>,
      )) {
        headers[k.toLowerCase()] = v;
      }
    }
    // Recorded for assertions only, never typed against a real shape — cast
    // away `JSON.parse`'s `any` rather than leave it to flow unsafely into
    // `calls`, which already declares this field `unknown`.
    const body =
      typeof init?.body === 'string'
        ? (JSON.parse(init.body) as unknown)
        : undefined;
    calls.push({ url, method, headers, body });

    const path = new URL(url).pathname;

    if (method === 'GET' && path === '/api/v1/catalog') {
      return jsonResponse(
        responses.catalog ?? catalogJsonWithPacks([PACK_JSON]),
      );
    }
    if (method === 'GET' && /^\/api\/v1\/orders\/.+/.test(path)) {
      return jsonResponse(responses.order ?? ORDER_JSON);
    }
    if (method === 'POST' && path === '/api/v1/orders') {
      return jsonResponse(responses.createOrder ?? ORDER_JSON);
    }
    throw new Error(`stub fetch: no canned response for ${method} ${path}`);
  });

  return { stub: stub as unknown as typeof fetch, calls };
}

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    // `Response.json()` is async; this stub's body is already in memory,
    // so there is nothing to await.
    // eslint-disable-next-line @typescript-eslint/require-await
    json: async () => body,
  } as Response;
}

describe('RooterAdapter', () => {
  it('strips every cost field and the provider label from the catalogue', async () => {
    const { stub } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    const c = await adapter.catalogue();
    const json = JSON.stringify(c);
    expect(json).not.toContain('9.75');
    expect(json).not.toContain('margin');
    expect(c.products[0].packs[0].label).toBe('₹10');
    expect(c.products[0].packs[0].priceInr).toBe('9.85');
  });

  it('keeps the cost only on packForOrder', async () => {
    const { stub } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await expect(adapter.packForOrder(14894)).resolves.toMatchObject({
      costInr: '9.75',
      priceInr: '9.85',
    });
  });

  it('sends the website secret as x-api-secret and never as x-admin-secret', async () => {
    const { stub, calls } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await adapter.catalogue();
    await adapter.createOrder({
      packId: 14894,
      productKeyword: 'flipkart',
      amountInr: '735.00',
      externalOrderId: 'e1',
      idempotencyKey: 'k1',
    });
    await adapter.readOrder('ord-14894');

    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.headers['x-api-secret']).toBe(SECRET);
      expect(call.headers['x-admin-secret']).toBeUndefined();
    }
  });

  it('never calls a path under /api/v1/admin', async () => {
    const { stub, calls } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await adapter.catalogue();
    await adapter.createOrder({
      packId: 14894,
      productKeyword: 'flipkart',
      amountInr: '735.00',
      externalOrderId: 'e1',
      idempotencyKey: 'k1',
    });
    await adapter.readOrder('ord-14894');

    for (const call of calls) {
      expect(new URL(call.url).pathname).not.toMatch(/^\/api\/v1\/admin/);
    }
  });

  it('maps the provider states onto ProviderOrderState unchanged', async () => {
    const states = [
      'PENDING',
      'PROCESSING',
      'COMPLETED',
      'FAILED',
      'MANUAL_REVIEW',
    ] as const;
    for (const status of states) {
      const { stub } = makeStubFetch({ order: { ...ORDER_JSON, status } });
      const adapter = new RooterAdapter({
        baseUrl: BASE_URL,
        secret: SECRET,
        fetch: stub,
      });
      const order = await adapter.readOrder('ord-14894');
      expect(order.state).toBe(status);
    }
  });

  it('throws on an order status it does not recognise, rather than passing it through', async () => {
    const { stub } = makeStubFetch({
      order: { ...ORDER_JSON, status: 'SOMETHING_NEW' },
    });
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await expect(adapter.readOrder('ord-14894')).rejects.toThrow(/status/i);
  });

  it('always sends payment_verified: true on createOrder — the port has no field to say otherwise', async () => {
    const { stub, calls } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await adapter.createOrder({
      packId: 14894,
      productKeyword: 'flipkart',
      amountInr: '735.00',
      externalOrderId: 'e1',
      idempotencyKey: 'k1',
    });

    const createCall = calls.find(
      (c) => c.method === 'POST' && c.url.includes('/api/v1/orders'),
    );
    expect(createCall?.body).toMatchObject({ payment_verified: true });
  });

  it('strips rooter_payable_price, margin_percent and net_profit from an order read', async () => {
    const { stub } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    const o = await adapter.readOrder('ord-14894');
    expect(JSON.stringify(o)).not.toMatch(/payable|margin|profit/i);
  });

  it('throws rather than returning a partial catalogue when a pack price will not round-trip', async () => {
    const badPack = {
      ...PACK_JSON,
      pack_id: 1,
      customer_price: 858.0600000000001,
    };
    const { stub } = makeStubFetch({
      catalog: catalogJsonWithPacks([PACK_JSON, badPack]),
    });
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await expect(adapter.catalogue()).rejects.toThrow(/round-trip/i);
  });

  it('rejects rather than hanging forever when the provider never answers', async () => {
    // A real dead connection never resolves and never rejects on its own —
    // only the timeout does that. This stub mirrors exactly that: it settles
    // only if the signal passed to `fetch` aborts, same as real `fetch` would.
    const neverResolves: typeof fetch = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      })) as unknown as typeof fetch;

    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: neverResolves,
      timeoutMs: 10,
    });

    await expect(adapter.readOrder('ord-14894')).rejects.toThrow();
  });
});
