import { api, ApiError } from '@/lib/api'
import { newIdempotencyKey } from '@/lib/idempotency'

/** One priced pack within a product. Mirrors `Pack`
 *  (api/src/store/fulfilment.port.ts). Money is strings — the markup is
 *  already applied server-side, in `customerPriceInr`. */
export type GiftCardPack = {
  packId: number
  label: string
  faceValueInr: string
  priceInr: string
  inStock: boolean
}

/** Mirrors `Product` (api/src/store/fulfilment.port.ts). Browser-safe:
 *  carries no cost field. */
export type GiftCardProduct = {
  productId: number
  keyword: string
  name: string
  category: string
  requiresUid: boolean
  uidLabel: string | null
  packs: GiftCardPack[]
}

export type ProviderReachability = 'OK' | 'GRACE' | 'UNREACHABLE'

/** Mirrors `StoreController.browse()` — `GET /v1/store/catalogue`. */
export type Catalogue = {
  products: GiftCardProduct[]
  reachability: ProviderReachability
  isStale: boolean
}

/** Mirrors `PublicGiftCardOrder` (api/src/store/purchase.service.ts). Money
 *  is strings; dates arrive as ISO strings. Never carries a code — see
 *  `revealVoucher`. */
export type GiftCardOrder = {
  id: string
  source: string
  productId: number
  productName: string
  packId: number
  packLabel: string
  faceValueInr: string
  priceInr: string
  rateInr: string
  usdtAmount: string
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'MANUAL_REVIEW'
  errorCode: string | null
  createdAt: string
  updatedAt: string
}

/** What the screen displayed when the shopper tapped buy. Mirrors
 *  `BuyGiftCardDto` — both figures are the server-computed strings the
 *  catalogue handed back, passed through untouched. */
export type BuyGiftCardInput = {
  packId: number
  shownPriceInr: string
  shownUsdt: string
}

/** The owner-only reveal. Mirrors `StoreController.reveal()` —
 *  `GET /v1/store/orders/:id/code`. */
export type VoucherCode = {
  code: string
  pin: string
}

/**
 * Thrown instead of a bare `ApiError` when `POST /v1/store/orders` refuses a
 * purchase because the price moved under the shopper between the catalogue
 * rendering and the tap (`PurchaseService.buy`'s exact-match rupee check, or
 * its USDT tolerance band). The server's 409 carries the new figure only
 * inside its message text — there is no structured field for it on the
 * wire — so this type exists to pull it out once, here, rather than asking
 * every screen to parse prose. Whichever figure is present is the server's
 * own string, read out of the message untouched: no arithmetic happens on
 * either side.
 */
export class PriceChangedError extends Error {
  readonly newPriceInr: string | null
  readonly newUsdt: string | null

  constructor(message: string, figures: { newPriceInr: string | null; newUsdt: string | null }) {
    super(message)
    this.name = 'PriceChangedError'
    this.newPriceInr = figures.newPriceInr
    this.newUsdt = figures.newUsdt
  }
}

// Matches the two `ConflictException` messages `PurchaseService.buy` raises
// for a moved price. Both "this card is now X" — the new figure a retry
// should show — and capture nothing else.
const NEW_PRICE_INR = /this card is now ₹([0-9]+(?:\.[0-9]+)?), not ₹[0-9]+(?:\.[0-9]+)?/
const NEW_USDT = /this card now costs ([0-9]+(?:\.[0-9]+)?) USDT, not [0-9]+(?:\.[0-9]+)? USDT/

function asPriceChanged(err: ApiError): PriceChangedError | null {
  if (err.status !== 409) return null
  const inrMatch = NEW_PRICE_INR.exec(err.message)
  const usdtMatch = NEW_USDT.exec(err.message)
  if (!inrMatch && !usdtMatch) return null
  return new PriceChangedError(err.message, {
    newPriceInr: inrMatch?.[1] ?? null,
    newUsdt: usdtMatch?.[1] ?? null,
  })
}

export async function fetchCatalogue(): Promise<Catalogue> {
  return api<Catalogue>('/store/catalogue')
}

/** Sends a fresh `Idempotency-Key` with every attempt — the server refuses
 *  the purchase without one by design. A 409 that names a moved price comes
 *  back as `PriceChangedError`, not a bare `ApiError`, so the screen can
 *  catch it, read the new figures and offer one more tap. */
export async function buyGiftCard(input: BuyGiftCardInput): Promise<GiftCardOrder> {
  try {
    return await api<GiftCardOrder>('/store/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': newIdempotencyKey() },
      body: JSON.stringify({
        packId: input.packId,
        shownPriceInr: input.shownPriceInr,
        shownUsdt: input.shownUsdt,
      }),
    })
  } catch (err) {
    if (err instanceof ApiError) {
      const priceChanged = asPriceChanged(err)
      if (priceChanged) throw priceChanged
    }
    throw err
  }
}

/** The caller's own orders, newest first. Never carries a code. */
export async function fetchMyVouchers(): Promise<GiftCardOrder[]> {
  return api<GiftCardOrder[]>('/store/orders')
}

export async function revealVoucher(orderId: string): Promise<VoucherCode> {
  return api<VoucherCode>(`/store/orders/${orderId}/code`)
}
