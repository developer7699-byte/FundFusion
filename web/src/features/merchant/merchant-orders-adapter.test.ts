import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { acceptOrder, fetchDesk, fetchMerchantFeed, openDesk } from './merchant-orders-adapter'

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

it('fetchMerchantFeed GETs /p2p/merchant/feed', async () => {
  await fetchMerchantFeed()
  const { path, init } = callOf()
  expect(path).toBe('/p2p/merchant/feed')
  expect(init?.method ?? 'GET').toBe('GET')
  expect(init?.body).toBeUndefined()
})

it('acceptOrder POSTs /p2p/orders/:id/accept with the Idempotency-Key header', async () => {
  await acceptOrder('o1', 'key-1')
  const { path, init } = callOf()
  expect(path).toBe('/p2p/orders/o1/accept')
  expect(init?.method).toBe('POST')
  expect(headersOf(init)['Idempotency-Key']).toBe('key-1')
})

it('acceptOrder omits paymentMethodId from the body when not given', async () => {
  await acceptOrder('o1', 'key-1')
  const { init } = callOf()
  const body = init?.body ? JSON.parse(init.body as string) : {}
  expect(body).not.toHaveProperty('paymentMethodId')
})

it('acceptOrder includes paymentMethodId when given', async () => {
  await acceptOrder('o1', 'key-1', 'pm1')
  const { init } = callOf()
  expect(JSON.parse(init?.body as string)).toEqual({ paymentMethodId: 'pm1' })
})

it('fetchDesk GETs /p2p/merchant/desk', async () => {
  await fetchDesk()
  const { path, init } = callOf()
  expect(path).toBe('/p2p/merchant/desk')
  expect(init?.method ?? 'GET').toBe('GET')
})

it('openDesk POSTs /p2p/merchant/desk with { deskName }', async () => {
  await openDesk('Desk A')
  const { path, init } = callOf()
  expect(path).toBe('/p2p/merchant/desk')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(init?.body as string)).toEqual({ deskName: 'Desk A' })
})
