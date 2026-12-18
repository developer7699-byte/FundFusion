import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Outlet } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

/**
 * `/customer/gift-cards` is the URL every gift link in the app navigates to
 * and the one the landing page deep-links. It served a client-side mock while
 * the live catalogue sat behind a modal nothing ever opened, and every test
 * of that modal passed throughout — because they all mounted the component
 * directly. This one goes through the router instead, so the route itself is
 * what is under test.
 */

// Spread the real module and stub only what talks to the network; see the
// note in gift-history.test.tsx.
vi.mock('@/features/store/store-adapter', async () => {
  const actual =
    await vi.importActual<typeof import('@/features/store/store-adapter')>(
      '@/features/store/store-adapter',
    )
  return {
    ...actual,
    fetchCatalogue: vi.fn(),
    buyGiftCard: vi.fn(),
    fetchMyVouchers: vi.fn(),
    revealVoucher: vi.fn(),
    PriceChangedError: class extends Error {},
  }
})

// The layout is a whole mobile shell with its own contexts and is not what
// this test is about; the route table under it is.
vi.mock('@/layouts/CustomerLayout', () => ({
  CustomerLayout: () => <Outlet />,
}))

vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth')>('@/lib/auth')
  return {
    ...actual,
    useAuth: () => ({
      user: {
        id: 'u-1',
        email: 'shopper@example.test',
        displayName: 'Shopper',
        roles: ['CUSTOMER'],
        mfaEnrolledAt: '2026-01-01T00:00:00.000Z',
      },
      loading: false,
    }),
  }
})

import { AppRoutes } from '@/App'
import { fetchCatalogue } from '@/features/store/store-adapter'

const mockFetchCatalogue = vi.mocked(fetchCatalogue)

beforeEach(() => {
  mockFetchCatalogue.mockReset()
  mockFetchCatalogue.mockResolvedValue({
    reachability: 'OK',
    isStale: false,
    products: [
      {
        productId: 1,
        keyword: 'flipkart',
        name: 'Flipkart',
        category: 'Shopping',
        requiresUid: false,
        uidLabel: null,
        packs: [
          {
            packId: 101,
            optionId: 'flipkart:500.00',
            label: 'Five Hundred',
            faceValueInr: '500.00',
            priceInr: '495.00',
            inStock: true,
            usdtAmount: '5.500000000000000000',
          },
        ],
      },
    ],
  })
})
afterEach(cleanup)

it('serves the live catalogue at /customer/gift-cards', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/customer/gift-cards']}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  )

  // A pack the engine priced, not a hardcoded brand: this is the live screen.
  // Denominations live behind the brand now — the grid lists brands and a
  // tap opens the amounts — so the route is proved live by the brand being
  // there and its packs appearing when it is opened.
  expect(await screen.findByText('Flipkart')).toBeInTheDocument()
  await userEvent.click(screen.getByText('Flipkart'))
  expect(await screen.findByText('Five Hundred')).toBeInTheDocument()
  expect(mockFetchCatalogue).toHaveBeenCalled()
})
