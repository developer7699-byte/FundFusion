import { describe, expect, it } from 'vitest'
import { canDispute, customerAction } from './order-actions'
import type { OrderDetail } from './orders-adapter'

const o = (status: string, side: 'BUY' | 'SELL', role: 'CUSTOMER' | 'MERCHANT' = 'CUSTOMER'): OrderDetail => ({
  orderId: 'o1',
  displayId: 'ORD7K2M9XQPTB',
  status,
  side,
  usdtAmount: '1',
  inrAmount: '90.00',
  customerRate: '90',
  platformFeeUsdt: '0',
  role,
  merchantUserId: null,
  utr: null,
  payeeInstruction: null,
  broadcastAt: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
})

describe('customerAction', () => {
  it('BUY in ACCEPTED offers submit-UTR', () => {
    expect(customerAction(o('ACCEPTED', 'BUY'))).toBe('SUBMIT_UTR')
  })
  it('SELL in ACCEPTED is a wait, never submit-UTR', () => {
    expect(customerAction(o('ACCEPTED', 'SELL'))).toBe('WAIT')
  })
  it('SELL in PAYMENT_SUBMITTED offers confirm-receipt', () => {
    expect(customerAction(o('PAYMENT_SUBMITTED', 'SELL'))).toBe('CONFIRM_RECEIPT')
  })
  it('BUY in PAYMENT_SUBMITTED is a wait, never confirm-receipt', () => {
    expect(customerAction(o('PAYMENT_SUBMITTED', 'BUY'))).toBe('WAIT')
  })
  it.each(['QUOTED', 'AWAITING_MERCHANT', 'DISPUTED'])('%s is a wait on both sides', (s) => {
    expect(customerAction(o(s, 'BUY'))).toBe('WAIT')
    expect(customerAction(o(s, 'SELL'))).toBe('WAIT')
  })
  it.each(['COMPLETED', 'REFUNDED', 'EXPIRED'])('%s is terminal on both sides', (s) => {
    expect(customerAction(o(s, 'BUY'))).toBe('TERMINAL')
    expect(customerAction(o(s, 'SELL'))).toBe('TERMINAL')
  })
  it('a MERCHANT-role order is always WAIT, never a customer action', () => {
    for (const s of ['ACCEPTED', 'PAYMENT_SUBMITTED', 'AWAITING_MERCHANT'])
      for (const side of ['BUY', 'SELL'] as const)
        expect(customerAction(o(s, side, 'MERCHANT'))).toBe('WAIT')
  })
  it('no state offers a cancel action', () => {
    const seen = new Set<string>()
    for (const s of ['QUOTED', 'AWAITING_MERCHANT', 'ACCEPTED', 'PAYMENT_SUBMITTED', 'DISPUTED', 'COMPLETED', 'REFUNDED', 'EXPIRED'])
      for (const side of ['BUY', 'SELL'] as const) seen.add(customerAction(o(s, side)))
    expect([...seen].sort()).toEqual(['CONFIRM_RECEIPT', 'SUBMIT_UTR', 'TERMINAL', 'WAIT'])
    expect([...seen].some((a) => /cancel/i.test(a))).toBe(false)
  })
})

describe('canDispute', () => {
  it.each(['ACCEPTED', 'PAYMENT_SUBMITTED', 'DISPUTED'])('true in %s', (s) => {
    expect(canDispute(o(s, 'BUY'))).toBe(true)
  })
  it.each(['QUOTED', 'AWAITING_MERCHANT', 'COMPLETED', 'REFUNDED', 'EXPIRED'])('false in %s', (s) => {
    expect(canDispute(o(s, 'SELL'))).toBe(false)
  })
})
