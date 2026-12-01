import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { addPaymentMethod, setDefaultPaymentMethod } from './payment-methods-adapter'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)
beforeEach(() => vi.clearAllMocks())

it('addPaymentMethod POSTs the engine DTO fields with no Idempotency-Key', async () => {
  mockApi.mockResolvedValue({} as never)
  await addPaymentMethod({ type: 'UPI', label: 'L', holderName: 'H', upiVpa: 'a@okhdfcbank' })
  const [path, init] = mockApi.mock.calls[0] as [string, RequestInit]
  expect(path).toBe('/wallet/payment-methods')
  expect(init.method).toBe('POST')
  expect(JSON.parse(init.body as string)).toEqual({ type: 'UPI', label: 'L', holderName: 'H', upiVpa: 'a@okhdfcbank' })
  expect(init.headers).toBeUndefined()
})

it('setDefaultPaymentMethod PATCHes :id/default', async () => {
  mockApi.mockResolvedValue({} as never)
  await setDefaultPaymentMethod('pm-2')
  expect(mockApi).toHaveBeenCalledWith('/wallet/payment-methods/pm-2/default', { method: 'PATCH' })
})
