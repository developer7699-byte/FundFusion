import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AdminGiftCards } from './AdminGiftCardsPage'
import { api, ApiError } from '@/lib/api'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { MemoryRouter } from 'react-router-dom'

const mockApi = vi.mocked(api)

interface Routed {
  path: string
  init?: { method?: string; body?: string }
}

const calls: Routed[] = []

function sentBody(call: Routed): Record<string, unknown> | undefined {
  return call.init?.body ? (JSON.parse(call.init.body) as Record<string, unknown>) : undefined
}

function callTo(match: string | RegExp): Routed | undefined {
  return calls.find((c) =>
    typeof match === 'string' ? c.path.startsWith(match) : match.test(c.path),
  )
}

const card = (over: Record<string, unknown> = {}) => ({
  id: 'vc-1',
  brandSlug: 'amazon',
  brandName: 'Amazon Gift Card',
  faceValueInr: '500.00',
  codeMasked: 'AMZN--------',
  hasPin: true,
  expiresAt: '2027-06-30T00:00:00.000Z',
  status: 'AVAILABLE',
  exposedAt: null,
  soldOrderId: null,
  soldOrderDisplayId: null,
  displayId: 'VLT4P8T2N6VWXY',
  createdAt: '2026-12-14T19:00:00.000Z',
  costInr: '450.00',
  priceInr: '480.00',
  marginInr: '30.00',
  ...over,
})

const brand = (over: Record<string, unknown> = {}) => ({
  id: 'br-1',
  slug: 'amazon',
  name: 'Amazon Gift Card',
  category: 'Shopping',
  colour: '#ff9900',
  productId: 7,
  lowStockThreshold: 10,
  sellable: 12,
  ...over,
})

type Scenario = {
  vault?: unknown
  vaultError?: unknown
  brands?: unknown[]
  reveal?: unknown
  batch?: unknown
  roles?: string[]
}

