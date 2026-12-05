import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantProfile } from './MerchantProfilePage'
import { api } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'
import { AuthContext, type AuthContextValue } from '@/lib/auth'

const mockApi = vi.mocked(api)

const desk = {
  id: 'desk-1',
  deskName: 'Orbit Desk',
  status: 'ACTIVE',
  buyEnabled: true,
  sellEnabled: true,
}

const auth = {
  user: {
    id: 'u1',
    email: 'm@b.co',
    displayName: 'Orbit',
    roles: ['MERCHANT'],
    status: 'ACTIVE',
  },
  logout: vi.fn(),
} as unknown as AuthContextValue

function mount(deskRow: unknown = desk) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/merchant/desk') return deskRow as never
    if (path === '/wallet/payment-methods') return [] as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <ThemeProvider>
          <MemoryRouter>
            <MerchantProfile />
          </MemoryRouter>
        </ThemeProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockApi.mockReset()
  localStorage.clear()
})
afterEach(cleanup)

it('shows the desk name and status the engine returned', async () => {
  mount()
  expect(await screen.findByText('Orbit Desk')).toBeInTheDocument()
  expect(screen.getByText('ACTIVE')).toBeInTheDocument()
})

it('does not claim the desk was paused when the engine has no such route', async () => {
  mount()
  await screen.findByText('Orbit Desk')
  await userEvent.click(screen.getByRole('button', { name: /pause|resume/i }))

  expect(await screen.findByText(/not wired/i)).toBeInTheDocument()
  const calls = mockApi.mock.calls.filter(
    ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
  )
  expect(calls).toHaveLength(0)
})

it('does not claim trading limits were saved', async () => {
  mount()
  await screen.findByText('Orbit Desk')
  await userEvent.click(screen.getByText(/Trading Ticket Limits/i))
  await userEvent.click(await screen.findByRole('button', { name: /save/i }))

  expect(await screen.findByText(/not wired/i)).toBeInTheDocument()
})

it('shows no desk rating the engine does not hold', async () => {
  mount()
  await screen.findByText('Orbit Desk')
  expect(screen.queryByText(/99\.8%/)).toBeNull()
})

it('surfaces a refused desk read honestly', async () => {
  mockApi.mockImplementation(async () => {
    throw new Error('nope')
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <ThemeProvider>
          <MemoryRouter>
            <MerchantProfile />
          </MemoryRouter>
        </ThemeProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
  await waitFor(() => expect(mockApi).toHaveBeenCalled())
  expect(screen.queryByText('Orbit Desk')).toBeNull()
})
