import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

/** Mutable so one test can sign in as SUPPORT; `/admin/wallets` has no
 *  per-role guard, so both roles reach this page. */
const auth = vi.hoisted(() => ({ roles: ['SUPER_ADMIN'] as string[] }))

vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth')>('@/lib/auth')
  return {
    ...actual,
    useAuth: () => ({
      user: {
        id: 'u-admin',
        email: 'admin@example.test',
        displayName: 'Admin',
        roles: auth.roles,
        mfaEnrolledAt: '2026-01-01T00:00:00.000Z',
      },
      isLoading: false,
      login: vi.fn(),
      logout: vi.fn(),
      refresh: vi.fn(),
    }),
  }
})

import { AdminWallets } from './AdminWalletsPage'
import { api, ApiError } from '@/lib/api'

const mockApi = vi.mocked(api)

const HOT = '0x71C889e2F1d46788B2c99aF0394A723eF1000000'
const GAS = '0x992Bcd12E8a8b191c77F142A9e89d02E1B000000'

const overview = {
  ordersByStatus: {},
  escrowLockedUsdt: '100',
  bondedUsdt: '50',
  revenueUsdt: '12',
  openDisputes: 0,
}

/** Mirrors `CustodyReport`. Every money field is a string (PRD §5.1). */
function custody(over: Record<string, unknown> = {}) {
  return {
    configured: true,
    networkCode: 'BSC_TESTNET',
    hot: {
      address: HOT,
      usdt: '1200.000000000000000000',
      bnb: '0.084000000000000000',
    },
    gas: { address: GAS, bnb: '0.412000000000000000' },
    thresholds: {
      gasFloorBnb: '0.050000000000000000',
      gasTopUpBnb: '0.002000000000000000',
      sweepThresholdUsdt: '10.000000000000000000',
    },
    reconciliation: {
      ledgerUsdt: '1200.000000000000000000',
      onChainUsdt: '1200.000000000000000000',
      drift: '0.000000000000000000',
      tolerance: '0.010000000000000000',
      unbalancedJournals: [],
      clean: true,
    },
    ...over,
  }
}

function renderWallets(custodyResponse: unknown = custody()) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/admin/overview') return overview as never
    if (path === '/admin/withdrawals') return [] as never
    if (path === '/admin/recharge/balance')
      return { balanceInr: '1000.00' } as never
    if (path === '/admin/custody') {
      if (custodyResponse instanceof Error) throw custodyResponse
      return custodyResponse as never
    }
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <AdminWallets />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  mockApi.mockReset()
  auth.roles = ['SUPER_ADMIN']
})
afterEach(cleanup)

it('shows the hot wallet USDT where the demo card used to be', async () => {
  renderWallets()

  // The figure appears in the KPI card and again in the custody row and the
  // reconciliation strip, so count rather than demand a single match.
  await waitFor(() =>
    expect(screen.getAllByText('1200.00 USDT').length).toBeGreaterThan(0),
  )
  expect(screen.getByText('Hot Wallet USDT')).toBeInTheDocument()
  expect(screen.queryByText(/76,440/)).toBeNull()
  expect(screen.queryByText(/Sample Vault Backing/i)).toBeNull()
})

it('drops the three hardcoded demo vaults', async () => {
  renderWallets()

  await waitFor(() => expect(screen.getByText(HOT)).toBeInTheDocument())
  expect(screen.queryByText(/Cold Multi-Sig Vault/i)).toBeNull()
  expect(screen.queryByText(/Platform Fee Treasury Vault/i)).toBeNull()
  expect(screen.queryByText(/On-Chain Vault Infrastructure/i)).toBeNull()
})

it('shows both custody addresses with a BscScan link each', async () => {
  renderWallets()

  await waitFor(() => expect(screen.getByText(HOT)).toBeInTheDocument())
  expect(screen.getByText(GAS)).toBeInTheDocument()
  const links = screen.getAllByRole('link', { name: /BscScan/i })
  expect(links).toHaveLength(2)
  expect(links[0]).toHaveAttribute(
    'href',
    `https://testnet.bscscan.com/address/${HOT}`,
  )
})

/** The operational reason this screen exists (PRD §8.3). */
it('warns when the gas wallet is under the floor', async () => {
  renderWallets(custody({ gas: { address: GAS, bnb: '0.040000000000000000' } }))

  await waitFor(() =>
    expect(screen.getByText(/below the gas floor/i)).toBeInTheDocument(),
  )
})

