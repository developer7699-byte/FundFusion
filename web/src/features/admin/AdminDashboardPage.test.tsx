import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AdminHome } from './AdminDashboardPage'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const overview = {
  ordersByStatus: { COMPLETED: 4, DISPUTED: 1 },
  escrowLockedUsdt: '100.5',
  bondedUsdt: '50',
  revenueUsdt: '12.345678',
  openDisputes: 3,
}

function renderHome() {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/admin/overview') return overview as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AdminHome />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  mockApi.mockReset()
})
afterEach(cleanup)

it('renders the live escrow-locked balance via dp2', async () => {
  renderHome()
  await waitFor(() => expect(screen.getByText('100.50 USDT')).toBeInTheDocument())
})

it('renders the live cumulative revenue via dp2', async () => {
  renderHome()
  await waitFor(() => expect(screen.getByText('12.34 USDT')).toBeInTheDocument())
})

it('shows the live open-dispute count in the hero', async () => {
  renderHome()
  await waitFor(() => expect(screen.getByText('3 Active Disputes')).toBeInTheDocument())
})

it('GETs /admin/overview', async () => {
  renderHome()
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/admin/overview'))
})
