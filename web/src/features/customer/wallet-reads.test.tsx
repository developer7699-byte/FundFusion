import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { fetchOverview, fetchWallet, fetchActivity, fetchAddress, dp2 } from './wallet-adapter'
import { WalletHome } from './wallet-flows'
import { AppProviders } from '@/app/providers'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

// Engine money is 18-dp strings — the render path must reduce them to 2 dp.
function mockSummary(over: Record<string, unknown> = {}) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/summary')
      return {
        balances: {
          AVAILABLE: '12.000000000000000000',
          LOCKED: '0.000000000000000000',
          BONDED: '0.000000000000000000',
          PENDING: '1.000000000000000000',
        },
        usdtInrRate: '90',
        total: '13.000000000000000000',
        totalInr: '1170.00',
        address: '0xabc',
        network: 'BSC_TESTNET',
        ...over,
      } as never
    if (path === '/wallet/activity')
      // The real v1 contract (api wallet/v1/activity.service.ts): kind/
      // direction/bucket/memo/createdAt, NOT type/status. The timestamp field
      // is `at` only inside the service's own SQL select alias — the row it
      // returns, and the controller spreads, names it `createdAt`.
      return [
        {
          id: 't1',
          kind: 'DEPOSIT',
          bucket: 'AVAILABLE',
          direction: 'CREDIT',
          amount: '5',
          assetSymbol: 'USDT',
          memo: 'deposit 0xabc',
          createdAt: '2026-12-04T00:00:00.000Z',
          amountInr: '450.00',
        },
      ] as never
    return {} as never
  })
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  mockSummary()
})

it('dp2 trims 18-dp strings to 2 dp', () => {
  expect(dp2('12.000000000000000000')).toBe('12.00')
  expect(dp2('0.000000000000000000')).toBe('0.00')
  expect(dp2('5')).toBe('5.00')
})

it('fetchOverview passes the engine total through, no client math', async () => {
  const o = await fetchOverview()
  expect(o.wallet.totalUsdt).toBe('13.000000000000000000')
  expect(o.wallet.inrEstimate).toBe('1170.00')
  expect(o.usdtInrRate).toBe('90')
  expect(o.totals.transactions).toBe(1)
})

it('fetchWallet is USDT only and uses the engine total', async () => {
  const w = await fetchWallet()
  expect(w.assets).toHaveLength(1)
  expect(w.assets[0].symbol).toBe('USDT')
  expect(w.wallet.availableUsdt).toBe('12.000000000000000000')
  expect(w.wallet.totalUsdt).toBe('13.000000000000000000')
})

it('maps the v1 activity contract (kind/at) onto the web shape (type/createdAt)', async () => {
  const w = await fetchWallet()
  const row = w.activity[0]
  // Real rows carry kind/at, not type/createdAt. The adapter must normalise so
  // consumers reading r.type / r.createdAt never hit undefined (crash guard).
  expect(row.type).toBe('DEPOSIT')
  expect(row.createdAt).toBe('2026-12-04T00:00:00.000Z')
  expect(typeof row.status).toBe('string')
})

it('fetchWallet surfaces BONDED collateral as a string, no client math', async () => {
  mockSummary({
    balances: {
      AVAILABLE: '12.000000000000000000',
      LOCKED: '0.000000000000000000',
      BONDED: '7.500000000000000000',
      PENDING: '0.000000000000000000',
    },
  })
  const w = await fetchWallet()
  expect(w.wallet.bondedUsdt).toBe('7.500000000000000000')
})

it('rate down → empty INR, never NaN', async () => {
  mockSummary({ usdtInrRate: null, totalInr: null })
  const o = await fetchOverview()
  expect(o.wallet.inrEstimate).toBe('')
  expect(o.usdtInrRate).toBe('')
})

it('fetchActivity finds the row by id, throws when missing', async () => {
  const row = await fetchActivity('t1')
  expect(row.type).toBe('DEPOSIT')
  await expect(fetchActivity('missing')).rejects.toThrow()
})

// The transactions screen renders `new Date(row.createdAt)`. Reading the wrong
// wire field leaves it undefined, which renders as the string "Invalid Date"
// on every row rather than throwing — so assert the timestamp survives the
// normalisation, not merely that the row exists.
it('activity rows carry a parseable timestamp from the engine', async () => {
  const row = await fetchActivity('t1')
  expect(row.createdAt).toBe('2026-12-04T00:00:00.000Z')
  expect(Number.isNaN(new Date(row.createdAt).getTime())).toBe(false)

  const o = await fetchOverview()
  for (const r of o.recent) {
    expect(Number.isNaN(new Date(r.createdAt).getTime())).toBe(false)
  }
})

it('fetchAddress returns the engine deposit address', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/address')
      return { address: '0xDEADBEEF', network: 'BSC_TESTNET' } as never
    return {} as never
  })
  const a = await fetchAddress()
  expect(a.address).toBe('0xDEADBEEF')
  expect(a.network).toBe('BSC_TESTNET')
})

it('WalletHome renders 18-dp balances at 2 dp and resolves the locked badge', async () => {
  render(
    <MemoryRouter>
      <AppProviders>
        <WalletHome />
      </AppProviders>
    </MemoryRouter>,
  )
  await waitFor(() => expect(screen.getAllByText(/13\.00/).length).toBeGreaterThan(0))
  // No raw 18-dp leaks anywhere.
  expect(screen.queryByText(/0000000000/)).toBeNull()
  // locked is 0 → the badge resolves to "Available", never "Locked: 0.000…".
  expect(screen.queryByText(/Locked: 0/)).toBeNull()
})
