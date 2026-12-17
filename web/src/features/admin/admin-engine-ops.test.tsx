import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AdminGiftCards } from './AdminGiftCardsPage'
import { api } from '@/lib/api'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { MemoryRouter } from 'react-router-dom'
/** A signed-in SUPER_ADMIN, which is who these screens are for. */
const ADMIN_AUTH = {
  user: {
    id: 'admin-1',
    email: 'admin@example.test',
    displayName: 'Admin',
    roles: ['SUPER_ADMIN'],
    status: 'ACTIVE',
  },
} as unknown as AuthContextValue


const mockApi = vi.mocked(api)

/** What `GET /api/v1/health` on the engine actually answers. */
const health = (over: Record<string, unknown> = {}) => ({
  status: 'ok',
  version: '3.0.0',
  mode: 'DRY_RUN',
  purchases_paused: false,
  pause_reason: '',
  accounts_total: 5,
  accounts_healthy: 4,
  catalog_sync_stale: false,
  last_sync_at: '2026-12-13T06:30:00.000Z',
  unacknowledged_alerts: 2,
  ...over,
})

/** One row of the engine's `list_alerts` (`core/runtime.py:167`). */
const alert = (over: Record<string, unknown> = {}) => ({
  id: 7,
  alert_type: 'SYNC_FAILED',
  severity: 'CRITICAL',
  title: 'Catalog Sync Failed',
  message: 'swiggy: Rooter returned HTTP 500',
  product_keyword: 'swiggy',
  order_id: null,
  acknowledged: false,
  created_at: '2026-12-13T05:00:00.000Z',
  ...over,
})

/** One entry of the engine's grouped stock report (`catalog_sync.py:621`). */
const stockEntry = (over: Record<string, unknown> = {}) => ({
  name: 'Swiggy Money',
  keyword: 'swiggy',
  category: 'FOOD',
  is_active: true,
  ui_drift_count: 0,
  auto_paused_reason: null,
  in_stock_count: 4,
  oos_count: 0,
  oos_packs: [],
  allow_custom: false,
  stock_status: 'IN_STOCK',
  ...over,
})

const stockReport = (over: Record<string, unknown> = {}) => ({
  in_stock: [stockEntry()],
  partial: [],
  out_of_stock: [
    stockEntry({
      name: 'Zomato Gold',
      keyword: 'zomato',
      in_stock_count: 0,
      oos_count: 3,
      oos_packs: ['Rs. 500', 'Rs. 750'],
      stock_status: 'OUT_OF_STOCK',
    }),
  ],
  paused_products: [],
  status_by_keyword: { swiggy: 'IN_STOCK', zomato: 'OUT_OF_STOCK' },
  sync_status: { status: 'SUCCESS' },
  ...over,
})

interface Routed {
  path: string
  init?: { method?: string; body?: string }
}

/** The adapter sends a JSON string, the way every other mutation here does. */
function sentBody(call: Routed): Record<string, unknown> | undefined {
  return call.init?.body
    ? (JSON.parse(call.init.body) as Record<string, unknown>)
    : undefined
}

interface Opts {
  alerts?: unknown[]
  stock?: unknown
  margin?: unknown
  /** Each successive `GET .../engine/health` answers the next entry. */
  healthSequence?: unknown[]
  syncAnswer?: unknown
}

const calls: Routed[] = []

