import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantNotices } from './MerchantNoticesPage'
import { api } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'

const mockApi = vi.mocked(api)

const row = (over: Record<string, unknown> = {}) => ({
  id: 'ntf-1',
  type: 'SETTLEMENT',
  title: 'Order settled',
  body: 'You received 97.00 USDT.',
  readAt: null,
  createdAt: new Date().toISOString(),
  ...over,
})

function mount(rows: unknown[], unreadCount: number) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/notifications') return { rows, unreadCount } as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <MemoryRouter>
          <MerchantNotices />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

it("lists the engine's notifications, not the seeded notices", async () => {
  mount([row()], 1)
  expect(await screen.findByText('Order settled')).toBeInTheDocument()
  expect(screen.getByText(/You received 97.00 USDT/)).toBeInTheDocument()
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/notifications'))
})

it('shows an empty centre rather than invented notices', async () => {
  mount([], 0)
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/notifications'))
  expect(screen.queryByText(/New P2P Order/i)).toBeNull()
  expect(screen.queryByText(/Commission Credited/i)).toBeNull()
})

it('marks all read through the engine', async () => {
  mount([row()], 1)
  await screen.findByText('Order settled')
  await userEvent.click(screen.getByRole('button', { name: /mark all/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/notifications/read-all', {
      method: 'POST',
    }),
  )
})

it('marks one read through the engine', async () => {
  mount([row()], 1)
  await userEvent.click(await screen.findByText('Order settled'))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/notifications/ntf-1/read', {
      method: 'POST',
    }),
  )
})
