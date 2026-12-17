import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/features/recharge/recharge-adapter', async () => {
  const actual = await vi.importActual<
    typeof import('@/features/recharge/recharge-adapter')
  >('@/features/recharge/recharge-adapter')
  return { ...actual, fetchMyRecharges: vi.fn() }
})

import { RechargeHistoryPage } from './RechargeHistoryPage'
import { fetchMyRecharges } from '@/features/recharge/recharge-adapter'

const mockFetchMyRecharges = vi.mocked(fetchMyRecharges)

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rch-1',
    serviceType: 'MOBILE' as const,
    operatorCode: 'RC',
    operatorName: 'Jio',
    circleCode: '0',
    number: '9876543210',
    amountInr: '299.00',
    rateInr: '91.50',
    usdtAmount: '3.267759562841530054',
    status: 'COMPLETED' as const,
    operatorRef: 'SBXAD53910259',
    errorCode: null,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  }
}

beforeEach(() => {
  mockFetchMyRecharges.mockResolvedValue([row()])
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <RechargeHistoryPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

it('lists the recharges the server returned, in the order it returned them', async () => {
  // The server already orders these newest first; re-sorting here would be a
  // second opinion about ordering that could disagree with the paging.
  mockFetchMyRecharges.mockResolvedValue([
    row({ id: 'rch-new', number: '9000000001' }),
    row({ id: 'rch-old', number: '9000000002' }),
  ])
  mount()

  const numbers = await screen.findAllByText(/^900000000[12]$/)
  expect(numbers.map((n) => n.textContent)).toEqual(['9000000001', '9000000002'])
})

it('shows a pending recharge as held, not as spent', async () => {
  // A pending recharge writes no ledger journal, so it is invisible in the
  // wallet activity feed until it settles — which is exactly the window a
  // customer wants to look it up. This screen reads the order table instead,
  // and must say the money is held rather than implying it is gone.
  mockFetchMyRecharges.mockResolvedValue([row({ status: 'PENDING', operatorRef: null })])
  mount()

  expect(await screen.findByText(/held/i)).toBeInTheDocument()
})

it('shows the operator reference on a completed recharge', async () => {
  mount()
  expect(await screen.findByText(/SBXAD53910259/)).toBeInTheDocument()
})

it('says a failed recharge was refunded', async () => {
  mockFetchMyRecharges.mockResolvedValue([
    row({ status: 'FAILED', operatorRef: null, errorCode: 'OPERATOR_REJECTED' }),
  ])
  mount()

  expect(await screen.findByText(/refunded/i)).toBeInTheDocument()
})

it('renders an empty state when there are none', async () => {
  mockFetchMyRecharges.mockResolvedValue([])
  mount()

  expect(await screen.findByText(/no recharges yet/i)).toBeInTheDocument()
})
