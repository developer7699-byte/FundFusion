import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AdminDisputes } from './AdminDisputesPage'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const dispute = (over: Record<string, unknown> = {}) => ({
  id: 'dsp-1',
  orderId: 'ord-1',
  status: 'OPEN',
  reason: 'Buyer claims paid, merchant disputes',
  openedBy: 'cust-abc',
  outcome: null,
  resolvedAt: null,
  createdAt: '2026-12-01T09:00:00.000Z',
  orderStatus: 'DISPUTED',
  side: 'BUY',
  usdtAmount: '55.5',
  inrAmount: '5078.25',
  customerRate: '91.5',
  platformFeeUsdt: '0.8325',
  customerId: 'cust-abc',
  buyerName: null,
  merchantUserId: 'merch-xyz',
  merchantName: null,
  utr: 'UTR12345',
  ...over,
})

function renderDisputes(rows: unknown[]) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/admin/disputes') return rows as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <AdminDisputes />
    </QueryClientProvider>,
  )
}

beforeEach(() => mockApi.mockReset())
afterEach(cleanup)

it('GETs /admin/disputes', async () => {
  renderDisputes([])
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/admin/disputes'))
})

it('renders an OPEN dispute with customer id and dp2/grp2 money', async () => {
  renderDisputes([dispute()])
  await waitFor(() => expect(screen.getByText('ARBITRATION ACTIVE')).toBeInTheDocument())
  expect(screen.getAllByText('cust-abc').length).toBeGreaterThan(0)
  expect(screen.getByText('55.50 USDT')).toBeInTheDocument()
})

it('treats RESOLVED_CUSTOMER as resolved (hidden under the ACTIVE filter)', async () => {
  renderDisputes([dispute({ status: 'RESOLVED_CUSTOMER', outcome: 'RELEASED' })])
  await waitFor(() => expect(mockApi).toHaveBeenCalled())
  expect(screen.queryByText('ARBITRATION ACTIVE')).not.toBeInTheDocument()
})

it('keeps UNDER_REVIEW active (shown under the ACTIVE filter)', async () => {
  renderDisputes([dispute({ status: 'UNDER_REVIEW' })])
  await waitFor(() => expect(screen.getByText('UNDER_REVIEW')).toBeInTheDocument())
})

it('prefers buyer and merchant names when the read provides them', async () => {
  renderDisputes([dispute({ buyerName: 'Alice Buyer', merchantName: 'Orbit Desk' })])
  await waitFor(() => expect(screen.getByText('Alice Buyer')).toBeInTheDocument())
  expect(screen.getByText('Orbit Desk')).toBeInTheDocument()
})