function renderOps(opts: Opts = {}): void {
  let healthReads = 0
  mockApi.mockImplementation(async (path: string, init?: unknown) => {
    calls.push({ path, init: init as Routed['init'] })
    // The vault reads fire on every tab — the stock tile above the tabs is
    // served by them. Answered with an empty vault so this suite exercises
    // the engine, not the vault. Guarded on the path being a string at all:
    // this double is also reached once while React is tearing the tree down.
    if (typeof path === 'string' && path.startsWith('/admin/store/vault/brands')) {
      return [] as never
    }
    if (typeof path === 'string' && path.startsWith('/admin/store/vault')) {
      return { cards: [], summary: { count: 0, faceValueInr: '0.00' } } as never
    }
    if (path === '/admin/store/held') return [] as never
    if (path === '/admin/store/engine/health') {
      const seq = opts.healthSequence ?? [health()]
      const answer = seq[Math.min(healthReads, seq.length - 1)]
      healthReads += 1
      return answer as never
    }
    if (path === '/admin/store/alerts') {
      return { alerts: opts.alerts ?? [], count: (opts.alerts ?? []).length } as never
    }
    if (path === '/admin/store/stock') return (opts.stock ?? stockReport()) as never
    if (path === '/admin/store/margin') {
      return (opts.margin ?? { global_margin_percent: 2.5 }) as never
    }
    if (path === '/admin/store/sync') {
      return (opts.syncAnswer ?? { ok: true, status: 'SUCCESS' }) as never
    }
    return { ok: true } as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // These screens read the signed-in role and their own path, so they need
  // an auth context and a router. Neither was required when this suite was
  // written.
  render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={ADMIN_AUTH}>
        <MemoryRouter>
          <AdminGiftCards />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

async function openEngineTab(): Promise<void> {
  await userEvent.click(
    screen.getByRole('button', { name: /fulfilment engine/i }),
  )
  // The catalogue section only renders once health has answered.
  await waitFor(() =>
    expect(screen.getByRole('heading', { name: /catalogue/i })).toBeInTheDocument(),
  )
}

async function openAlertsTab(): Promise<void> {
  await userEvent.click(screen.getByRole('button', { name: /engine alerts/i }))
}

function callsTo(path: string, method?: string): Routed[] {
  return calls.filter(
    (c) => c.path === path && (!method || c.init?.method === method),
  )
}

beforeEach(() => {
  mockApi.mockReset()
  calls.length = 0
})
afterEach(cleanup)

it('lists unacknowledged alerts newest first and acknowledges one', async () => {
  // Handed to us oldest-first on purpose: the order on screen is the screen's
  // own promise, not an ordering we inherit from the engine's query.
  renderOps({
    alerts: [
      alert({ id: 4, title: 'Account session expired', severity: 'WARNING' }),
      alert({ id: 12, title: 'Catalog Sync Failed', severity: 'CRITICAL' }),
    ],
  })
  await openAlertsTab()

  await waitFor(() =>
    expect(screen.getByText('Catalog Sync Failed')).toBeInTheDocument(),
  )
  const rows = screen.getAllByRole('listitem')
  expect(rows[0]).toHaveTextContent('Catalog Sync Failed')
  expect(rows[1]).toHaveTextContent('Account session expired')

  await userEvent.type(
    screen.getByLabelText(/reason for acknowledging/i),
    'raised with the provider',
  )
  await userEvent.click(
    screen.getAllByRole('button', { name: /acknowledge/i })[0],
  )

  await waitFor(() =>
    expect(callsTo('/admin/store/alerts/12/ack', 'POST')).toHaveLength(1),
  )
  expect(sentBody(callsTo('/admin/store/alerts/12/ack', 'POST')[0])).toMatchObject({
    reason: 'raised with the provider',
  })
})

it('syncs a single product without a confirmation', async () => {
  renderOps()
  await openEngineTab()

  await userEvent.type(
    screen.getByLabelText(/reason for this catalogue change/i),
    'price moved on the provider',
  )
  await userEvent.click(
    screen.getAllByRole('button', { name: /^sync this product$/i })[0],
  )

  await waitFor(() => expect(callsTo('/admin/store/sync', 'POST')).toHaveLength(1))
  expect(sentBody(callsTo('/admin/store/sync', 'POST')[0])).toMatchObject({
    keyword: 'swiggy',
    reason: 'price moved on the provider',
  })
})

it('asks for confirmation before a full sync and says it takes minutes', async () => {
  renderOps()
  await openEngineTab()

  await userEvent.type(
    screen.getByLabelText(/reason for this catalogue change/i),
    'weekly refresh',
  )
  await userEvent.click(screen.getByRole('button', { name: /sync every product/i }))

  // Nothing has been asked of the engine yet — a full sync drives Chromium
  // across the whole catalogue, so the admin is told the cost first.
  expect(callsTo('/admin/store/sync', 'POST')).toHaveLength(0)
  expect(screen.getByText(/minutes/i)).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: /confirm full sync/i }))
  await waitFor(() => expect(callsTo('/admin/store/sync', 'POST')).toHaveLength(1))
  // No keyword is the whole catalogue.
  expect(sentBody(callsTo('/admin/store/sync', 'POST')[0])).toEqual({
    reason: 'weekly refresh',
  })
})

