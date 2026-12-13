import { inr } from '../money/money';
import { inrFromProvider } from './provider-money';
import type {
  Catalogue,
  CreateOrderRequest,
  FulfilmentProvider,
  Pack,
  PackForOrder,
  Product,
  ProviderOrder,
  ProviderOrderState,
} from './fulfilment.port';

/**
 * Our own display string, built from the face value — never the provider's.
 * Rooter's own `label` and `denomination` fields both carry our cost right in
 * them (a Flipkart pack's label reads `"10 ₹9.75 ₹10 -2.5%"`, where ₹9.75 is
 * `rooter_payable_price`), so neither field is ever read, let alone passed
 * through a browser-facing type. Mirrors `buildLabel` in
 * mock-fulfilment.adapter.ts; kept as a private copy here rather than shared,
 * so each adapter's mapping stays self-contained and easy to audit on its own.
 */
function buildLabel(faceValueInr: string): string {
  const faceValue = inr(faceValueInr);
  const display = faceValue.isInteger()
    ? faceValue.toFixed(0)
    : faceValue.toFixed(2);
  return `₹${display}`;
}

/**
 * Wire shapes, named exactly as the provider's JSON keys so the field-by-field
 * mapping below reads as a translation table, not a guess. Only the keys this
 * adapter actually uses are declared — `label`, `denomination`,
 * `margin_percent`, `rooter_discount_percent`, `net_profit` and friends exist
 * on the real payload (per rooter-observed-api.md) but are deliberately never
 * typed here, so there is nothing for a careless `...pack` spread to pick up.
 */
interface RooterPackJson {
  pack_id: number;
  face_value: number;
  customer_price: number;
  rooter_payable_price: number;
  in_stock: boolean;
}

interface RooterProductJson {
  product_id: number;
  keyword: string;
  name: string;
  category: string;
  requires_uid: boolean;
  uid_label: string | null;
  packs: RooterPackJson[];
}

interface RooterSyncStatusJson {
  is_stale: boolean;
  last_successful_sync_at: string | null;
}

interface RooterCatalogJson {
  sync_status: RooterSyncStatusJson;
  products: RooterProductJson[];
}

/**
 * The order read/create response shape. **Not fully confirmed** — see
 * RECONCILE-WITH-LIVE-API in the task report. `status` is assumed to already
 * be spelled exactly as our `ProviderOrderState` (PENDING/PROCESSING/
 * COMPLETED/FAILED/MANUAL_REVIEW), per the task brief's instruction to map
 * provider states onto it unchanged — but that spelling was only ever
 * confirmed in prose, never shown verbatim in a captured JSON body, so
 * `status` is typed `string` here and validated at runtime by
 * {@link toProviderOrderState} rather than trusted at compile time.
 * `rooter_payable_price`, `margin_percent` and `net_profit` are known (from
 * rooter-observed-api.md) to repeat on this response; they are intentionally
 * left untyped here for the same reason as on the catalogue shape above.
 */
interface RooterOrderJson {
  order_id: string;
  status: string;
  code: string | null;
  pin: string | null;
  error_code: string | null;
}

const PROVIDER_ORDER_STATES: ReadonlySet<ProviderOrderState> = new Set([
  'PENDING',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
  'MANUAL_REVIEW',
]);

/**
 * Every money field in this file is validated at runtime
 * (`inrFromProvider`) rather than trusted at the type level; `status` gets
 * the same treatment. Throwing here on an unrecognised value is deliberately
 * louder than silently passing an unknown string through as if it were a
 * `ProviderOrderState` — code elsewhere in the system switches on this union
 * exhaustively, and a stray provider value would otherwise reach one of those
 * switches disguised as a value TypeScript had promised was one of five.
 */
function toProviderOrderState(status: string): ProviderOrderState {
  if (!PROVIDER_ORDER_STATES.has(status as ProviderOrderState)) {
    throw new Error(
      `Rooter order status "${status}" is not a recognised ProviderOrderState ` +
        `(expected one of PENDING, PROCESSING, COMPLETED, FAILED, MANUAL_REVIEW).`,
    );
  }
  return status as ProviderOrderState;
}

/**
 * Node's `fetch` has no default timeout, and `StoreSettlementService.advance`
 * calls into this adapter from inside a transaction that holds the
 * `gift_card_order` row (`FOR UPDATE`) and a pooled database connection —
 * not the customer's wallet balance, which is only locked afterwards, inside
 * `postDebit`'s own nested savepoint, once the provider's response is
 * already known. An unreachable provider — a dead TCP connection hangs far
 * longer than an HTTP error takes to arrive — would otherwise pin that order
 * row and connection for as long as the process lives. One named constant
 * rather than a bare number on every call site, so the bound is visible and
 * changed in one place.
 */
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

export interface RooterAdapterOptions {
  baseUrl: string;
  secret: string;
  /** Injected for tests; defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Overridable so a test can prove the bound without waiting ten seconds. */
  timeoutMs?: number;
}

/**
 * HTTP adapter for the Rooter gift-card fulfilment API. Built entirely from
 * `rooter-observed-api.md` — the live deployment has returned Railway's own
 * 404 since 2026-12-10 and could not be re-confirmed, so every wire-shape
 * assumption below is called out in the task report's RECONCILE-WITH-LIVE-API
 * list rather than treated as settled.
 *
 * The one rule every method here obeys: a provider object is never spread
 * into one of ours. Every field lands by explicit assignment, because that is
 * what stops a cost field (or anything else the provider bolts on later) from
 * silently surviving onto a browser-facing type.
 */
