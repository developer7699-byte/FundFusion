import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import {
  confirmOrder,
  confirmReceipt,
  createQuote,
  fetchOrder,
  fetchOrders,
  openDispute,
  submitUtr,
} from './orders-adapter'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

const mockApi = vi.mocked(api)
const callOf = () => {
  const [path, init] = mockApi.mock.calls[0] as [string, RequestInit | undefined]
  return { path, init }
}
const headersOf = (init?: RequestInit) => (init?.headers ?? {}) as Record<string, string>

beforeEach(() => {
  mockApi.mockReset()
  mockApi.mockResolvedValue({} as never)
})

it('createQuote posts side + amount and sends no Idempotency-Key', async () => {
  await createQuote({ side: 'BUY', usdtAmount: '10' })
  const { path, init } = callOf()
  expect(path).toBe('/p2p/quotes')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(init?.body as string)).toEqual({ side: 'BUY', usdtAmount: '10' })
  expect(headersOf(init)).not.toHaveProperty('Idempotency-Key')
})

it('confirmOrder posts quoteId with the Idempotency-Key header', async () => {
  await confirmOrder({ quoteId: 'q1', paymentMethodId: 'pm1' }, 'key-1')
  const { path, init } = callOf()
  expect(path).toBe('/p2p/orders')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(init?.body as string)).toEqual({ quoteId: 'q1', paymentMethodId: 'pm1' })
  expect(headersOf(init)['Idempotency-Key']).toBe('key-1')
})

it('confirmReceipt posts to :id/confirm with the Idempotency-Key header', async () => {
  await confirmReceipt('o1', 'key-2')
  const { path, init } = callOf()
  expect(path).toBe('/p2p/orders/o1/confirm')
  expect(init?.method).toBe('POST')
  expect(headersOf(init)['Idempotency-Key']).toBe('key-2')
})

it('submitUtr posts the utr and sends no Idempotency-Key', async () => {
  await submitUtr('o1', '123456789012')
  const { path, init } = callOf()
  expect(path).toBe('/p2p/orders/o1/utr')
  expect(JSON.parse(init?.body as string)).toEqual({ utr: '123456789012' })
  expect(headersOf(init)).not.toHaveProperty('Idempotency-Key')
})

it('openDispute posts the reason and sends no Idempotency-Key', async () => {
  await openDispute('o1', 'not received')
  const { path, init } = callOf()
  expect(path).toBe('/p2p/orders/o1/dispute')
  expect(JSON.parse(init?.body as string)).toEqual({ reason: 'not received' })
  expect(headersOf(init)).not.toHaveProperty('Idempotency-Key')
})

it('fetchOrder requests /p2p/orders/:id', async () => {
  await fetchOrder('o1')
  expect(callOf().path).toBe('/p2p/orders/o1')
})

it('fetchOrders requests /p2p/orders', async () => {
  await fetchOrders()
  expect(callOf().path).toBe('/p2p/orders')
})
