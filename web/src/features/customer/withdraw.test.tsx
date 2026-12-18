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
const ROW_ADDR = '0xDDDD000000000000000000000000000000000004'
const NEW_ADDR = '0xCCCC000000000000000000000000000000000003'
const past = () => new Date(Date.now() - 86_400_000).toISOString()
const future = () => new Date(Date.now() + 86_400_000).toISOString()

function engine(
  list: unknown[],
  post?: () => unknown,
  opts: { avail?: string } = {},
) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/wallet/allowlist' && init?.method === 'POST') return post!() as never
    if (path === '/wallet/withdrawals') return post!() as never
    if (path === '/wallet/allowlist') return list as never
    if (path === '/wallet/address') return { address: READY, network: 'BSC_TESTNET' } as never
    if (path === '/wallet/summary')
      return {
        balances: { AVAILABLE: opts.avail ?? '500.000000000000000000', LOCKED: '0', BONDED: '0', PENDING: '0' },
        usdtInrRate: '90',
        total: opts.avail ?? '500.000000000000000000',
        totalInr: '45000.00',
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

function wrapQc() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <WithdrawFlow />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { qc }
}

beforeEach(() => vi.clearAllMocks())

it('lists allowlisted addresses, no free-text destination field', async () => {
  engine([{ id: '1', address: READY, label: null, usableFrom: past() }])
  wrap()
  await waitFor(() => expect(screen.getByText(READY)).toBeInTheDocument())
  expect(screen.queryByRole('textbox', { name: /recipient|destination|^address$/i })).toBeNull()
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
  await user.type(screen.getByLabelText('Authenticator code'), '123456')
  expect(submit).toBeEnabled()
  await user.click(submit)
  await waitFor(() => expect(screen.getByText(/cooldown/i)).toBeInTheDocument())
  expect(screen.queryByText(/^Address saved\.$/)).toBeNull()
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
  await user.type(screen.getByLabelText('Authenticator code'), '000000')
  await user.click(screen.getByRole('button', { name: /save address/i }))
  await waitFor(() => expect(screen.getByText('That code is not valid.')).toBeInTheDocument())
})

// ---- withdraw submit + honest receipt ----
const ROW = {
  id: 'w1',
  amount: '25.500000000000000000',
  fee: '1.000000000000000000',
  address: READY,
  status: 'APPROVED' as 'QUEUED' | 'APPROVED' | 'SENT' | 'REJECTED',
  txHash: null,
  createdAt: '2026-11-29T00:00:00.000Z',
}
const usable = [{ id: '1', address: READY, label: null, usableFrom: past() }]
const withdrawCalls = () =>
  mockApi.mock.calls.filter(([p]) => p === '/wallet/withdrawals') as [string, RequestInit][]
const keyOf = (c: [string, RequestInit]) =>
  (c[1].headers as Record<string, string>)['Idempotency-Key']

async function fill(user: ReturnType<typeof userEvent.setup>, amount: string, code = '123456') {
  await user.click(await screen.findByRole('radio', { name: new RegExp(READY) }))
  const amt = screen.getByLabelText('Withdrawal amount')
  await user.clear(amt)
  await user.type(amt, amount)
  const c = screen.getByLabelText(/authorize withdrawal/i)
  await user.clear(c)
  await user.type(c, code)
}
const submitBtn = () => screen.getByRole('button', { name: /^withdraw$|submitting/i })

it('available balance comes from the wallet summary, not a hardcode', async () => {
  engine(usable, undefined, { avail: '12.000000000000000000' })
  wrap()
  await waitFor(() => expect(screen.getByText(/Available: 12\.00 USDT/)).toBeInTheDocument())
  expect(screen.queryByText(/1,420\.50/)).toBeNull()
})

it('submits address + amount + code with an Idempotency-Key header', async () => {
  engine(usable, () => ROW)
  wrap()
  const user = userEvent.setup()
  await fill(user, '25.5')
  await user.click(submitBtn())
  await waitFor(() => expect(withdrawCalls()).toHaveLength(1))
  const [, init] = withdrawCalls()[0]
  expect(JSON.parse(init.body as string)).toEqual({ address: READY, amount: '25.5', code: '123456' })
  expect(keyOf(withdrawCalls()[0])).toBeTruthy()
})

it('disables submit while pending so a double click sends one request', async () => {
  engine(usable, () => new Promise(() => {}))
  wrap()
  const user = userEvent.setup()
  await fill(user, '10')
  await user.dblClick(submitBtn())
  await waitFor(() => expect(submitBtn()).toBeDisabled())
  expect(withdrawCalls()).toHaveLength(1)
})

