import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantHome } from './MerchantDashboardPage'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const summary = (over: Record<string, unknown> = {}) => ({
  balances: {
    AVAILABLE: '120.000000000000000000',
    LOCKED: '30.000000000000000000',
    BONDED: '45.000000000000000000',
    PENDING: '0.000000000000000000',
  },
  usdtInrRate: '91.5',
  total: '150.000000000000000000',
  totalInr: '13725.00',
  address: '0xabc',
  network: 'BSC_TESTNET',
  ...over,
})

const feedOrder = (over: Record<string, unknown> = {}) => ({
  orderId: 'feed-1',
  side: 'BUY',
  usdtAmount: '50.000000000000000000',
  inrAmount: '4575.00',
  customerRate: '91.5',
  platformFeeUsdt: '0.75',
  broadcastAt: '2026-12-03T00:00:00.000Z',
  expiresAt: '2026-12-03T00:10:00.000Z',
  obligationUsdt: '50.000000000000000000',
  ...over,
})

const order = (over: Record<string, unknown> = {}) => ({
  orderId: 'ord-buy',
  status: 'PAYMENT_SUBMITTED',
  side: 'BUY',
  usdtAmount: '20.000000000000000000',
  inrAmount: '1830.00',
  customerRate: '91.5',
  platformFeeUsdt: '0.3',
  role: 'MERCHANT',
  merchantUserId: 'm1',
  utr: '42910',
  payeeInstruction: null,
  broadcastAt: null,
  updatedAt: '2026-12-03T00:00:00.000Z',
  ...over,
})

function engine(opts: {
  sum?: Record<string, unknown>
  feed?: unknown[]
  orders?: unknown[]
  desk?: unknown
}) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/summary') return summary(opts.sum) as never
    if (path === '/wallet/activity') return [] as never
    if (path === '/p2p/merchant/feed') return (opts.feed ?? []) as never
    if (path === '/p2p/orders') return (opts.orders ?? []) as never
    if (path === '/p2p/merchant/desk')
      return (opts.desk ?? { id: 'd1', deskName: 'Alpha Desk', status: 'ACTIVE', buyEnabled: true, sellEnabled: true }) as never
    return {} as never
  })
}

function renderHome() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MerchantHome />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
})
afterEach(cleanup)

it('shows the live desk vault — available, locked escrow and bond — from the v1 summary', async () => {
  engine({})
  renderHome()
  // available and locked carried through dp2 from 18-dp server strings
  expect(await screen.findByText(/120\.00 USDT/)).toBeInTheDocument()
  expect(screen.getByText(/30\.00 USDT/)).toBeInTheDocument()
  // BONDED surfaced so a SELL accept is visible, not swallowed
  expect(screen.getByText(/45\.00 USDT/)).toBeInTheDocument()
})

it('lists live customer orders from the merchant feed', async () => {
  engine({ feed: [feedOrder(), feedOrder({ orderId: 'feed-2', inrAmount: '9150.00' })] })
  renderHome()
  expect(await screen.findByText(/feed-1/)).toBeInTheDocument()
  expect(screen.getByText(/feed-2/)).toBeInTheDocument()
  // INR grouped, USDT at 2dp — never a JS-number format
  expect(screen.getByText(/9,150\.00/)).toBeInTheDocument()
})

it('surfaces a BUY needing receipt-confirmation under action required', async () => {
  engine({ orders: [order()] })
  renderHome()
  expect(await screen.findByText(/ord-buy/)).toBeInTheDocument()
  expect(screen.getByText(/Verify & Release/i)).toBeInTheDocument()
})

it('surfaces a SELL the merchant must pay (submit UTR) under action required', async () => {
  engine({ orders: [order({ orderId: 'ord-sell', side: 'SELL', status: 'ACCEPTED', utr: null })] })
  renderHome()
  expect(await screen.findByText(/ord-sell/)).toBeInTheDocument()
  expect(screen.getByText(/Submit UTR/i)).toBeInTheDocument()
})

it('does not fabricate unbacked desk stats — rating/earnings render as —', async () => {
  engine({})
  renderHome()
  await screen.findByText(/120\.00 USDT/)
  // the mock store seeded a 4.9 rating and ₹ earnings; the live dashboard must not invent them
  expect(screen.queryByText(/4\.9 Rating/)).not.toBeInTheDocument()
})

it('surfaces a feed failure honestly instead of showing the empty-book message', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/summary') return summary() as never
    if (path === '/wallet/activity') return [] as never
    if (path === '/p2p/merchant/feed') throw new Error('403 no desk')
    if (path === '/p2p/orders') return [] as never
    if (path === '/p2p/merchant/desk') return null as never
    return {} as never
  })
  renderHome()
  expect(await screen.findByText(/could not load the order feed/i)).toBeInTheDocument()
  expect(screen.queryByText(/appear here automatically/)).not.toBeInTheDocument()
})

it('surfaces a wallet failure instead of a silent zero balance', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/summary') throw new Error('500')
    if (path === '/wallet/activity') return [] as never
    if (path === '/p2p/merchant/feed') return [] as never
    if (path === '/p2p/orders') return [] as never
    if (path === '/p2p/merchant/desk') return null as never
    return {} as never
  })
  renderHome()
  expect(await screen.findByText(/could not load the desk balance/i)).toBeInTheDocument()
})
