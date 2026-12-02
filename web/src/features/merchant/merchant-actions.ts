import { isTerminal } from '../customer/order-actions'
import type { OrderDetail } from '../customer/orders-adapter'

/** `ACCEPT` acts on a pre-assignment feed row, so the feed page offers it
 *  directly; `merchantAction` covers post-accept orders and never yields it. */
export type MerchantAction = 'ACCEPT' | 'CONFIRM_RECEIPT' | 'SUBMIT_UTR' | 'WAIT' | 'TERMINAL'

/**
 * The one thing the merchant can do on an accepted order, from the engine's
 * settlement payer/receiver rule. The merchant receives rupees on BUY
 * (confirms receipt once the customer's UTR is in) and pays on SELL (submits
 * the UTR). `minePaged` returns customer-side rows too, so a non-MERCHANT
 * role never acts.
 */
export function merchantAction(order: OrderDetail): MerchantAction {
  if (isTerminal(order.status)) return 'TERMINAL'
  if (order.role !== 'MERCHANT') return 'WAIT'
  if (order.status === 'PAYMENT_SUBMITTED' && order.side === 'BUY') return 'CONFIRM_RECEIPT'
  if (order.status === 'ACCEPTED' && order.side === 'SELL') return 'SUBMIT_UTR'
  return 'WAIT'
}

export function canDisputeAsMerchant(order: OrderDetail): boolean {
  return ['ACCEPTED', 'PAYMENT_SUBMITTED', 'DISPUTED'].includes(order.status)
}