it('reads sync progress from the health tile, not from the sync response', async () => {
  // The sync response's own counters are a report of a run that has already
  // finished by the time it arrives. Freshness is the health tile's answer.
  renderOps({
    healthSequence: [
      health({ last_sync_at: '2026-12-13T06:30:00.000Z' }),
      health({ last_sync_at: '2026-12-13T09:45:00.000Z' }),
    ],
    syncAnswer: {
      ok: true,
      status: 'SUCCESS',
      products_total: 9,
      products_synced: 9,
      products_failed: 0,
    },
  })
  await openEngineTab()

  await userEvent.type(
    screen.getByLabelText(/reason for this catalogue change/i),
    'weekly refresh',
  )
  await userEvent.click(screen.getByRole('button', { name: /sync every product/i }))
  await userEvent.click(screen.getByRole('button', { name: /confirm full sync/i }))

  // The tile moved to the second health read, so the screen re-read health
  // rather than rendering the sync response's figures. Rendered the way the
  // tile renders it, so the assertion does not depend on the runner's zone.
  const expected = new Date('2026-12-13T09:45:00.000Z').toLocaleString('en-IN')
  await waitFor(() =>
    expect(screen.getByText(/Last synced/)).toHaveTextContent(expected),
  )
  expect(callsTo('/admin/store/engine/health').length).toBeGreaterThanOrEqual(2)
  expect(screen.queryByText(/9 of 9/)).not.toBeInTheDocument()
})

it('sets a global margin and a per-product override', async () => {
  renderOps()
  await openEngineTab()

  await waitFor(() =>
    expect(screen.getByLabelText(/global margin/i)).toHaveValue(2.5),
  )
  await userEvent.type(
    screen.getByLabelText(/reason for this margin change/i),
    'provider discount changed',
  )

  await userEvent.clear(screen.getByLabelText(/global margin/i))
  await userEvent.type(screen.getByLabelText(/global margin/i), '3.5')
  await userEvent.click(screen.getByRole('button', { name: /save global margin/i }))

  await waitFor(() => expect(callsTo('/admin/store/margin', 'POST')).toHaveLength(1))
  // No keyword: the global margin.
  expect(sentBody(callsTo('/admin/store/margin', 'POST')[0])).toEqual({
    marginPercent: 3.5,
    reason: 'provider discount changed',
  })

  // The per-product override is the control the engine has that our settings
  // table does not (round `rooter-selfhost-r1`, Q2).
  await userEvent.type(screen.getByLabelText(/override for swiggy/i), '1.25')
  await userEvent.click(
    screen.getByRole('button', { name: /save swiggy override/i }),
  )

  await waitFor(() => expect(callsTo('/admin/store/margin', 'POST')).toHaveLength(2))
  expect(sentBody(callsTo('/admin/store/margin', 'POST')[1])).toEqual({
    marginPercent: 1.25,
    productKeyword: 'swiggy',
    reason: 'provider discount changed',
  })
})

it('refuses a margin outside 0 to 50', async () => {
  renderOps()
  await openEngineTab()

  await waitFor(() =>
    expect(screen.getByLabelText(/global margin/i)).toHaveValue(2.5),
  )
  await userEvent.type(
    screen.getByLabelText(/reason for this margin change/i),
    'fat finger',
  )
  await userEvent.clear(screen.getByLabelText(/global margin/i))
  await userEvent.type(screen.getByLabelText(/global margin/i), '60')
  await userEvent.click(screen.getByRole('button', { name: /save global margin/i }))

  // Refused here, before the round trip: the engine's own bound is 0 to 50.
  expect(callsTo('/admin/store/margin', 'POST')).toHaveLength(0)
  expect(screen.getByText(/between 0 and 50/i)).toBeInTheDocument()
})

