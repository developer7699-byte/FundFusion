import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/features/recharge/recharge-adapter', async () => {
  const actual = await vi.importActual<
    typeof import('@/features/recharge/recharge-adapter')
  >('@/features/recharge/recharge-adapter')
  return {
    ...actual,
    fetchOperators: vi.fn(),
    fetchQuote: vi.fn(),
    buyRecharge: vi.fn(),
    fetchRecharge: vi.fn(),
  }
})

import { RechargePage } from './RechargePage'
import {
  fetchOperators,
  fetchQuote,
  buyRecharge,
  fetchRecharge,
  type ServiceType,
} from '@/features/recharge/recharge-adapter'

const mockFetchOperators = vi.mocked(fetchOperators)
const mockFetchQuote = vi.mocked(fetchQuote)
const mockBuyRecharge = vi.mocked(buyRecharge)
const mockFetchRecharge = vi.mocked(fetchRecharge)

/**
 * The real table from `api/src/recharge/operators.ts`, re-verified
 * byte-for-byte against the vendor's published codes on 2026-12-17.
 *
 * Six mobile codes, not four: BSNL sells two different products and Vi is
 * still two separate networks. The four hardcoded buttons this screen
 * replaces could express neither, and the failure was silent — a recharge
 * delivered to the wrong product with no error anyone sees.
 */
const MOBILE_OPERATORS = [
  { code: 'RC', name: 'Jio', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'A', name: 'Airtel', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'V', name: 'Vi (Vodafone)', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'I', name: 'Vi (Idea)', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'BT', name: 'BSNL Top-up', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'BR', name: 'BSNL Special Tariff', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
]

const DTH_OPERATORS = [
  { code: 'ATV', name: 'Airtel Digital TV', service: 'DTH' as const, numberLabel: 'Viewing card number' },
  { code: 'STV', name: 'Sun Direct', service: 'DTH' as const, numberLabel: 'Smart card number' },
  { code: 'TTV', name: 'Tata Play', service: 'DTH' as const, numberLabel: 'Subscriber ID' },
  { code: 'VTV', name: 'Videocon d2h', service: 'DTH' as const, numberLabel: 'Customer ID' },
  { code: 'DTV', name: 'Dish TV', service: 'DTH' as const, numberLabel: 'Viewing card number' },
]

const QUOTE_299 = {
  amountInr: '299.00',
  rateInr: '91.50',
  usdtAmount: '3.267759562841530054',
  minAmountInr: '10',
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rch-1',
    serviceType: 'MOBILE' as const,
    operatorCode: 'RC',
    operatorName: 'Jio',
    circleCode: '0',
    number: '9876543210',
    amountInr: '299.00',
    rateInr: '91.50',
    usdtAmount: '3.267759562841530054',
    status: 'PENDING' as const,
    operatorRef: null,
    errorCode: null,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  }
}

beforeEach(() => {
  mockFetchOperators.mockResolvedValue({
    operators: [...MOBILE_OPERATORS, ...DTH_OPERATORS],
    circles: [{ code: '0', name: 'Unknown' }],
    minAmountInr: '10',
  })
  mockFetchQuote.mockResolvedValue(QUOTE_299)
  mockBuyRecharge.mockResolvedValue(order())
  mockFetchRecharge.mockResolvedValue(order())
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function mount(service: ServiceType = 'MOBILE') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <RechargePage service={service} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Fill in a valid recharge and submit it. */
async function payFor(number: string, amount = '299') {
  const user = userEvent.setup()
  await screen.findByRole('button', { name: /Jio/ })
  await user.click(screen.getByRole('button', { name: /^Jio$/ }))
  await user.clear(screen.getByLabelText(/Mobile number/i))
  await user.type(screen.getByLabelText(/Mobile number/i), number)
  await user.clear(screen.getByLabelText(/Amount/i))
  await user.type(screen.getByLabelText(/Amount/i), amount)
  await waitFor(() => expect(mockFetchQuote).toHaveBeenCalled())
  await user.click(await screen.findByRole('button', { name: /Pay/i }))
}

it('builds the operator picker from the server, not a hardcoded list', async () => {
  mount('MOBILE')

  // All six mobile codes, including the two pairs a four-button picker cannot
  // express.
  expect(await screen.findByRole('button', { name: /^Jio$/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^Airtel$/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Vi \(Vodafone\)/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Vi \(Idea\)/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /BSNL Top-up/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /BSNL Special Tariff/ })).toBeInTheDocument()
})

it('shows only DTH operators on the DTH route', async () => {
  mount('DTH')

  expect(await screen.findByRole('button', { name: /Tata Play/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Dish TV/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Jio$/ })).not.toBeInTheDocument()
})

it('labels the number field from the selected operator, never a word of its own', async () => {
  // Every DTH brand names its identifier differently. "DTH number" is wrong
  // for all five.
  const user = userEvent.setup()
  mount('DTH')

  await user.click(await screen.findByRole('button', { name: /Tata Play/ }))
  expect(screen.getByLabelText(/Subscriber ID/i)).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: /Sun Direct/ }))
  expect(screen.getByLabelText(/Smart card number/i)).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: /Videocon d2h/ }))
  expect(screen.getByLabelText(/Customer ID/i)).toBeInTheDocument()
})

