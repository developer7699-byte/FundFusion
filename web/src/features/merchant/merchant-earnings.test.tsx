import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantEarnings } from './MerchantEarningsPage'
import { api } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'

const mockApi = vi.mocked(api)

const stats = (over: Record<string, unknown> = {}) => ({
  completedTrades: 2,
  settledUsdt: '150.500000000000000000',
  settledInr: '14598.50',
  platformFeesPaidUsdt: '4.515000000000000000',
  todaySettledUsdt: '100.000000000000000000',
  todaySettledInr: '9700.00',
  ...over,
})

function mount(payload: unknown) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/merchant/stats') return payload as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <MemoryRouter>
          <MerchantEarnings />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

it('reads the settled totals from the engine', async () => {
  mount(stats())
  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/p2p/merchant/stats'),
  )
})

it('renders the totals the engine returned, not a seeded number', async () => {
  mount(stats())
  expect(await screen.findByText('150.50 USDT')).toBeInTheDocument()
  expect(screen.getByText(/₹14,598\.50/)).toBeInTheDocument()
  expect(screen.getByText(/2 completed trades/i)).toBeInTheDocument()
})

it('shows the platform fee as paid by the desk, not earned', async () => {
  mount(stats())
  expect(await screen.findByText('4.51 USDT')).toBeInTheDocument()
  expect(screen.getByText(/paid to the platform/i)).toBeInTheDocument()
  expect(screen.queryByText(/commission earned/i)).toBeNull()
  expect(screen.queryByText(/VIP Gold/i)).toBeNull()
})

it("shows today's settlement separately", async () => {
  mount(stats())
  expect(await screen.findByText('₹9,700.00')).toBeInTheDocument()
})

it('shows zeros honestly for a desk that has settled nothing', async () => {
  mount(
    stats({
      completedTrades: 0,
      settledUsdt: '0',
      settledInr: '0',
      platformFeesPaidUsdt: '0',
      todaySettledUsdt: '0',
      todaySettledInr: '0',
    }),
  )
  expect((await screen.findAllByText('0.00 USDT')).length).toBeGreaterThan(0)
  expect(screen.getByText(/0 completed trades/i)).toBeInTheDocument()
})
