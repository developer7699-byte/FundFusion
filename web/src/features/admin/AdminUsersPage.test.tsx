import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AdminUsers } from './AdminUsersPage'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const user = (over: Record<string, unknown> = {}) => ({
  id: 'usr-1',
  email: 'alice@example.test',
  displayName: 'Alice',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-11-01T00:00:00.000Z',
  mfaEnrolledAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  ...over,
})

function renderUsers(rows: unknown[]) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/admin/users') return rows as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <AdminUsers />
    </QueryClientProvider>,
  )
}

beforeEach(() => mockApi.mockReset())
afterEach(cleanup)

it('GETs /admin/users', async () => {
  renderUsers([])
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/admin/users'))
})

it('renders the live user identity and status', async () => {
  renderUsers([user()])
  await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument())
  expect(screen.getByText('alice@example.test')).toBeInTheDocument()
  expect(screen.getAllByText('ACTIVE').length).toBeGreaterThan(0)
})

it('suspend is demo-gated and claims no success', async () => {
  renderUsers([user()])
  await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument())
  await userEvent.click(screen.getByRole('button', { name: /^Suspend Demo$/i }))
  await waitFor(() => expect(screen.getByText(/Demo only/i)).toBeInTheDocument())
})