export class RooterAdapter implements FulfilmentProvider {
  private readonly baseUrl: string;
  private readonly secret: string;
  private readonly doFetch: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opts: RooterAdapterOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.secret = opts.secret;
    this.doFetch = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    // A single header, x-api-secret, decides website-vs-admin on the
    // provider's side (rooter-observed-api.md). We hold only the website
    // secret and never send anything under an x-admin-secret name.
    return { 'x-api-secret': this.secret, ...extra };
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await this.doFetch(`${this.baseUrl}${path}`, {
      method: 'GET',
      headers: this.authHeaders(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Rooter GET ${path} failed with status ${res.status}.`);
    }
    return (await res.json()) as T;
  }

  private async postJson<T>(
    path: string,
    body: unknown,
    idempotencyKey: string,
  ): Promise<T> {
    const res = await this.doFetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: this.authHeaders({
        'content-type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`Rooter POST ${path} failed with status ${res.status}.`);
    }
    return (await res.json()) as T;
  }

  private toPack(json: RooterPackJson): Pack {
    // Field by field, on purpose: face_value and customer_price are the only
    // two provider fields a browser-facing Pack is allowed to carry. label is
    // built from our own face value, never read off the provider's label or
    // denomination strings, both of which embed our cost.
    const faceValueInr = inrFromProvider(json.face_value);
    return {
      packId: json.pack_id,
      label: buildLabel(faceValueInr),
      faceValueInr,
      priceInr: inrFromProvider(json.customer_price),
      inStock: json.in_stock,
    };
  }

  private async fetchCatalogJson(): Promise<RooterCatalogJson> {
    return this.getJson<RooterCatalogJson>('/api/v1/catalog');
  }

  async catalogue(): Promise<Catalogue> {
    const data = await this.fetchCatalogJson();
    // .map over packs is intentionally not wrapped in a try/catch per pack:
    // one pack whose price will not round-trip through NUMERIC(20,2) throws
    // and aborts the whole catalogue read, rather than silently serving a
    // catalogue with that pack missing (brief step 2, last test).
    const products: Product[] = data.products.map((p) => ({
      productId: p.product_id,
      keyword: p.keyword,
      name: p.name,
      category: p.category,
      requiresUid: p.requires_uid,
      uidLabel: p.uid_label,
      packs: p.packs.map((pack) => this.toPack(pack)),
    }));

    return {
      products,
      isStale: data.sync_status.is_stale,
      syncedAt: data.sync_status.last_successful_sync_at
        ? new Date(data.sync_status.last_successful_sync_at)
        : null,
    };
  }

  async packForOrder(packId: number): Promise<PackForOrder | null> {
    // No documented per-pack lookup route beyond GET /api/v1/catalog/{id},
    // which needs a product id we don't have for a bare pack id. Reading the
    // whole catalogue and searching it is the same shape the in-memory mock
    // uses (its packIndex), and reuses the exact field mapping toPack already
    // validates.
    const data = await this.fetchCatalogJson();
    for (const product of data.products) {
      const pack = product.packs.find((p) => p.pack_id === packId);
      if (!pack) continue;
      return {
        ...this.toPack(pack),
        productId: product.product_id,
        productName: product.name,
        keyword: product.keyword,
        costInr: inrFromProvider(pack.rooter_payable_price),
        requiresUid: product.requires_uid,
      };
    }
    return null;
  }

  async createOrder(req: CreateOrderRequest): Promise<ProviderOrder> {
    // Confirmed fields only (rooter-observed-api.md): external_order_id,
    // payment_verified, and gaming_uid for UID products. pack_id is this
    // adapter's own assumption about how the pack is identified in the
    // create body — see RECONCILE-WITH-LIVE-API.
    //
    // PRECONDITION this adapter asserts on the caller's behalf, not something
    // CreateOrderRequest can express: payment_verified is always sent as
    // true. There is no field on the port for a caller to say otherwise, and
    // there must not be one — the provider refuses payment_verified: false
    // with a 400, so a boolean a caller could flip to false would only
    // invite a request the provider rejects by design. Calling this method
    // IS the assertion that the customer's funds are already locked: the
    // purchase service (Task 7) must post the AVAILABLE -> LOCKED journal
    // entry before calling createOrder, never after. Calling createOrder
    // before taking the money would be lying to the provider.
    const body: Record<string, unknown> = {
      pack_id: req.packId,
      external_order_id: req.externalOrderId,
      payment_verified: true,
    };
    if (req.gamingUid !== undefined) {
      body.gaming_uid = req.gamingUid;
    }

    const data = await this.postJson<RooterOrderJson>(
      '/api/v1/orders',
      body,
      req.idempotencyKey,
    );
    return this.toProviderOrder(data);
  }

  async readOrder(providerOrderId: string): Promise<ProviderOrder> {
    const data = await this.getJson<RooterOrderJson>(
      `/api/v1/orders/${encodeURIComponent(providerOrderId)}`,
    );
    return this.toProviderOrder(data);
  }

  private toProviderOrder(data: RooterOrderJson): ProviderOrder {
    // Field by field again: rooter_payable_price, margin_percent and
    // net_profit are documented to repeat on this response, and ProviderOrder
    // simply has no field for them to land on.
    return {
      providerOrderId: data.order_id,
      state: toProviderOrderState(data.status),
      code: data.code ?? null,
      pin: data.pin ?? null,
      errorCode: data.error_code ?? null,
    };
  }
}
