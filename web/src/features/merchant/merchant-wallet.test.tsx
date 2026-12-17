import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantWallet } from './MerchantWalletPage'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/summary')
      return {
        balances: {
          AVAILABLE: '120.000000000000000000',
          LOCKED: '0.000000000000000000',
          BONDED: '45.000000000000000000',
          PENDING: '0.000000000000000000',
        },
        usdtInrRate: '91.5',
        total: '120.000000000000000000',
        totalInr: '10980.00',
        address: '0xabc',
        network: 'BSC_TESTNET',
      } as never
    if (path === '/wallet/activity')
      // Real v1 contract: kind/direction/at (mapped to type/createdAt by the adapter).
      return [
        { id: 'a1', kind: 'P2P_SETTLEMENT', bucket: 'AVAILABLE', direction: 'CREDIT', amount: '19.700000000000000000', assetSymbol: 'USDT', memo: 'settlement o1', at: '2026-12-03T00:00:00.000Z' },
      ] as never
    if (path === '/wallet/payment-methods') return [] as never
    return {} as never
  })
})
afterEach(cleanup)

function renderWallet() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MerchantWallet />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

it('shows the bond collateral from the v1 summary, not just locked', async () => {
  renderWallet()
  expect(await screen.findByText(/45\.00 USDT/)).toBeInTheDocument()
})

it('renders the vault ledger from the live wallet activity, not a mock list', async () => {
  renderWallet()
  // The ledger humanises the kind now — "P2P SETTLEMENT", underscore
  // replaced — so this matches the rendered label rather than the raw enum
  // the API returns.
  expect(await screen.findByText(/P2P.SETTLEMENT/)).toBeInTheDocument()
  expect(screen.getByText(/19\.70/)).toBeInTheDocument()
})
