import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AdminGiftCards } from './AdminGiftCardsPage'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const heldOrder = (over: Record<string, unknown> = {}) => ({
  id: 'gco-1',
  source: 'PROVIDER',
  productId: 42,
  productName: 'Amazon Pay',
  packId: 7,
  packLabel: '₹1,000',
  faceValueInr: '1000.00',
  priceInr: '1010.00',
  rateInr: '91.50',
  usdtAmount: '11.038251366120218579',
  status: 'MANUAL_REVIEW',
  errorCode: 'PROVIDER_FLAGGED',
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:05:00.000Z',
  userId: 'cust-abc',
  ...over,
})

function renderGiftCards(heldRows: unknown[] = []) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/admin/store/held') return heldRows as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <AdminGiftCards />
    </QueryClientProvider>,
  )
}

beforeEach(() => mockApi.mockReset())
afterEach(cleanup)

it('lists held orders with the customer, the pack and the amount held', async () => {
  renderGiftCards([heldOrder()])
  screen.getByRole('button', { name: /Held for Manual Review/i }).click()
  await waitFor(() => expect(screen.getByText('cust-abc')).toBeInTheDocument())
  expect(screen.getByText('₹1,000')).toBeInTheDocument()
  expect(screen.getByText(/11.03 USDT/)).toBeInTheDocument()
})

it('renders no resolve control', async () => {
  renderGiftCards([heldOrder()])
  screen.getByRole('button', { name: /Held for Manual Review/i }).click()
  await waitFor(() => expect(screen.getByText('cust-abc')).toBeInTheDocument())
  expect(screen.queryByRole('button', { name: /resolve/i })).toBeNull()
})

it('says where resolution actually happens', async () => {
  renderGiftCards([heldOrder()])
  screen.getByRole('button', { name: /Held for Manual Review/i }).click()
  await waitFor(() => expect(screen.getAllByText(/Rooter/i).length).toBeGreaterThan(0))
})

it('leaves the other tabs on their demo mock', async () => {
  renderGiftCards([])
  expect(screen.getAllByText('Demo').length).toBeGreaterThan(0)
})
