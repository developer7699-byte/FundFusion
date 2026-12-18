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
  // The page renders a table and a card list, both in the DOM, so the figure
  // legitimately appears twice — count it rather than demand one node.
  await waitFor(() =>
    expect(screen.getAllByText('₹1,12,765.50').length).toBeGreaterThan(0),
  )
  expect(screen.getAllByText('12.34 USDT').length).toBeGreaterThan(0)
})

it('shows the customer id and engine status', async () => {
  renderOrders([row()])
  await waitFor(() =>
    expect(screen.getAllByText('cust-abc').length).toBeGreaterThan(0),
  )
  expect(screen.getAllByText('ACCEPTED').length).toBeGreaterThan(0)
})

it('renders Unassigned when no merchant is bound', async () => {
  renderOrders([row({ merchantUserId: null })])
  await waitFor(() => expect(screen.getByText('Unassigned')).toBeInTheDocument())
})

it('prefers buyer and merchant names when the read provides them', async () => {
  renderOrders([row({ buyerName: 'Alice Buyer', merchantName: 'Orbit Desk' })])
  await waitFor(() =>
    expect(screen.getAllByText('Alice Buyer').length).toBeGreaterThan(0),
  )
  expect(screen.getAllByText('Orbit Desk').length).toBeGreaterThan(0)
})