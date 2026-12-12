import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('../../store/store-adapter', () => {
  class PriceChangedError extends Error {
    name = 'PriceChangedError'
    newPriceInr: string | null
    newUsdt: string | null
    constructor(message: string, figures: { newPriceInr: string | null; newUsdt: string | null }) {
      super(message)
      this.newPriceInr = figures.newPriceInr
      this.newUsdt = figures.newUsdt
    }
  }
  return {
    fetchCatalogue: vi.fn(),
    buyGiftCard: vi.fn(),
    fetchMyVouchers: vi.fn(),
    revealVoucher: vi.fn(),
    PriceChangedError,
  }
})

import { GiftCardsModal } from './GiftCardsModal'
import {
  fetchCatalogue,
  buyGiftCard,
  fetchMyVouchers,
  revealVoucher,
  PriceChangedError,
} from '../../store/store-adapter'

const mockFetchCatalogue = vi.mocked(fetchCatalogue)
const mockBuyGiftCard = vi.mocked(buyGiftCard)
const mockFetchMyVouchers = vi.mocked(fetchMyVouchers)
const mockRevealVoucher = vi.mocked(revealVoucher)

const FLIPKART_PACK_IN_STOCK = {
  packId: 101,
  label: 'Five Hundred',
  faceValueInr: '500.00',
  priceInr: '495.00',
  inStock: true,
  usdtAmount: '5.500000000000000000',
}
const FLIPKART_PACK_OUT_OF_STOCK = {
  packId: 102,
  label: 'Thousand',
  faceValueInr: '1000.00',
  priceInr: '990.00',
  inStock: false,
  usdtAmount: '11.000000000000000000',
}

function catalogue(overrides: Partial<Awaited<ReturnType<typeof fetchCatalogue>>> = {}) {
  return {
    reachability: 'OK' as const,
    isStale: false,
    products: [
      {
        productId: 1,
        keyword: 'flipkart',
        name: 'Flipkart',
        category: 'Shopping',
        requiresUid: false,
        uidLabel: null,
        packs: [FLIPKART_PACK_IN_STOCK, FLIPKART_PACK_OUT_OF_STOCK],
      },
      {
        productId: 2,
        keyword: 'jio-hotstar',
        name: 'JioHotstar',
        category: 'Entertainment',
        requiresUid: false,
        uidLabel: null,
        packs: [
          {
            packId: 201,
            label: '12 Months',
            faceValueInr: '899.00',
            priceInr: '858.06',
            inStock: true,
            usdtAmount: '9.533999999999999999',
          },
        ],
      },
    ],
    ...overrides,
  }
}

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <GiftCardsModal isOpen onClose={() => {}} />
    </QueryClientProvider>,
  )
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ord-1',
    source: 'PROVIDER',
    productId: 1,
    productName: 'Flipkart',
    packId: 101,
    packLabel: 'Five Hundred',
    faceValueInr: '500.00',
    priceInr: '495.00',
    rateInr: '90.00',
    usdtAmount: '5.500000000000000000',
    status: 'COMPLETED' as const,
    errorCode: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  }
}

beforeEach(() => {
  mockFetchCatalogue.mockReset()
  mockBuyGiftCard.mockReset()
  mockFetchMyVouchers.mockReset()
  mockRevealVoucher.mockReset()
  mockFetchMyVouchers.mockResolvedValue([])
})
afterEach(cleanup)

it('groups brands by the category the catalogue returned', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount()

  await screen.findByText('Flipkart')
  expect(screen.getByText('Shopping')).toBeInTheDocument()
  expect(screen.getByText('Entertainment')).toBeInTheDocument()
  expect(screen.getByText('JioHotstar')).toBeInTheDocument()
})

it('shows no cashback badge anywhere', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount()

  await screen.findByText('Flipkart')
  expect(screen.queryByText(/cashback/i)).toBeNull()
})

it('offers only packs that are in stock', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount()

  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  expect(screen.queryByText(FLIPKART_PACK_OUT_OF_STOCK.label)).toBeNull()
})

it('disables buying and shows one line when the provider is in GRACE', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue({ reachability: 'GRACE' }))
  mount()

  await screen.findByText('Flipkart')
  expect(screen.getByText(/paused while we reconnect/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /buy/i })).toBeDisabled()
})

