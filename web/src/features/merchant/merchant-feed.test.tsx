import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: vi.fn(),
}))

import { MerchantAvailable } from './MerchantAvailablePage'
import { api, ApiError } from '@/lib/api'

const mockApi = vi.mocked(api)

const feedOrder = (over: Record<string, unknown> = {}) => ({
  orderId: 'f1',
  side: 'BUY',
  usdtAmount: '50.000000000000000000',
  inrAmount: '4575.00',
  customerRate: '91.5',
  platformFeeUsdt: '0.5',
  broadcastAt: '2026-12-02T00:00:00.000Z',
  expiresAt: '2026-12-02T00:15:00.000Z',
  obligationUsdt: '50.500000000000000000',
  ...over,
})

let feed: unknown[] = []
let acceptImpl: (init?: RequestInit) => unknown = () => ({ orderId: 'f1' })

function setup() {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/p2p/merchant/feed') return feed as never
    if (path.endsWith('/accept')) return acceptImpl(init) as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const spy = vi.spyOn(qc, 'invalidateQueries')
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MerchantAvailable />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { qc, spy }
}

const feedCalls = () => mockApi.mock.calls.filter(([p]) => p === '/p2p/merchant/feed')
const acceptCalls = () => mockApi.mock.calls.filter(([p]) => (p as string).endsWith('/accept'))

async function openAccept() {
  await userEvent.click(await screen.findByRole('button', { name: /^accept order$/i }))
}
const confirm = () => userEvent.click(screen.getByRole('button', { name: /accept order & lock escrow/i }))

beforeEach(() => {
  vi.clearAllMocks()
  feed = [feedOrder()]
  acceptImpl = () => ({ orderId: 'f1' })
})

it('lists the live feed, each row showing the real obligationUsdt via dp2', async () => {
  feed = [feedOrder(), feedOrder({ orderId: 'f2', obligationUsdt: '101.123456789012345678', usdtAmount: '100', inrAmount: '9150.00' })]
  setup()
  expect(await screen.findAllByText(/50\.50 USDT/)).not.toHaveLength(0)
  expect(screen.getAllByText(/101\.12 USDT/)).not.toHaveLength(0)
  expect(screen.getByText(/f1/)).toBeInTheDocument()
  expect(screen.getByText(/f2/)).toBeInTheDocument()
})

it('accept success invalidates wallet, merchant-feed and overview and closes the modal', async () => {
  const { spy } = setup()
  await openAccept()
  await confirm()
  await waitFor(() => expect(acceptCalls()).toHaveLength(1))
  const [path, init] = acceptCalls()[0]
  expect(path).toBe('/p2p/orders/f1/accept')
  expect((init as RequestInit).headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
  await waitFor(() => {
    const keys = spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey))
    expect(keys).toEqual(expect.arrayContaining(['["wallet"]', '["merchant-feed"]', '["overview"]']))
  })
  await waitFor(() => expect(screen.queryByRole('button', { name: /accept order & lock escrow/i })).toBeNull())
})

it('a 409 ORDER_ALREADY_ASSIGNED shows already taken and refetches the feed', async () => {
  acceptImpl = () => {
    throw new ApiError(409, 'ORDER_ALREADY_ASSIGNED', 'Order already assigned')
  }
  setup()
  await openAccept()
  await waitFor(() => expect(feedCalls()).toHaveLength(1))
  await confirm()
  expect(await screen.findByText(/already taken/i)).toBeInTheDocument()
  await waitFor(() => expect(feedCalls().length).toBeGreaterThan(1))
})

it('a 403 ineligible renders the server refusal, not a success toast', async () => {
  acceptImpl = () => {
    throw new ApiError(403, 'MERCHANT_BOND_INSUFFICIENT', 'Bond too low to accept this order')
  }
  setup()
  await openAccept()
  await confirm()
  expect(await screen.findByText(/Failed: Bond too low to accept this order/)).toBeInTheDocument()
  expect(screen.queryByText(/accepted/i)).toBeNull()
})

it("a self-dealing refusal renders in the server's words", async () => {
  acceptImpl = () => {
    throw new ApiError(403, 'SELF_DEAL', 'You cannot accept your own order')
  }
  setup()
  await openAccept()
  await confirm()
  expect(await screen.findByText(/Failed: You cannot accept your own order/)).toBeInTheDocument()
})

it('an order gone from the feed on refetch disappears from the list', async () => {
  feed = [feedOrder(), feedOrder({ orderId: 'f2' })]
  const { qc } = setup()
  expect(await screen.findByText(/f2/)).toBeInTheDocument()
  feed = [feedOrder()]
  await qc.invalidateQueries({ queryKey: ['merchant-feed'] })
  await waitFor(() => expect(screen.queryByText(/f2/)).toBeNull())
  expect(screen.getByText(/f1/)).toBeInTheDocument()
})

const acceptKey = (i: number) =>
  ((acceptCalls()[i][1] as RequestInit).headers as Record<string, string>)['Idempotency-Key']

it('reuses the same Idempotency-Key when retrying the same order after a failure', async () => {
  acceptImpl = () => {
    throw new ApiError(403, 'MERCHANT_BOND_INSUFFICIENT', 'Bond too low')
  }
  setup()
  await openAccept()
  await confirm()
  await screen.findByText(/Failed: Bond too low/)
  await confirm()
  await waitFor(() => expect(acceptCalls()).toHaveLength(2))
  expect(acceptCalls().map(([p]) => p)).toEqual(['/p2p/orders/f1/accept', '/p2p/orders/f1/accept'])
  expect(acceptKey(0)).toBeTruthy()
  expect(acceptKey(1)).toBe(acceptKey(0))
})

it('uses a different Idempotency-Key for a different order', async () => {
  feed = [feedOrder(), feedOrder({ orderId: 'f2' })]
  acceptImpl = () => {
    throw new ApiError(403, 'MERCHANT_BOND_INSUFFICIENT', 'Bond too low')
  }
  setup()
  const buttons = await screen.findAllByRole('button', { name: /^accept order$/i })
  await userEvent.click(buttons[0])
  await confirm()
  await screen.findByText(/Failed: Bond too low/)
  await userEvent.click(screen.getAllByRole('button').find((b) => b.querySelector('svg.lucide-x'))!)
  await userEvent.click((await screen.findAllByRole('button', { name: /^accept order$/i }))[1])
  await confirm()
  await waitFor(() => expect(acceptCalls()).toHaveLength(2))
  expect(acceptCalls()[1][0]).toBe('/p2p/orders/f2/accept')
  expect(acceptKey(1)).not.toBe(acceptKey(0))
})