it('enables a product and says that this clears an auto-pause', async () => {
  renderOps({
    stock: stockReport({
      in_stock: [],
      out_of_stock: [],
      paused_products: [
        stockEntry({
          name: 'Zomato Gold',
          keyword: 'zomato',
          is_active: false,
          ui_drift_count: 3,
          auto_paused_reason: 'UI drift suspected 3 times',
          stock_status: 'OUT_OF_STOCK',
        }),
      ],
      status_by_keyword: { zomato: 'OUT_OF_STOCK' },
    }),
  })
  await openEngineTab()

  await waitFor(() =>
    expect(screen.getByText('UI drift suspected 3 times')).toBeInTheDocument(),
  )
  // Re-enabling is also what clears the engine's auto-pause, and an admin who
  // did not know that would wait for a separate control that does not exist.
  expect(screen.getByText(/clears .*auto-pause/i)).toBeInTheDocument()

  await userEvent.type(
    screen.getByLabelText(/reason for this catalogue change/i),
    'drift was a banner, not a layout change',
  )
  await userEvent.click(screen.getByRole('button', { name: /enable zomato/i }))

  await waitFor(() =>
    expect(callsTo('/admin/store/products/zomato', 'PATCH')).toHaveLength(1),
  )
  expect(
    sentBody(callsTo('/admin/store/products/zomato', 'PATCH')[0]),
  ).toMatchObject({
    isActive: true,
    reason: 'drift was a banner, not a layout change',
  })
})

it('groups the stock report into in-stock and out-of-stock', async () => {
  renderOps()
  await openEngineTab()

  await waitFor(() => expect(screen.getByText('Swiggy Money')).toBeInTheDocument())

  const inStock = screen.getByRole('heading', { name: /in stock/i })
  const outOfStock = screen.getByRole('heading', { name: /out of stock/i })
  expect(inStock).toBeInTheDocument()
  expect(outOfStock).toBeInTheDocument()

  // Grouped, not one flat list: the two groups carry their own counts and a
  // product appears under exactly one of them.
  expect(inStock.parentElement).toHaveTextContent('Swiggy Money')
  expect(inStock.parentElement).not.toHaveTextContent('Zomato Gold')
  expect(outOfStock.parentElement).toHaveTextContent('Zomato Gold')
  expect(outOfStock.parentElement).not.toHaveTextContent('Swiggy Money')

  // The packs that are gone are named, because "out of stock" on a product
  // with four packs and one missing would be wrong.
  expect(screen.getByText(/Rs\. 500/)).toBeInTheDocument()
})

it('shows a paused product once, though the engine reports it in two groups', async () => {
  // `get_stock_report` appends an inactive product to `paused_products` AND
  // to its status group — the second check is a plain `if`, not an `elif`
  // (`catalog_sync.py:634`). Rendering both groups naively gives the product
  // two rows, two identical enable buttons, and two margin inputs sharing one
  // DOM id.
  const paused = stockEntry({
    name: 'Zomato Gold',
    keyword: 'zomato',
    is_active: false,
    ui_drift_count: 3,
    auto_paused_reason: 'UI drift suspected 3 times',
    in_stock_count: 0,
    oos_count: 3,
    oos_packs: ['Rs. 500'],
    stock_status: 'OUT_OF_STOCK',
  })
  renderOps({
    stock: stockReport({
      in_stock: [stockEntry()],
      partial: [],
      out_of_stock: [paused],
      paused_products: [paused],
      status_by_keyword: { swiggy: 'IN_STOCK', zomato: 'OUT_OF_STOCK' },
    }),
  })
  await openEngineTab()

  await waitFor(() => expect(screen.getByText('Swiggy Money')).toBeInTheDocument())

  // One row, one action, one override field — not two of each.
  expect(screen.getAllByText('Zomato Gold')).toHaveLength(1)
  expect(screen.getAllByRole('button', { name: /enable zomato/i })).toHaveLength(1)
  expect(screen.getAllByLabelText(/override for zomato/i)).toHaveLength(1)

  // And it is reported as paused, not as merely out of stock: a product the
  // engine has switched off cannot be sold even if a pack comes back.
  const pausedGroup = screen.getByRole('heading', { name: /paused by the engine/i })
  expect(pausedGroup.parentElement).toHaveTextContent('Zomato Gold')
  const outGroup = screen.getByRole('heading', { name: /out of stock/i })
  expect(outGroup.parentElement).not.toHaveTextContent('Zomato Gold')
})