it('shows nothing to buy when the provider is UNREACHABLE', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue({ reachability: 'UNREACHABLE', products: [] }))
  mount()

  await screen.findByText(/aren't available to buy right now/i)
  expect(screen.queryByText('Flipkart')).toBeNull()
  expect(screen.queryByRole('button', { name: /buy/i })).toBeNull()
})

it('shows the real USDT figure the catalogue priced, with no arithmetic needed to get it', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount()

  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  expect(screen.getByText(`${FLIPKART_PACK_IN_STOCK.usdtAmount} USDT`)).toBeInTheDocument()
})

it('disables buying with one line when the catalogue priced no USDT figure (rate feed down)', async () => {
  mockFetchCatalogue.mockResolvedValue(
    catalogue({
      products: [
        {
          productId: 1,
          keyword: 'flipkart',
          name: 'Flipkart',
          category: 'Shopping',
          requiresUid: false,
          uidLabel: null,
          packs: [{ ...FLIPKART_PACK_IN_STOCK, usdtAmount: null }],
        },
      ],
    }),
  )
  mount()

  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  expect(screen.getByText(/live pricing is temporarily unavailable/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /buy/i })).toBeDisabled()
})

it('submits the exact price and USDT figures the catalogue showed on the first tap', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mockBuyGiftCard.mockResolvedValue(order())
  mockRevealVoucher.mockResolvedValue({ code: 'FLPKRT-0000', pin: '' })

  mount()

  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  await user.click(screen.getByRole('button', { name: /buy flipkart/i }))

  await screen.findByText('FLPKRT-0000')
  expect(mockBuyGiftCard).toHaveBeenCalledTimes(1)
  expect(mockBuyGiftCard).toHaveBeenCalledWith({
    packId: FLIPKART_PACK_IN_STOCK.packId,
    shownPriceInr: FLIPKART_PACK_IN_STOCK.priceInr,
    shownUsdt: FLIPKART_PACK_IN_STOCK.usdtAmount,
  })
})

it('shows the price-changed screen and buys at the new price on the second tap', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mockBuyGiftCard
    .mockRejectedValueOnce(
      new PriceChangedError(
        'The price changed while you were looking at it: this card is now ₹498.00, not ₹495.00. Nothing has been charged.',
        { newPriceInr: '498.00', newUsdt: '5.53' },
      ),
    )
    .mockResolvedValueOnce(order({ priceInr: '498.00', usdtAmount: '5.53' }))
  mockRevealVoucher.mockResolvedValue({ code: 'FLPKRT-1234', pin: '' })

  mount()

  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  await user.click(screen.getByRole('button', { name: /buy flipkart/i }))

  await screen.findByText(/price changed/i)
  expect(screen.getByText('5.53 USDT')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: /confirm & pay/i }))

  await screen.findByText('FLPKRT-1234')
  expect(mockBuyGiftCard).toHaveBeenCalledTimes(2)
  expect(mockBuyGiftCard).toHaveBeenNthCalledWith(1, {
    packId: FLIPKART_PACK_IN_STOCK.packId,
    shownPriceInr: FLIPKART_PACK_IN_STOCK.priceInr,
    shownUsdt: FLIPKART_PACK_IN_STOCK.usdtAmount,
  })
  expect(mockBuyGiftCard).toHaveBeenNthCalledWith(2, {
    packId: FLIPKART_PACK_IN_STOCK.packId,
    shownPriceInr: '498.00',
    shownUsdt: '5.53',
  })
})

it('shows the code once on success, with a copy button', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mockBuyGiftCard.mockResolvedValue(order())
  mockRevealVoucher.mockResolvedValue({ code: 'FLPKRT-9999', pin: '4321' })

  mount()

  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  await user.click(screen.getByRole('button', { name: /buy flipkart/i }))

  const code = await screen.findByText(/FLPKRT-9999/)
  expect(code).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /copy/i })).toBeInTheDocument()

  // Shown exactly once.
  expect(screen.getAllByText(/FLPKRT-9999/)).toHaveLength(1)
})

it('warns that a revealed code cannot be returned, before the pay button', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount()

  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  expect(screen.getByText(/cannot be (returned|refunded)/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /buy flipkart/i })).toBeInTheDocument()
})
