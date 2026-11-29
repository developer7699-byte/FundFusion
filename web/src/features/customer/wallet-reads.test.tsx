import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { fetchOverview, fetchWallet, fetchActivity } from './wallet-adapter'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

function mockSummary(over: Record<string, unknown> = {}) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/summary')
      return {
        balances: { AVAILABLE: '10', LOCKED: '2', BONDED: '0', PENDING: '1' },
        usdtInrRate: '90',
        total: '13',
        totalInr: '1170.00',
        address: '0xabc',
        network: 'BSC_TESTNET',
        ...over,
      } as never
    if (path === '/wallet/activity')
      return [
        { id: 't1', type: 'DEPOSIT', status: 'DONE', amount: '5', asset: 'USDT', createdAt: 'x' },
      ] as never
    return {} as never
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockSummary()
})

it('fetchOverview uses the engine total, no client math', async () => {
  const o = await fetchOverview()
  expect(o.wallet.totalUsdt).toBe('13')
  expect(o.wallet.inrEstimate).toBe('1170.00')
  expect(o.usdtInrRate).toBe('90')
  expect(o.totals.transactions).toBe(1)
})

it('fetchWallet is USDT only and uses the engine total', async () => {
  const w = await fetchWallet()
  expect(w.assets).toHaveLength(1)
  expect(w.assets[0].symbol).toBe('USDT')
  expect(w.wallet.availableUsdt).toBe('10')
  expect(w.wallet.totalUsdt).toBe('13')
})

it('rate down → empty INR, never NaN', async () => {
  mockSummary({ usdtInrRate: null, totalInr: null })
  const o = await fetchOverview()
  expect(o.wallet.inrEstimate).toBe('')
  expect(o.usdtInrRate).toBe('')
})

it('fetchActivity finds the row by id', async () => {
  const row = await fetchActivity('t1')
  expect(row.type).toBe('DEPOSIT')
  await expect(fetchActivity('missing')).rejects.toThrow()
})