it('does not warn when the gas wallet is above the floor', async () => {
  renderWallets()

  await waitFor(() => expect(screen.getByText(GAS)).toBeInTheDocument())
  expect(screen.queryByText(/below the gas floor/i)).toBeNull()
})

/** The floor is the settings value the sweeper refuses at, not a constant. */
it('takes the floor from the payload, not from a hardcoded number', async () => {
  renderWallets(
    custody({
      thresholds: {
        gasFloorBnb: '0.500000000000000000',
        gasTopUpBnb: '0.002000000000000000',
        sweepThresholdUsdt: '10.000000000000000000',
      },
    }),
  )

  // 0.412 BNB is comfortable against a 0.05 floor and short against a 0.5 one.
  await waitFor(() =>
    expect(screen.getByText(/below the gas floor/i)).toBeInTheDocument(),
  )
})

it('shows the reconciliation figures the server computed', async () => {
  renderWallets()

  await waitFor(() => expect(screen.getByText(/Reconciled/i)).toBeInTheDocument())
  expect(screen.getByText('Ledger')).toBeInTheDocument()
  expect(screen.getByText('On Chain')).toBeInTheDocument()
  expect(screen.getByText('Drift')).toBeInTheDocument()
  expect(screen.getAllByText('0.00 USDT').length).toBeGreaterThan(0)
})

it('shows a drifted state when the server says it is not clean', async () => {
  renderWallets(
    custody({
      reconciliation: {
        ledgerUsdt: '1200.000000000000000000',
        onChainUsdt: '1700.000000000000000000',
        drift: '500.000000000000000000',
        tolerance: '0.010000000000000000',
        unbalancedJournals: [],
        clean: false,
      },
    }),
  )

  await waitFor(() =>
    expect(screen.getByText(/Drift detected/i)).toBeInTheDocument(),
  )
  expect(screen.getByText('500.00 USDT')).toBeInTheDocument()
  expect(screen.queryByText(/Reconciled/i)).toBeNull()
})

it('says so when the chain is not configured, and draws no zeros', async () => {
  renderWallets({ configured: false })

  await waitFor(() =>
    expect(screen.getByText(/USDT_CONTRACT_ADDRESS/)).toBeInTheDocument(),
  )
  expect(screen.queryAllByRole('link', { name: /BscScan/i })).toHaveLength(0)
  expect(screen.queryByText(/below the gas floor/i)).toBeNull()
  expect(screen.queryByText(/Reconciled/i)).toBeNull()
})

it('shows the load error when the route fails', async () => {
  renderWallets(new ApiError(500, 'ENGINE_DOWN', 'the engine read failed'))

  await waitFor(() =>
    expect(screen.getByText(/Couldn't load this view/i)).toBeInTheDocument(),
  )
})

it('renames the demo button to Check Reserves', async () => {
  renderWallets()

  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: /Check Reserves/i }),
    ).toBeInTheDocument(),
  )
  expect(screen.queryByRole('button', { name: /Run Demo Check/i })).toBeNull()
})

/**
 * `/admin/wallets` has no per-role guard, so SUPPORT renders this page. The
 * custody query is `enabled: isSuperAdmin`, and a disabled query stays
 * `isPending` forever — a panel of skeletons that never resolves reads as a
 * screen still loading, not as one they are not allowed to see.
 */
it('tells SUPPORT the custody figures are not theirs, instead of loading forever', async () => {
  auth.roles = ['SUPPORT']
  renderWallets()

  // Both the KPI card's sub-label and the panel say it, and the panel's branch
  // short-circuits ahead of `isPending` — which is what stops the skeletons.
  await waitFor(() =>
    expect(screen.getAllByText(/super admins only/i).length).toBeGreaterThan(0),
  )
  expect(screen.queryByText(/On-Chain Custody/i)).toBeInTheDocument()
  expect(screen.queryAllByRole('link', { name: /BscScan/i })).toHaveLength(0)
})

it('does not claim a demo preview before any check has run', async () => {
  renderWallets()

  await waitFor(() => expect(screen.getByText(HOT)).toBeInTheDocument())
  expect(screen.queryByText(/Demo preview/i)).toBeNull()
})