function renderVault(scenario: Scenario = {}) {
  const roles = scenario.roles ?? ['SUPER_ADMIN']
  mockApi.mockImplementation(async (path: string, init?: unknown) => {
    calls.push({ path, init: init as Routed['init'] })
    if (path.startsWith('/admin/store/vault/brands')) return (scenario.brands ?? [brand()]) as never
    if (path.includes('/reveal')) return (scenario.reveal ?? { code: 'AMZN-REAL-CODE', pin: '4455' }) as never
    if (path.includes('/void')) return card({ status: 'VOIDED' }) as never
    if (path.startsWith('/admin/store/vault/batches')) {
      return (scenario.batch ?? { batchId: 'b-1', loaded: 2, priceInr: '480.00', rejected: [] }) as never
    }
    if (path.startsWith('/admin/store/vault')) {
      if (scenario.vaultError) throw scenario.vaultError
      return (scenario.vault ?? {
        cards: [card()],
        summary: { count: 1, faceValueInr: '500.00' },
        totals: { costInr: '450.00', priceInr: '480.00', marginInr: '30.00' },
      }) as never
    }
    return {} as never
  })

  const auth = {
    user: {
      id: 'admin-1',
      email: 'admin@example.test',
      displayName: 'Admin',
      roles,
      status: 'ACTIVE',
    },
  } as unknown as AuthContextValue

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <MemoryRouter>
          <AdminGiftCards />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

/** The vault table, once the live read has landed — the table's own header
 *  renders while the read is still in flight, so waiting for it alone would
 *  race every assertion below against the rows. */
async function vaultTable(): Promise<HTMLElement> {
  const table = await screen.findByRole('table', { name: /vault/i })
  await waitFor(() => expect(within(table).getAllByRole('row').length).toBeGreaterThan(1))
  return table
}

beforeEach(() => {
  mockApi.mockReset()
  calls.length = 0
})
afterEach(cleanup)

it('lists the vault the engine returned, not the seeded inventory', async () => {
  renderVault()

  const table = await vaultTable()
  expect(within(table).getByText('AMZN--------')).toBeInTheDocument()
  expect(within(table).getByText(/Amazon Gift Card/)).toBeInTheDocument()
  // The mock's own seeded rows are gone with the bindings that served them.
  expect(screen.queryByText('INV-101')).not.toBeInTheDocument()
  expect(screen.queryByText('AMZN-9921-4820-KMS2')).not.toBeInTheDocument()
  expect(callTo('/admin/store/vault')).toBeDefined()
})

it('renders the server totals and computes no figure itself', async () => {
  renderVault({
    vault: {
      cards: [card({ id: 'vc-1' }), card({ id: 'vc-2', costInr: '400.00', priceInr: '470.00', marginInr: '70.00' })],
      summary: { count: 2, faceValueInr: '1000.00' },
      // Deliberately not the sum of the two rows above: whatever the server
      // says is what renders, because the browser never adds money up.
      totals: { costInr: '850.00', priceInr: '950.00', marginInr: '100.00' },
    },
  })

  await vaultTable()
  const strip = screen.getByTestId('vault-totals')
  expect(within(strip).getByText(/850\.00/)).toBeInTheDocument()
  expect(within(strip).getByText(/950\.00/)).toBeInTheDocument()
  expect(within(strip).getByText(/100\.00/)).toBeInTheDocument()
})

it('hides the money columns and the totals strip when the response omits them', async () => {
  renderVault({
    roles: ['SUPPORT'],
    vault: {
      cards: [
        {
          id: 'vc-1',
          brandSlug: 'amazon',
          brandName: 'Amazon Gift Card',
          faceValueInr: '500.00',
          codeMasked: 'AMZN--------',
          hasPin: true,
          expiresAt: null,
          status: 'AVAILABLE',
          exposedAt: null,
          soldOrderId: null,
          soldOrderDisplayId: null,
          createdAt: '2026-12-14T19:00:00.000Z',
        },
      ],
      summary: { count: 1, faceValueInr: '500.00' },
    },
  })

  const table = await vaultTable()
  expect(within(table).queryByRole('columnheader', { name: /paid/i })).not.toBeInTheDocument()
  expect(within(table).queryByRole('columnheader', { name: /margin/i })).not.toBeInTheDocument()
  expect(screen.queryByTestId('vault-totals')).not.toBeInTheDocument()
  // A support agent sees a complete screen, not one with holes in it.
  expect(within(table).getByText('AMZN--------')).toBeInTheDocument()
  expect(within(table).getByText(/500\.00/)).toBeInTheDocument()
})

it('shows the stock tile from the server summary', async () => {
  renderVault({
    vault: {
      cards: [card()],
      summary: { count: 137, faceValueInr: '68500.00' },
      totals: { costInr: '1.00', priceInr: '2.00', marginInr: '1.00' },
    },
  })

  await vaultTable()
  const tile = screen.getByTestId('vault-stock-tile')
  expect(within(tile).getByText(/137/)).toBeInTheDocument()
  expect(within(tile).getByText(/68,500\.00/)).toBeInTheDocument()
})

it('loads a pasted batch and shows which lines were rejected and why', async () => {
  renderVault({
    batch: {
      batchId: 'b-1',
      loaded: 2,
      priceInr: '480.00',
      rejected: [{ line: 3, reason: 'this code is already in the vault' }],
    },
  })
  await vaultTable()

  // The tab's own control; the page header carries a second way in.
  await userEvent.click(screen.getByRole('button', { name: /^load stock$/i }))
  await userEvent.type(screen.getByLabelText(/brand slug/i), 'amazon')
  await userEvent.type(screen.getByLabelText(/face value/i), '500.00')
  await userEvent.type(screen.getByLabelText(/what we paid/i), '450.00')
  await userEvent.type(screen.getByLabelText(/codes/i), 'A-1\nA-2\nA-1')
  await userEvent.click(screen.getByRole('button', { name: /^load batch$/i }))

  await waitFor(() => expect(callTo('/admin/store/vault/batches')).toBeDefined())
  expect(sentBody(callTo('/admin/store/vault/batches')!)).toMatchObject({
    brandSlug: 'amazon',
    faceValueInr: '500.00',
    costInr: '450.00',
    codes: 'A-1\nA-2\nA-1',
  })
  const report = await screen.findByTestId('vault-batch-report')
  expect(within(report).getByText(/2/)).toBeInTheDocument()
  expect(within(report).getByText(/line 3/i)).toBeInTheDocument()
  expect(within(report).getByText(/already in the vault/i)).toBeInTheDocument()
})

it('reveals a code only after a reason is typed, and marks the card exposed', async () => {
  renderVault()
  const table = await vaultTable()

  await userEvent.click(within(table).getByRole('button', { name: /reveal/i }))
  const confirm = screen.getByRole('button', { name: /^reveal code$/i })
  expect(confirm).toBeDisabled()

  await userEvent.type(screen.getByLabelText(/reason/i), 'ticket #4821, verifying the code we sent')
  await userEvent.click(confirm)

  await waitFor(() => expect(callTo(/\/reveal$/)).toBeDefined())
  expect(sentBody(callTo(/\/reveal$/)!)).toEqual({
    reason: 'ticket #4821, verifying the code we sent',
  })
  expect(await screen.findByText('AMZN-REAL-CODE')).toBeInTheDocument()
})

it('does not keep showing a revealed code once its window is closed', async () => {
  renderVault()
  const table = await vaultTable()

  await userEvent.click(within(table).getByRole('button', { name: /reveal/i }))
  await userEvent.type(screen.getByLabelText(/reason/i), 'support ticket #4821')
  await userEvent.click(screen.getByRole('button', { name: /^reveal code$/i }))
  expect(await screen.findByText('AMZN-REAL-CODE')).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: /close/i }))

  expect(screen.queryByText('AMZN-REAL-CODE')).not.toBeInTheDocument()
})

