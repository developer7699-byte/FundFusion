import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthContext, type AuthContextValue } from '@/lib/auth'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AdminDisputes } from './AdminDisputesPage'
import { api, ApiError } from '@/lib/api'

const mockApi = vi.mocked(api)

const dispute = (over: Record<string, unknown> = {}) => ({
  id: 'dsp-1',
  displayId: 'DSP7K2M9XQPTB',
  orderId: 'ord-1',
  orderDisplayId: 'ORD4P8T2N6VWXY',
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

const authAs = (role: string) =>
  ({
    user: { id: 'adm-1', email: 's@b.co', displayName: 'Ops', roles: [role], status: 'ACTIVE' },
  }) as unknown as AuthContextValue

function renderDisputes(rows: unknown[], role = 'SUPER_ADMIN') {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/admin/disputes') return rows as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={authAs(role)}>
        <AdminDisputes />
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
  return { invalidate }
}

/** Open the ruling modal for the first dispute. `name` picks the control. */
async function openRuling(name: RegExp) {
  await userEvent.click(await screen.findByRole('button', { name }))
  return screen.getByPlaceholderText(/Bank statement reviewed/i)
}

/**
 * Types into the ruling note by re-querying it for every keystroke.
 *
 * The modal re-renders as the note is typed, and a captured element
 * reference goes stale after the first character — which is why the reason
 * used to arrive at the API as "s".
 */
async function typeNote(text: string): Promise<void> {
  for (const ch of text) {
    await userEvent.type(
      screen.getByPlaceholderText(/Bank statement reviewed/i),
      ch,
    )
  }
}

beforeEach(() => {
  mockApi.mockReset()
})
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
it('names the merchant as the recipient when a SELL dispute is released', async () => {
  renderDisputes([dispute({ side: 'SELL', buyerName: 'Alice Buyer', merchantName: 'Orbit Desk' })])
  expect(await screen.findByRole('button', { name: /Release .* to Orbit Desk/i })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Refund .* to Alice Buyer/i })).toBeInTheDocument()
})

it('names the customer as the recipient when a BUY dispute is released', async () => {
  renderDisputes([dispute({ side: 'BUY', buyerName: 'Alice Buyer', merchantName: 'Orbit Desk' })])
  expect(await screen.findByRole('button', { name: /Release .* to Alice Buyer/i })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Refund .* to Orbit Desk/i })).toBeInTheDocument()
})

it('POSTs RELEASE with the typed note as the reason', async () => {
  renderDisputes([dispute({ side: 'BUY' })])
  await openRuling(/Release/i)
  await typeNote('statement checked')
  await userEvent.click(screen.getByRole('button', { name: /Confirm & Execute/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith(
      '/admin/disputes/dsp-1/resolve',
      expect.objectContaining({ method: 'POST' }),
    ),
  )
  const init = mockApi.mock.calls.find(([p]) => String(p).endsWith('/resolve'))?.[1] as RequestInit
  expect(JSON.parse(String(init.body))).toEqual({
    outcome: 'RELEASE',
    reason: 'statement checked',
  })
  expect(new Headers(init.headers).get('Idempotency-Key')).toBeTruthy()
})

it('sends the same Idempotency-Key when a failed ruling is submitted again', async () => {
  renderDisputes([dispute({ side: 'BUY' })])
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/admin/disputes') return [dispute({ side: 'BUY' })] as never
    throw new ApiError(500, 'ERROR', 'engine unreachable')
  })
  const note = await openRuling(/Release/i)
  await userEvent.type(note, 'statement checked')
  await userEvent.click(screen.getByRole('button', { name: /Confirm & Execute/i }))
  await screen.findByText(/engine unreachable/i)
  await userEvent.click(screen.getByRole('button', { name: /Confirm & Execute/i }))

  const keys = mockApi.mock.calls
    .filter(([p]) => String(p).endsWith('/resolve'))
    .map(([, i]) => new Headers((i as RequestInit).headers).get('Idempotency-Key'))
  expect(keys).toHaveLength(2)
  expect(keys[0]).toBe(keys[1])
})

it('hides the ruling controls from a SUPPORT account', async () => {
  renderDisputes([dispute()], 'SUPPORT')
  await screen.findByText('ARBITRATION ACTIVE')
  expect(screen.queryByRole('button', { name: /Release/i })).toBeNull()
  expect(screen.queryByRole('button', { name: /Refund/i })).toBeNull()
  expect(screen.getByText(/SUPER_ADMIN/)).toBeInTheDocument()
})

it('keeps the modal open and shows the message when the engine refuses', async () => {
  renderDisputes([dispute({ side: 'BUY' })])
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/admin/disputes') return [dispute({ side: 'BUY' })] as never
    throw new ApiError(409, 'CONFLICT', 'That dispute is already resolved as RELEASE.')
  })
  const note = await openRuling(/Release/i)
  await userEvent.type(note, 'statement checked')
  await userEvent.click(screen.getByRole('button', { name: /Confirm & Execute/i }))

  expect(await screen.findByText(/already resolved as RELEASE/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Confirm & Execute/i })).toBeInTheDocument()
})

it('refetches the queue after a resolution', async () => {
  const { invalidate } = renderDisputes([dispute({ side: 'BUY' })])
  const note = await openRuling(/Release/i)
  await userEvent.type(note, 'statement checked')
  await userEvent.click(screen.getByRole('button', { name: /Confirm & Execute/i }))

  await waitFor(() =>
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['admin', 'disputes'] }),
  )
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['admin', 'overview'] })
})
