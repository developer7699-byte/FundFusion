import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantProfile, MerchantPaymentMethods, MerchantWallet } from './pages'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { ThemeProvider } from '@/lib/theme'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const desk = { id: 'd1', deskName: 'Orbit Desk', status: 'ACTIVE', buyEnabled: true, sellEnabled: true }
const pm = (over: Record<string, unknown> = {}) => ({
  id: 'pm-1',
  type: 'BANK',
  label: 'HDFC Main',
  holderName: 'Orbit Desk LLP',
  accountNumber: '50100123456789',
  ifsc: 'HDFC0001234',
  upiVpa: null,
  isDefault: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over,
})
const summary = {
  balances: { AVAILABLE: '1234.567800000000000000', LOCKED: '10.5', BONDED: '0', PENDING: '0' },
  usdtInrRate: '91.5',
  total: '1245.0678',
  totalInr: '113923.84',
  address: null,
  network: 'BSC',
}

type State = { desk: unknown; methods: unknown[] }
function engine(state: State) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (path === '/p2p/merchant/desk' && method === 'GET') return state.desk as never
    if (path === '/p2p/merchant/desk' && method === 'POST') return desk as never
    if (path === '/wallet/payment-methods' && method === 'GET') return state.methods as never
    if (path === '/wallet/payment-methods' && method === 'POST') return pm({ id: 'pm-new' }) as never
    if (path.startsWith('/wallet/payment-methods/') && method === 'DELETE')
      return { removed: true } as never
    if (path === '/wallet/summary') return summary as never
    if (path === '/wallet/activity') return [] as never
    return {} as never
  })
}

const auth = {
  user: { id: 'u1', email: 'm@b.co', displayName: 'Orbit', roles: ['MERCHANT'], status: 'ACTIVE' },
} as unknown as AuthContextValue

function mount(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <ThemeProvider>
          <MemoryRouter>{ui}</MemoryRouter>
        </ThemeProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
  return { invalidate }
}

const calls = (method: string) =>
  mockApi.mock.calls.filter(([, i]) => ((i as RequestInit | undefined)?.method ?? 'GET') === method)

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})
afterEach(cleanup)

it('shows the desk from GET merchant/desk', async () => {
  engine({ desk, methods: [] })
  mount(<MerchantProfile />)
  expect(await screen.findByText('Orbit Desk')).toBeInTheDocument()
  expect(mockApi).toHaveBeenCalledWith('/p2p/merchant/desk')
})

it('opens a desk for a user who has none via POST merchant/desk', async () => {
  const state: State = { desk: null, methods: [] }
  engine(state)
  const { invalidate } = mount(<MerchantProfile />)
  const input = await screen.findByPlaceholderText(/desk name/i)
  await userEvent.type(input, 'Orbit Desk')
  await userEvent.click(screen.getByRole('button', { name: /open desk/i }))
  await waitFor(() => expect(calls('POST')).toHaveLength(1))
  expect(calls('POST')[0][0]).toBe('/p2p/merchant/desk')
  expect(JSON.parse(String((calls('POST')[0][1] as RequestInit).body))).toEqual({
    deskName: 'Orbit Desk',
  })
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['merchant-desk'] }))
})

it('lists merchant payment methods from v1 and adds one with holderName', async () => {
  engine({ desk, methods: [pm()] })
  const { invalidate } = mount(<MerchantPaymentMethods />)
  expect(await screen.findByText('HDFC Main')).toBeInTheDocument()
  expect(screen.queryByText(/Orbit Desk LLP · mock/)).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: /add account/i }))
  await userEvent.type(screen.getByPlaceholderText(/^Label/), 'ICICI Current')
  const holder = screen.getByPlaceholderText('Account Holder Name')
  await userEvent.clear(holder)
  await userEvent.type(holder, 'Orbit Desk LLP')
  await userEvent.type(screen.getByPlaceholderText('Bank Account Number'), '60200987654321')
  await userEvent.type(screen.getByPlaceholderText(/IFSC/), 'ICIC0001234')
  await userEvent.click(screen.getByRole('button', { name: /save settlement method/i }))
  await waitFor(() => {
    const post = calls('POST').find(([p]) => p === '/wallet/payment-methods')
    expect(post).toBeTruthy()
    expect(JSON.parse(String((post![1] as RequestInit).body))).toMatchObject({
      type: 'BANK',
      label: 'ICICI Current',
      holderName: 'Orbit Desk LLP',
      accountNumber: '60200987654321',
      ifsc: 'ICIC0001234',
    })
  })
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['payment-methods'] }))
})

it('deletes a payment method and invalidates the list', async () => {
  engine({ desk, methods: [pm()] })
  const { invalidate } = mount(<MerchantPaymentMethods />)
  await screen.findByText('HDFC Main')
  await userEvent.click(document.querySelector('svg.lucide-trash-2')!.closest('button')!)
  await waitFor(() => expect(calls('DELETE')).toHaveLength(1))
  expect(calls('DELETE')[0][0]).toBe('/wallet/payment-methods/pm-1')
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['payment-methods'] }))
})

it('shows the real wallet balance as a string via dp2, no JS number', async () => {
  engine({ desk, methods: [] })
  mount(<MerchantWallet />)
  expect(await screen.findByText('1234.56 USDT')).toBeInTheDocument()
  expect(screen.getByText('10.50 USDT')).toBeInTheDocument()
  expect(screen.getByText('$1245.06')).toBeInTheDocument()
  expect(mockApi).toHaveBeenCalledWith('/wallet/summary')
})
