/**
 * The seam between the store and whichever gift-card provider fulfils an
 * order. Rooter is the real provider (Task 4); a mock stands in until its
 * deployment is back (Task 3 here) and for every test downstream.
 */
export const FULFILMENT_PROVIDER = Symbol('FULFILMENT_PROVIDER');

export type ProviderOrderState =
  'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'MANUAL_REVIEW';

/** Browser-safe. There is deliberately no cost field on this type. */
export interface Pack {
  /**
   * Null for a denomination only our own vault holds: it was never packaged
   * by the provider, so there is no provider pack to point at. The provider
   * call still addresses a pack by this id, which is why it stays.
   */
  packId: number | null;
  /**
   * How the storefront and the purchase path address this option —
   * `<brandSlug>:<faceValueInr>`, built by `optionIdFor` in `vault.port.ts`.
   *
   * Optional here for the same reason `usdtAmount` is: an adapter returns a
   * provider pack and knows nothing about brands, so the field is stamped on
   * by `StorefrontService` once the pack has been placed under a brand. A
   * pack that reached a browser always carries one.
   */
  optionId?: string;
  /** Our label, built from faceValueInr. Never the provider's. */
  label: string;
  faceValueInr: string;
  priceInr: string;
  inStock: boolean;
  /**
   * An indicative USDT figure for this pack, computed server-side by
   * `CatalogueService` off `RateService.indicative()` — a provider pack and
   * `PackForOrder` carry no rate at all, so it is optional here and only
   * ever set once `browse()` has priced the pack. `null` means the rate
   * feed could not be trusted for this render; never a fallback number.
   */
  usdtAmount?: string | null;
}

export interface Product {
  /**
   * Null for a brand the provider has never carried, whose tile the vault
   * alone puts on the storefront. `giftCardOrder.productId` is nullable for
   * the same reason and says so at greater length.
   */
  productId: number | null;
  keyword: string;
  name: string;
  category: string;
  requiresUid: boolean;
  uidLabel: string | null;
  packs: Pack[];
}

export interface Catalogue {
  products: Product[];
  isStale: boolean;
  syncedAt: Date | null;
}

/** Server-only: carries the cost the COMPLETED journal splits on. */
export interface PackForOrder extends Pack {
  productId: number;
  productName: string;
  /**
   * The owning product's `keyword`. The engine's create call addresses a
   * product by this string and by nothing else, so it travels down onto the
   * pack the same way `requiresUid` does — the purchase path is handed a bare
   * pack id and has no product to read it from.
   */
  keyword: string;
  costInr: string;
  /**
   * The owning product's `requires_uid`, carried down onto the pack because
   * the purchase path is handed a bare pack id and has no product to read it
   * from. `browse()` already drops UID products from the catalogue, but pack
   * ids are small sequential integers, so the purchase path has to refuse
   * one on its own rather than trust that the screen never offered it.
   */
  requiresUid: boolean;
  /**
   * The owning product's `uid_label` — the game's own name for the ID, like
   * "Free Fire Player UID" or "BGMI Character ID". Carried down for the same
   * reason as `requiresUid`: the purchase path refuses a top-up with no ID
   * and the refusal has to name the field the customer was asked for, in the
   * provider's words rather than ours. Null for a voucher.
   */
  uidLabel: string | null;
}

export interface CreateOrderRequest {
  packId: number;
  /** The engine's `product_keyword`. Required: it answers 422 without one. */
  productKeyword: string;
  /**
   * The provider's payable price — our cost, frozen onto the order at
   * purchase. The engine echoes this back as the amount it expects to pay
   * and refuses the order if it has drifted beyond its own tolerance, which
   * is the whole point of sending a figure we agreed to rather than letting
   * it re-derive one.
   */
  amountInr: string;
  externalOrderId: string;
  idempotencyKey: string;
  gamingUid?: string;
  /**
   * Where the engine posts the signed terminal callback. Absent means it
   * posts nowhere and the sweep is the only path; it is never sent empty.
   */
  callbackUrl?: string;
}

export interface ProviderOrder {
  providerOrderId: string;
  state: ProviderOrderState;
  code: string | null;
  pin: string | null;
  errorCode: string | null;
}

export interface FulfilmentProvider {
  catalogue(): Promise<Catalogue>;
  packForOrder(packId: number): Promise<PackForOrder | null>;
  createOrder(req: CreateOrderRequest): Promise<ProviderOrder>;
  readOrder(providerOrderId: string): Promise<ProviderOrder>;
}
