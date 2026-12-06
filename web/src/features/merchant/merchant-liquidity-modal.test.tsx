import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { DepositLiquidityModal } from './components/MerchantModals'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)
const DERIVED = '0x8Ac70Cc894B230b4dbAe1D14a96c277bc6Ca8930'

function mount(answer: () => unknown, onSuccess = vi.fn()) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/address') return answer() as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <DepositLiquidityModal isOpen onClose={() => {}} onSuccess={onSuccess} />
    </QueryClientProvider>,
  )
  return { onSuccess }
}

beforeEach(() => {
  mockApi.mockReset()
  localStorage.clear()
})
afterEach(cleanup)

it("shows the desk's own derived address, from the engine", async () => {
  mount(() => ({ address: DERIVED, network: 'BSC' }))
  expect(await screen.findByText(DERIVED)).toBeInTheDocument()
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/wallet/address'))
})

it('renders none of the three hardcoded addresses', async () => {
  mount(() => ({ address: DERIVED, network: 'BSC' }))
  await screen.findByText(DERIVED)
  for (const fake of [
    'TNxK9q8vP3L2y1M0z5A4B7c8D6e9F0G1H2',
    '0x71C2B5f8A19042b9c73e04a9F68B18e54728d1A3',
    '0x3a8F58e990b7218698B1a20D980c6517aEf51610',
  ]) {
    expect(screen.queryByText(fake)).toBeNull()
  }
})

it('offers only the network the engine actually watches', async () => {
  mount(() => ({ address: DERIVED, network: 'BSC' }))
  await screen.findByText(DERIVED)
  expect(screen.queryByRole('button', { name: /TRC20/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /ERC20/ })).toBeNull()
})

it('never claims a deposit succeeded', async () => {
  const { onSuccess } = mount(() => ({ address: DERIVED, network: 'BSC' }))
  await screen.findByText(DERIVED)
  const confirm = screen.queryByRole('button', { name: /confirm deposit/i })
  expect(confirm).toBeNull()
  expect(onSuccess).not.toHaveBeenCalled()
})

it('shows no address when the engine refuses', async () => {
  mount(() => {
    throw new Error('refused')
  })
  expect(
    await screen.findByText(/could not load your deposit address/i),
  ).toBeInTheDocument()
  expect(screen.queryByText(/^0x[a-fA-F0-9]{40}$/)).toBeNull()
})
