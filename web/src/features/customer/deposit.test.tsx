import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { DepositFlow } from './wallet-flows'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)
const ADDR = '0xDEADBEEF00000000000000000000000000000001'

function engine() {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/address') return { address: ADDR, network: 'BSC_TESTNET' } as never
    if (path === '/wallet/summary')
      return {
        balances: {
          AVAILABLE: '0.000000000000000000',
          LOCKED: '0.000000000000000000',
          BONDED: '0.000000000000000000',
          PENDING: '0.000000000000000000',
        },
        usdtInrRate: '90',
        total: '0.000000000000000000',
        totalInr: '0.00',
        address: ADDR,
        network: 'BSC_TESTNET',
      } as never
    if (path === '/wallet/activity') return [] as never
    return {} as never
  })
}

const wrap = () => {
  const qc = new QueryClient()
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <DepositFlow />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  engine()
})

it('shows the real deposit address, no simulate/amount controls', async () => {
  wrap()
  await waitFor(() => expect(screen.getByText(ADDR)).toBeInTheDocument())
  expect(screen.queryByText(/Simulate/i)).toBeNull()
  expect(screen.queryByText(/Proceed to pay/i)).toBeNull()
})

it('renders the available balance at 2 dp from an 18-dp string', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/address') return { address: ADDR, network: 'BSC_TESTNET' } as never
    if (path === '/wallet/summary')
      return {
        balances: {
          AVAILABLE: '12.000000000000000000',
          LOCKED: '0.000000000000000000',
          BONDED: '0.000000000000000000',
          PENDING: '0.000000000000000000',
        },
        usdtInrRate: '90',
        total: '12.000000000000000000',
        totalInr: '1080.00',
        address: ADDR,
        network: 'BSC_TESTNET',
      } as never
    if (path === '/wallet/activity') return [] as never
    return {} as never
  })
  wrap()
  await waitFor(() => expect(screen.getByText(/12\.00 USDT/)).toBeInTheDocument())
  expect(screen.queryByText(/12\.000000000000000000/)).toBeNull()
})

it('shows an unavailable state when the address cannot be fetched', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/address') throw new Error('no chain configuration')
    return {} as never
  })
  wrap()
  await waitFor(() =>
    expect(screen.getByText(/temporarily unavailable/i)).toBeInTheDocument(),
  )
})
