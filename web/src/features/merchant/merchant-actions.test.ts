import { describe, expect, it } from 'vitest'
import type { OrderDetail } from '../customer/orders-adapter'
import { canDisputeAsMerchant, merchantAction } from './merchant-actions'

const order = (over: Partial<OrderDetail>): OrderDetail => ({
  orderId: 'o1',
  displayId: 'ORD7K2M9XQPTB',
  status: 'ACCEPTED',
  side: 'BUY',
  usdtAmount: '10',
  inrAmount: '900',
  customerRate: '90',
  platformFeeUsdt: '0',
  role: 'MERCHANT',
  merchantUserId: 'm1',
  utr: null,
  payeeInstruction: null,
  broadcastAt: null,
  updatedAt: '2026-12-02T00:00:00.000Z',
  ...over,
})

describe('merchantAction', () => {
  it('returns WAIT when role is not MERCHANT', () => {
    expect(merchantAction(order({ role: 'CUSTOMER', status: 'PAYMENT_SUBMITTED' }))).toBe('WAIT')
    expect(merchantAction(order({ role: 'CUSTOMER', side: 'SELL', status: 'ACCEPTED' }))).toBe('WAIT')
  })

  it('BUY + ACCEPTED -> WAIT (merchant waits for the customer UTR)', () => {
    expect(merchantAction(order({ side: 'BUY', status: 'ACCEPTED' }))).toBe('WAIT')
  })

  it('BUY + PAYMENT_SUBMITTED -> CONFIRM_RECEIPT (merchant is the receiver)', () => {
    expect(merchantAction(order({ side: 'BUY', status: 'PAYMENT_SUBMITTED' }))).toBe(
      'CONFIRM_RECEIPT',
    )
  })

  it('SELL + ACCEPTED -> SUBMIT_UTR (merchant is the payer) [parked side, matrix still correct]', () => {
    expect(merchantAction(order({ side: 'SELL', status: 'ACCEPTED' }))).toBe('SUBMIT_UTR')
  })

  it('SELL + PAYMENT_SUBMITTED -> WAIT (customer confirms receipt)', () => {
    expect(merchantAction(order({ side: 'SELL', status: 'PAYMENT_SUBMITTED' }))).toBe('WAIT')
  })

  it('DISPUTED -> WAIT', () => {
    expect(merchantAction(order({ status: 'DISPUTED' }))).toBe('WAIT')
  })

  it('COMPLETED/REFUNDED/EXPIRED -> TERMINAL', () => {
    for (const status of ['COMPLETED', 'REFUNDED', 'EXPIRED']) {
      expect(merchantAction(order({ status }))).toBe('TERMINAL')
    }
  })
})

it('canDisputeAsMerchant true only in ACCEPTED/PAYMENT_SUBMITTED/DISPUTED', () => {
  for (const status of ['ACCEPTED', 'PAYMENT_SUBMITTED', 'DISPUTED']) {
    expect(canDisputeAsMerchant(order({ status }))).toBe(true)
  }
  for (const status of ['COMPLETED', 'REFUNDED', 'EXPIRED', 'BROADCAST']) {
    expect(canDisputeAsMerchant(order({ status }))).toBe(false)
  }
})
