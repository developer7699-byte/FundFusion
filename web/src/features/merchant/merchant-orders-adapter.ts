import { api } from '@/lib/api'
import type { OrderDetail, Side } from '../customer/orders-adapter'

/** One open order in the merchant feed. Mirrors the engine's `FeedOrder`
 *  (api/src/p2p/order-feed.service.ts); money is strings, dates ISO strings. */
export type FeedOrder = {
  orderId: string
  side: Side
  usdtAmount: string
  inrAmount: string
  customerRate: string
  platformFeeUsdt: string
  broadcastAt: string
  expiresAt: string
  obligationUsdt: string
}

/** The merchant's desk. Mirrors the engine's `MerchantDesk`. */
export type MerchantDesk = {
  id: string
  deskName: string
  status: string
  buyEnabled: boolean
  sellEnabled: boolean
}

export async function fetchMerchantFeed(): Promise<FeedOrder[]> {
  return api<FeedOrder[]>('/p2p/merchant/feed')
}

/** Money mutation: the server requires an Idempotency-Key. */
export async function acceptOrder(
  id: string,
  idempotencyKey: string,
  paymentMethodId?: string,
): Promise<OrderDetail> {
  return api<OrderDetail>(`/p2p/orders/${id}/accept`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    ...(paymentMethodId ? { body: JSON.stringify({ paymentMethodId }) } : {}),
  })
}

export async function fetchDesk(): Promise<MerchantDesk | null> {
  return api<MerchantDesk | null>('/p2p/merchant/desk')
}

export async function openDesk(deskName: string): Promise<MerchantDesk> {
  return api<MerchantDesk>('/p2p/merchant/desk', {
    method: 'POST',
    body: JSON.stringify({ deskName }),
  })
}

/** What this desk has settled. Mirrors the engine's `MerchantStats`; every
 *  money field is a string the database summed (PRD §5.1). */
export type MerchantStats = {
  completedTrades: number
  settledUsdt: string
  settledInr: string
  platformFeesPaidUsdt: string
  todaySettledUsdt: string
  todaySettledInr: string
}

export async function fetchMerchantStats(): Promise<MerchantStats> {
  return api<MerchantStats>('/p2p/merchant/stats')
}
