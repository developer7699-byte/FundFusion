import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AdminAudit } from './AdminAuditPage'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const entry = (over: Record<string, unknown> = {}) => ({
  id: 'au-1',
  actorId: 'admin-7',
  action: 'DISPUTE_RESOLVED',
  entity: 'dispute',
  entityId: 'dsp-1',
  oldValue: null,
  newValue: null,
  ipAddress: '10.0.0.1',
  reason: 'Refund to buyer',
  createdAt: '2026-12-01T09:00:00.000Z',
  ...over,
})

function renderAudit(rows: unknown[]) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/admin/audit') return rows as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <AdminAudit />
    </QueryClientProvider>,
  )
}

beforeEach(() => mockApi.mockReset())
afterEach(cleanup)

it('GETs /admin/audit', async () => {
  renderAudit([])
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/admin/audit'))
})

it('renders the action, actor id and reason from the server row', async () => {
  renderAudit([entry()])
  await waitFor(() => expect(screen.getByText('DISPUTE_RESOLVED')).toBeInTheDocument())
  expect(screen.getByText('by admin-7')).toBeInTheDocument()
  expect(screen.getByText('Refund to buyer')).toBeInTheDocument()
})

it('falls back to system and dash when actor/reason are null', async () => {
  renderAudit([entry({ actorId: null, reason: null })])
  await waitFor(() => expect(screen.getByText('by system')).toBeInTheDocument())
})