it('reuses the key across a failed retry, new key after success', async () => {
  let n = 0
  engine(usable, () => {
    n += 1
    if (n === 1) throw new Error('Network down')
    return ROW
  })
  wrap()
  const user = userEvent.setup()
  await fill(user, '10')
  await user.click(submitBtn())
  await screen.findByText('Network down')
  await user.click(submitBtn())
  await screen.findByText(/sending shortly/i)
  expect(withdrawCalls()).toHaveLength(2)
  const [k1, k2] = withdrawCalls().map(keyOf)
  expect(k1).toBeTruthy()
  expect(k2).toBe(k1)

  // success cleared the form; the very same intent again gets a NEW key.
  await fill(user, '10', '654321')
  await user.click(submitBtn())
  await waitFor(() => expect(withdrawCalls()).toHaveLength(3))
  expect(keyOf(withdrawCalls()[2])).toBeTruthy()
  expect(keyOf(withdrawCalls()[2])).not.toBe(k1)
})

it('regenerates the key when the amount changes', async () => {
  let n = 0
  engine(usable, () => {
    n += 1
    throw new Error(`fail ${n}`)
  })
  wrap()
  const user = userEvent.setup()
  await fill(user, '10')
  await user.click(submitBtn())
  await screen.findByText('fail 1')
  await user.type(screen.getByLabelText('Withdrawal amount'), '5')
  await user.click(submitBtn())
  await screen.findByText('fail 2')
  const [a, b] = withdrawCalls().map(keyOf)
  expect(JSON.parse(withdrawCalls()[1][1].body as string).amount).toBe('105')
  expect(b).not.toBe(a)
})

it('renders the receipt from the server row, not the form', async () => {
  engine(usable, () => ({
    ...ROW,
    address: ROW_ADDR,
    amount: '24.500000000000000000',
    fee: '0.500000000000000000',
  }))
  wrap()
  const user = userEvent.setup()
  await fill(user, '99')
  await user.click(submitBtn())
  await screen.findByText(/sending shortly/i)
  expect(screen.getByText('24.50 USDT')).toBeInTheDocument()
  expect(screen.getByText('0.50 USDT')).toBeInTheDocument()
  expect(screen.getByText(ROW_ADDR)).toBeInTheDocument()
  expect(screen.queryByText(/99/)).toBeNull()
  expect(screen.queryByText(/broadcast/i)).toBeNull()
})

it('a QUEUED withdrawal reads as queued for review', async () => {
  engine(usable, () => ({ ...ROW, status: 'QUEUED' }))
  wrap()
  const user = userEvent.setup()
  await fill(user, '25.5')
  await user.click(submitBtn())
  await screen.findByText(/queued for review/i)
  expect(screen.queryByText(/sending shortly/i)).toBeNull()
})

it.each([
  ['SENT', /^Sent$/],
  ['REJECTED', /^Rejected$/],
  ['WEIRD', /Status: WEIRD/],
])('a %s withdrawal never reads as sending shortly', async (status, label) => {
  engine(usable, () => ({ ...ROW, status }))
  wrap()
  const user = userEvent.setup()
  await fill(user, '25.5')
  await user.click(submitBtn())
  await screen.findByText(label)
  expect(screen.queryByText(/sending shortly/i)).toBeNull()
})

it('surfaces the engine error, no receipt', async () => {
  const msg = 'That address is not usable until 2026-12-01T00:00:00.000Z. Try later.'
  engine(usable, () => {
    throw new Error(msg)
  })
  wrap()
  const user = userEvent.setup()
  await fill(user, '25.5')
  await user.click(submitBtn())
  await screen.findByText(msg)
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.queryByText(/submitted/i)).toBeNull()
})

it('amount accepts only decimal characters', async () => {
  engine(usable)
  wrap()
  const user = userEvent.setup()
  await screen.findByText(READY)
  const amt = screen.getByLabelText('Withdrawal amount')
  await user.type(amt, '1a2.3.4e')
  expect(amt).toHaveValue('12.34')
})

it('disables submit and shows an error when the amount exceeds available balance or is zero', async () => {
  engine(usable, () => ROW, { avail: '1.000000000000000000' })
  wrap()
  const user = userEvent.setup()

  await fill(user, '0')
  expect(await screen.findByRole('alert')).toHaveTextContent(/greater than 0/i)
  expect(submitBtn()).toBeDisabled()

  await fill(user, '65656464')
  expect(await screen.findByRole('alert')).toHaveTextContent(/Insufficient balance/i)
  expect(submitBtn()).toBeDisabled()
  expect(withdrawCalls()).toHaveLength(0)
})

it('does not submit for an address that is no longer usable', async () => {
  engine(usable, () => ROW)
  const { qc } = wrapQc()
  const user = userEvent.setup()
  await fill(user, '10')
  expect(submitBtn()).toBeEnabled()
  engine([], () => ROW)
  await qc.invalidateQueries({ queryKey: ['allowlist'] })
  await waitFor(() => expect(submitBtn()).toBeDisabled())
  expect(withdrawCalls()).toHaveLength(0)
})