it('marks a card whose code has already been exposed', async () => {
  renderVault({
    vault: {
      cards: [card({ exposedAt: '2026-12-15T04:00:00.000Z' })],
      summary: { count: 1, faceValueInr: '500.00' },
      totals: { costInr: '450.00', priceInr: '480.00', marginInr: '30.00' },
    },
  })

  const table = await vaultTable()
  expect(within(table).getByText(/exposed/i)).toBeInTheDocument()
})

it('voids an unsold card with a reason', async () => {
  renderVault()
  const table = await vaultTable()

  await userEvent.click(within(table).getByRole('button', { name: /void/i }))
  const confirm = screen.getByRole('button', { name: /^void card$/i })
  expect(confirm).toBeDisabled()

  await userEvent.type(screen.getByLabelText(/reason/i), 'distributor confirmed a double sale')
  await userEvent.click(confirm)

  await waitFor(() => expect(callTo(/\/void$/)).toBeDefined())
  expect(sentBody(callTo(/\/void$/)!)).toEqual({
    reason: 'distributor confirmed a double sale',
  })
})

it('offers no void on a sold card', async () => {
  renderVault({
    vault: {
      cards: [
        card({ status: 'SOLD', soldOrderId: 'gco-9', soldOrderDisplayId: 'GFT7K2M9XQPTB' }),
      ],
      summary: { count: 1, faceValueInr: '500.00' },
      totals: { costInr: '450.00', priceInr: '480.00', marginInr: '30.00' },
    },
  })

  const table = await vaultTable()
  expect(within(table).queryByRole('button', { name: /void/i })).not.toBeInTheDocument()
  // Both ids on this row are codes now; neither uuid is on screen.
  expect(within(table).getByText('GFT7K2M9XQPTB')).toBeInTheDocument()
  expect(within(table).getAllByText('VLT4P8T2N6VWXY').length).toBeGreaterThan(0)
  expect(within(table).queryByText('gco-9')).not.toBeInTheDocument()
})

it('offers a SUPPORT caller no mutation at all', async () => {
  renderVault({
    roles: ['SUPPORT'],
    vault: {
      cards: [card({ costInr: undefined, priceInr: undefined, marginInr: undefined })],
      summary: { count: 1, faceValueInr: '500.00' },
    },
  })

  const table = await vaultTable()
  expect(within(table).queryByRole('button', { name: /void/i })).not.toBeInTheDocument()
  expect(within(table).queryByRole('button', { name: /reveal/i })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /load stock/i })).not.toBeInTheDocument()
})

it('shows an honest error when a vault read is refused', async () => {
  renderVault({ vaultError: new ApiError(403, 'FORBIDDEN', 'staff only') })

  expect(await screen.findByText(/access required/i)).toBeInTheDocument()
  expect(screen.queryByRole('table', { name: /vault/i })).not.toBeInTheDocument()
})

it('filters the list by brand and by status through the API, never in the browser', async () => {
  renderVault({ brands: [brand(), brand({ id: 'br-2', slug: 'flipkart', name: 'Flipkart', sellable: 0 })] })
  await vaultTable()

  await userEvent.selectOptions(screen.getByLabelText(/^brand$/i), 'flipkart')
  await waitFor(() => expect(callTo(/brandSlug=flipkart/)).toBeDefined())

  await userEvent.selectOptions(screen.getByLabelText(/^status$/i), 'VOIDED')
  await waitFor(() => expect(callTo(/status=VOIDED/)).toBeDefined())
})

it('sets a brand low-stock threshold against the stock it is measured on', async () => {
  renderVault()
  await vaultTable()

  await userEvent.click(screen.getByRole('button', { name: /low stock/i }))
  const panel = screen.getByTestId('vault-threshold')
  // What the threshold is compared against, from the brands read.
  expect(within(panel).getByText(/12/)).toBeInTheDocument()

  await userEvent.clear(within(panel).getByLabelText(/threshold/i))
  await userEvent.type(within(panel).getByLabelText(/threshold/i), '25')
  await userEvent.type(within(panel).getByLabelText(/reason/i), 'this brand moves faster than the default')
  await userEvent.click(within(panel).getByRole('button', { name: /save/i }))

  await waitFor(() => expect(callTo('/admin/store/vault/brands/amazon')).toBeDefined())
  const call = callTo('/admin/store/vault/brands/amazon')!
  expect(call.init?.method).toBe('PATCH')
  expect(sentBody(call)).toEqual({
    lowStockThreshold: 25,
    reason: 'this brand moves faster than the default',
  })
})
