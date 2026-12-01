import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { CustomerProfilePage } from './CustomerProfilePage'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { ThemeProvider } from '@/lib/theme'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const row = (over: Record<string, unknown> = {}) => ({
  id: 'pm-1',
  type: 'UPI',
  label: 'Primary GPay',
  holderName: 'Aarav Sharma',
  accountNumber: null,
  ifsc: null,
  upiVpa: 'aarav@okhdfcbank',
  isDefault: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over,
})

function engine(list: () => unknown[]) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (path === '/wallet/payment-methods' && method === 'GET') return list() as never
    if (path === '/wallet/payment-methods' && method === 'POST') return row({ id: 'pm-new' }) as never
    return {} as never
  })
}

const auth = {
  user: { id: 'u1', email: 'a@b.co', displayName: 'Aarav', roles: ['CUSTOMER'], status: 'ACTIVE' },
} as unknown as AuthContextValue

async function openModal() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <ThemeProvider>
          <MemoryRouter>
            <CustomerProfilePage />
          </MemoryRouter>
        </ThemeProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
  await userEvent.click(await screen.findByRole('button', { name: /preference/i }))
  await userEvent.click(await screen.findByRole('button', { name: /payment accounts/i }))
  return { invalidate }
}

const calls = (method: string) =>
  mockApi.mock.calls.filter(([, i]) => ((i as RequestInit | undefined)?.method ?? 'GET') === method)

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})

it("lists the customer's payment methods from v1, not a mock", async () => {
  engine(() => [row()])
  await openModal()
  expect(await screen.findByText('Primary GPay')).toBeInTheDocument()
  expect(screen.getByText('aarav@okhdfcbank')).toBeInTheDocument()
  expect(screen.queryByText('Google Pay / PhonePe')).toBeNull()
  expect(mockApi).toHaveBeenCalledWith('/wallet/payment-methods')
})

it('adds a payment method and refreshes the list', async () => {
  engine(() => [row()])
  const { invalidate } = await openModal()
  await screen.findByText('Primary GPay')
  await userEvent.click(screen.getByRole('button', { name: /add new payment method/i }))
  await userEvent.type(screen.getByPlaceholderText(/label/i), 'Second UPI')
  await userEvent.type(screen.getByPlaceholderText(/account holder/i), 'Aarav Sharma')
  await userEvent.type(screen.getByPlaceholderText(/vpa/i), 'aarav@okicici')
  await userEvent.click(screen.getByRole('button', { name: /save method/i }))
  await waitFor(() => expect(calls('POST')).toHaveLength(1))
  const [path, init] = calls('POST')[0] as [string, RequestInit]
  expect(path).toBe('/wallet/payment-methods')
  expect(JSON.parse(init.body as string)).toEqual({
    type: 'UPI',
    label: 'Second UPI',
    holderName: 'Aarav Sharma',
    upiVpa: 'aarav@okicici',
  })
  expect((init.headers as Record<string, string> | undefined)?.['Idempotency-Key']).toBeUndefined()
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['payment-methods'] }))
})

it('adds a bank account with separate account number and IFSC', async () => {
  engine(() => [])
  await openModal()
  await userEvent.click(await screen.findByRole('button', { name: /add new payment method/i }))
  await userEvent.click(screen.getByRole('button', { name: /bank account/i }))
  await userEvent.type(screen.getByPlaceholderText(/bank name/i), 'HDFC')
  await userEvent.type(screen.getByPlaceholderText(/account holder/i), 'Aarav Sharma')
  await userEvent.type(screen.getByPlaceholderText(/account number/i), '50100123456789')
  await userEvent.type(screen.getByPlaceholderText(/ifsc/i), 'HDFC0001234')
  await userEvent.click(screen.getByRole('button', { name: /save method/i }))
  await waitFor(() => expect(calls('POST')).toHaveLength(1))
  expect(JSON.parse((calls('POST')[0][1] as RequestInit).body as string)).toEqual({
    type: 'BANK',
    label: 'HDFC',
    holderName: 'Aarav Sharma',
    accountNumber: '50100123456789',
    ifsc: 'HDFC0001234',
  })
})

it('marks one default via PATCH :id/default', async () => {
  engine(() => [row(), row({ id: 'pm-2', label: 'Backup', isDefault: false, upiVpa: 'b@okicici' })])
  const { invalidate } = await openModal()
  await screen.findByText('Backup')
  await userEvent.click(screen.getByRole('button', { name: /set default/i }))
  await waitFor(() => expect(calls('PATCH')).toHaveLength(1))
  expect(calls('PATCH')[0][0]).toBe('/wallet/payment-methods/pm-2/default')
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['payment-methods'] }))
})

it('deletes a payment method via DELETE :id', async () => {
  engine(() => [row()])
  const { invalidate } = await openModal()
  await screen.findByText('Primary GPay')
  await userEvent.click(screen.getByRole('button', { name: /remove payment method/i }))
  await waitFor(() => expect(calls('DELETE')).toHaveLength(1))
  expect(calls('DELETE')[0][0]).toBe('/wallet/payment-methods/pm-1')
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['payment-methods'] }))
})
