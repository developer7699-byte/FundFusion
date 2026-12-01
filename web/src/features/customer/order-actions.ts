import type { OrderDetail } from './orders-adapter'

export type CustomerAction = 'SUBMIT_UTR' | 'CONFIRM_RECEIPT' | 'WAIT' | 'TERMINAL'

/** Terminal states: no further engine transitions. */
export const TERMINAL_STATUSES = ['COMPLETED', 'REFUNDED', 'EXPIRED'] as const

export function isTerminal(status: string | undefined): boolean {
  return !!status && (TERMINAL_STATUSES as readonly string[]).includes(status)
}

/**
 * The one thing the customer can do on an order, from the engine's state
 * machine. The customer pays on BUY (submits the UTR) and receives on SELL
 * (confirms receipt). There is no cancel transition in v1. `minePaged`
 * returns merchant-side rows too, so a non-CUSTOMER role never acts.
 */
export function customerAction(order: OrderDetail): CustomerAction {
  if (isTerminal(order.status)) return 'TERMINAL'
  if (order.role !== 'CUSTOMER') return 'WAIT'
  if (order.status === 'ACCEPTED' && order.side === 'BUY') return 'SUBMIT_UTR'
  if (order.status === 'PAYMENT_SUBMITTED' && order.side === 'SELL') return 'CONFIRM_RECEIPT'
  return 'WAIT'
}

export function canDispute(order: OrderDetail): boolean {
  return ['ACCEPTED', 'PAYMENT_SUBMITTED', 'DISPUTED'].includes(order.status)
}