it('prints the USDT figure the server computed, without recomputing it', async () => {
  const user = userEvent.setup()
  mount('MOBILE')

  await screen.findByRole('button', { name: /^Jio$/ })
  await user.clear(screen.getByLabelText(/Amount/i))
  await user.type(screen.getByLabelText(/Amount/i), '299')

  // The amount is debounced before it is quoted; wait on the call rather
  // than on a clock.
  await waitFor(() => expect(mockFetchQuote).toHaveBeenCalledWith('299'))

  // 3.26, not 3.27: `dp2` truncates the server's 18-dp string by slicing
  // characters off it, which is the only way to shorten a money string
  // without parsing it into a number. Rounding would mean arithmetic, and
  // every other screen in this app truncates the same way.
  expect(await screen.findByText(/3\.26/)).toBeInTheDocument()
  expect(screen.getByText(/91\.50/)).toBeInTheDocument()
})

it('asks the server for the quote rather than dividing the amount itself', async () => {
  const user = userEvent.setup()
  mount('MOBILE')

  await screen.findByRole('button', { name: /^Jio$/ })
  await user.clear(screen.getByLabelText(/Amount/i))
  await user.type(screen.getByLabelText(/Amount/i), '299')

  await waitFor(() => expect(mockFetchQuote).toHaveBeenCalledWith('299'))
})

it('disables pay and says why when pricing is unavailable', async () => {
  const user = userEvent.setup()
  mockFetchQuote.mockRejectedValue(new Error('Pricing is unavailable'))
  mount('MOBILE')

  await screen.findByRole('button', { name: /^Jio$/ })
  await user.clear(screen.getByLabelText(/Mobile number/i))
  await user.type(screen.getByLabelText(/Mobile number/i), '9876543210')
  await user.clear(screen.getByLabelText(/Amount/i))
  await user.type(screen.getByLabelText(/Amount/i), '299')

  await waitFor(() => expect(mockFetchQuote).toHaveBeenCalledWith('299'))

  await waitFor(() =>
    expect(screen.getByRole('button', { name: /Pay/i })).toBeDisabled(),
  )
  expect(await screen.findByText(/pricing is unavailable/i)).toBeInTheDocument()
})

it('refuses an amount below the vendor floor before anything is sent', async () => {
  const user = userEvent.setup()
  mount('MOBILE')

  await screen.findByRole('button', { name: /^Jio$/ })
  await user.clear(screen.getByLabelText(/Mobile number/i))
  await user.type(screen.getByLabelText(/Mobile number/i), '9876543210')
  await user.clear(screen.getByLabelText(/Amount/i))
  await user.type(screen.getByLabelText(/Amount/i), '5')

  expect(screen.getByRole('button', { name: /Pay/i })).toBeDisabled()
  expect(mockBuyRecharge).not.toHaveBeenCalled()
})

it('refuses a mobile number that is not ten digits', async () => {
  const user = userEvent.setup()
  mount('MOBILE')

  await screen.findByRole('button', { name: /^Jio$/ })
  await user.clear(screen.getByLabelText(/Mobile number/i))
  await user.type(screen.getByLabelText(/Mobile number/i), '98765')
  await user.clear(screen.getByLabelText(/Amount/i))
  await user.type(screen.getByLabelText(/Amount/i), '299')

  expect(screen.getByRole('button', { name: /Pay/i })).toBeDisabled()
})

it('accepts a DTH identifier the brand issues in its own length', async () => {
  // Loose on purpose: the five brands issue different lengths and the brand
  // is the authority, not us.
  const user = userEvent.setup()
  mount('DTH')

  await user.click(await screen.findByRole('button', { name: /Tata Play/ }))
  await user.clear(screen.getByLabelText(/Subscriber ID/i))
  await user.type(screen.getByLabelText(/Subscriber ID/i), '30001234')
  await user.clear(screen.getByLabelText(/Amount/i))
  await user.type(screen.getByLabelText(/Amount/i), '299')

  await waitFor(() =>
    expect(screen.getByRole('button', { name: /Pay/i })).toBeEnabled(),
  )
})

it('sends the server figure back untouched, and no circle code', async () => {
  mount('MOBILE')
  await payFor('9876543210')

  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalled())
  const [input] = mockBuyRecharge.mock.calls[0]
  expect(input.shownUsdt).toBe(QUOTE_299.usdtAmount)
  expect(input.operatorCode).toBe('RC')
  expect(input).not.toHaveProperty('circleCode')
})

it('rotates the idempotency key when the number is corrected', async () => {
  // The one that matters. A customer who mistypes a number, pays, then
  // corrects it must not replay the first intent — that would debit again for
  // a recharge sent to the wrong phone.
  const user = userEvent.setup()
  mount('MOBILE')

  await payFor('9876543210')
  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalledTimes(1))
  const firstKey = mockBuyRecharge.mock.calls[0][1]

  // Back to the form, correct the number, pay again.
  await user.click(await screen.findByRole('button', { name: /another recharge/i }))
  await payFor('9876543299')
  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalledTimes(2))

  expect(mockBuyRecharge.mock.calls[1][1]).not.toBe(firstKey)
})

it('reuses the key when the identical intent is retried after a failure', async () => {
  // The mirror of the above: a POST that timed out in flight may already have
  // locked the customer's USDT, so the retry must carry the same key or it
  // becomes a second recharge.
  const user = userEvent.setup()
  mockBuyRecharge.mockRejectedValueOnce(new Error('network died'))
  mount('MOBILE')

  await payFor('9876543210')
  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalledTimes(1))
  const firstKey = mockBuyRecharge.mock.calls[0][1]

  await user.click(await screen.findByRole('button', { name: /Pay/i }))
  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalledTimes(2))

  expect(mockBuyRecharge.mock.calls[1][1]).toBe(firstKey)
})
