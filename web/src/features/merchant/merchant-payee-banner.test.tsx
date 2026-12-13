import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantAvailable, MerchantOrders } from './pages'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const method = {
  id: 'pm1',
  type: 'BANK',
  label: 'HDFC',
  holderName: 'Demo Merchant',
  accountNumber: '000111222333',
  ifsc: 'HDFC0000001',
  upiVpa: null,
  isDefault: true,
  createdAt: '2026-12-01T00:00:00.000Z',
}

function setup(node: React.ReactElement, methods: unknown[]) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/payment-methods') return methods as never
    if (path === '/p2p/merchant/feed') return [] as never
    if (path === '/p2p/orders') return [] as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  )
}

const banner = () => screen.queryByText(/a payment method is mandatory to accept orders/i)

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

it('tells a merchant with no settlement account why the order book is empty', async () => {
  setup(<MerchantAvailable />, [])

  expect(await screen.findByText(/link a bank account to accept orders/i)).toBeInTheDocument()
  expect(banner()).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /add bank account/i })).toHaveAttribute(
    'href',
    '/merchant/payment-methods',
  )
})

it('says nothing once a payment method exists', async () => {
  setup(<MerchantAvailable />, [method])

  await waitFor(() =>
    expect(mockApi.mock.calls.some(([p]) => p === '/wallet/payment-methods')).toBe(true),
  )
  expect(banner()).not.toBeInTheDocument()
})

it('carries the same warning on the orders tab', async () => {
  setup(<MerchantOrders />, [])

  expect(await screen.findByText(/link a bank account to accept orders/i)).toBeInTheDocument()
})
