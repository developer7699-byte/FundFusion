import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AdminOrders } from './AdminOrdersPage'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const row = (over: Record<string, unknown> = {}) => ({
  orderId: 'ord-1',
  displayId: 'ORD7K2M9XQPTB',
  status: 'ACCEPTED',
  side: 'BUY',
  usdtAmount: '12.345678901234567890',
  inrAmount: '112765.50',
  customerRate: '91.5',
  platformFeeUsdt: '0.185185',
  customerId: 'cust-abc',
  buyerName: null,
  merchantUserId: 'merch-xyz',
  merchantName: null,
  broadcastAt: '2026-12-01T10:00:00.000Z',
  createdAt: '2026-12-01T09:59:00.000Z',
  ...over,
})

function renderOrders(rows: unknown[]) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/admin/orders') return rows as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AdminOrders />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => mockApi.mockReset())
afterEach(cleanup)

it('GETs /admin/orders', async () => {
  renderOrders([])
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/admin/orders'))
})

it('renders INR grouped (grp2) and USDT trimmed (dp2) from server strings', async () => {
  renderOrders([row()])
  await waitFor(() => expect(screen.getByText('₹1,12,765.50')).toBeInTheDocument())
  expect(screen.getByText('12.34 USDT')).toBeInTheDocument()
})

it('shows the customer id and engine status', async () => {
  renderOrders([row()])
  await waitFor(() => expect(screen.getByText('cust-abc')).toBeInTheDocument())
  expect(screen.getAllByText('ACCEPTED').length).toBeGreaterThan(0)
})

it('renders Unassigned when no merchant is bound', async () => {
  renderOrders([row({ merchantUserId: null })])
  await waitFor(() => expect(screen.getByText('Unassigned')).toBeInTheDocument())
})

it('prefers buyer and merchant names when the read provides them', async () => {
  renderOrders([row({ buyerName: 'Alice Buyer', merchantName: 'Orbit Desk' })])
  await waitFor(() => expect(screen.getByText('Alice Buyer')).toBeInTheDocument())
  expect(screen.getByText('Orbit Desk')).toBeInTheDocument()
})