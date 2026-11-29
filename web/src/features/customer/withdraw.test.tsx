import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { WithdrawFlow } from './wallet-flows'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)
const READY = '0xAAAA000000000000000000000000000000000001'
const COOLING = '0xBBBB000000000000000000000000000000000002'
const NEW_ADDR = '0xCCCC000000000000000000000000000000000003'
const past = () => new Date(Date.now() - 86_400_000).toISOString()
const future = () => new Date(Date.now() + 86_400_000).toISOString()

function engine(list: unknown[], post?: () => unknown) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/wallet/allowlist' && init?.method === 'POST') return post!() as never
    if (path === '/wallet/allowlist') return list as never
    if (path === '/wallet/address') return { address: READY, network: 'BSC_TESTNET' } as never
    if (path === '/wallet/summary')
      return {
        balances: { AVAILABLE: '5.000000000000000000', LOCKED: '0', BONDED: '0', PENDING: '0' },
        usdtInrRate: '90',
        total: '5.000000000000000000',
        totalInr: '450.00',
        address: READY,
        network: 'BSC_TESTNET',
      } as never
    if (path === '/wallet/activity') return [] as never
    return {} as never
  })
}

const wrap = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <WithdrawFlow />
      </MemoryRouter>
    </QueryClientProvider>,
  )

beforeEach(() => vi.clearAllMocks())

it('lists allowlisted addresses, no free-text destination field', async () => {
  engine([{ id: '1', address: READY, label: null, usableFrom: past() }])
  wrap()
  await waitFor(() => expect(screen.getByText(READY)).toBeInTheDocument())
  expect(screen.queryByPlaceholderText(/recipient|destination address/i)).toBeNull()
})

it('a cooldown address is shown but not selectable', async () => {
  engine([
    { id: '1', address: READY, label: null, usableFrom: past() },
    { id: '2', address: COOLING, label: null, usableFrom: future() },
  ])
  wrap()
  await waitFor(() => expect(screen.getByText(COOLING)).toBeInTheDocument())
  expect(screen.getByText(/usable from/i)).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: new RegExp(COOLING) })).toBeDisabled()
  expect(screen.getByRole('radio', { name: new RegExp(READY) })).toBeEnabled()
})

it('adding an address requires a 6-digit code and shows the cooldown reply', async () => {
  engine([], () => ({ id: '3', address: NEW_ADDR, label: null, usableFrom: future() }))
  wrap()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: /add address/i }))
  await user.type(screen.getByPlaceholderText(/0x/i), NEW_ADDR)
  const submit = screen.getByRole('button', { name: /save address/i })
  expect(submit).toBeDisabled()
  await user.type(screen.getByLabelText(/code/i), '123456')
  expect(submit).toBeEnabled()
  await user.click(submit)
  await waitFor(() => expect(screen.getByText(/cooldown/i)).toBeInTheDocument())
  expect(screen.queryByText(/ready to use/i)).toBeNull()
  const post = mockApi.mock.calls.find(([, i]) => (i as RequestInit | undefined)?.method === 'POST')!
  expect(JSON.parse((post[1] as RequestInit).body as string)).toMatchObject({
    address: NEW_ADDR,
    code: '123456',
  })
})

it('surfaces the engine error when adding fails', async () => {
  engine([], () => {
    throw new Error('That code is not valid.')
  })
  wrap()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: /add address/i }))
  await user.type(screen.getByPlaceholderText(/0x/i), NEW_ADDR)
  await user.type(screen.getByLabelText(/code/i), '000000')
  await user.click(screen.getByRole('button', { name: /save address/i }))
  await waitFor(() => expect(screen.getByText('That code is not valid.')).toBeInTheDocument())
})
