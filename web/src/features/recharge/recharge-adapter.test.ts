import { beforeEach, expect, it, vi } from 'vitest'
import {
  buyRecharge,
  fetchOperators,
  fetchQuote,
  fetchMyRecharges,
  fetchRecharge,
  TERMINAL_STATUSES,
} from './recharge-adapter'

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

function stubFetch(data: unknown) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data }),
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const url = (fetchMock: ReturnType<typeof stubFetch>) =>
  String(fetchMock.mock.calls[0][0])

it('reads the operator and circle tables from the server', async () => {
  const fetchMock = stubFetch({
    operators: [{ code: 'RC', name: 'Jio', service: 'MOBILE', numberLabel: 'Mobile number' }],
    circles: [{ code: '0', name: 'Unknown' }],
    minAmountInr: '10',
  })

  const tables = await fetchOperators()

  expect(url(fetchMock)).toContain('/recharge/operators')
  expect(tables.operators[0].code).toBe('RC')
  expect(tables.minAmountInr).toBe('10')
})

it('asks the server what an amount costs, rather than dividing', async () => {
  const fetchMock = stubFetch({
    amountInr: '299.00',
    rateInr: '91.50',
    usdtAmount: '3.267759562841530054',
    minAmountInr: '10',
  })

  const quote = await fetchQuote('299')

  expect(url(fetchMock)).toContain('/recharge/quote?amountInr=299')
  // Printed as the server sent it. PRD §5.1: a JavaScript number never holds
  // money, so nothing here parses or recomputes either figure.
  expect(quote.usdtAmount).toBe('3.267759562841530054')
  expect(quote.rateInr).toBe('91.50')
})

it('encodes an amount into the query string rather than concatenating it raw', async () => {
  const fetchMock = stubFetch({
    amountInr: '0.00',
    rateInr: '91.50',
    usdtAmount: '0',
    minAmountInr: '10',
  })

  await fetchQuote('1 000')

  expect(url(fetchMock)).toContain('amountInr=1+000')
})

it('sends the Idempotency-Key the caller owns, never one of its own', async () => {
  const fetchMock = stubFetch({ id: 'rch-1' })

  await buyRecharge(
    {
      operatorCode: 'RC',
      number: '9876543210',
      amountInr: '299',
      shownUsdt: '3.267759562841530054',
    },
    'key-held-by-the-screen',
  )

  const headers = new Headers(fetchMock.mock.calls[0][1].headers)
  expect(headers.get('Idempotency-Key')).toBe('key-held-by-the-screen')
})

it('sends the operator, number and both figures the screen showed, untouched', async () => {
  const fetchMock = stubFetch({ id: 'rch-1' })

  await buyRecharge(
    {
      operatorCode: 'RC',
      number: '9876543210',
      amountInr: '299',
      shownUsdt: '3.267759562841530054',
    },
    'k1',
  )

  const body = JSON.parse(String(fetchMock.mock.calls[0][1].body))
  expect(body).toEqual({
    operatorCode: 'RC',
    number: '9876543210',
    amountInr: '299',
    shownUsdt: '3.267759562841530054',
  })
})

it('never sends a circle code', async () => {
  // The server defaults it to `0`, which the vendor resolves itself, and
  // refuses a real one against a DTH operator rather than dropping it. There
  // is nothing here for a screen to choose, and number portability broke
  // prefix-to-circle mapping years ago, so a guess would be wrong in the
  // direction of a mis-delivered recharge.
  const fetchMock = stubFetch({ id: 'rch-1' })

  await buyRecharge(
    { operatorCode: 'RC', number: '9876543210', amountInr: '299', shownUsdt: '3.2677' },
    'k1',
  )

  const body = JSON.parse(String(fetchMock.mock.calls[0][1].body))
  expect(body).not.toHaveProperty('circleCode')
})

it('reads the caller\'s own recharges', async () => {
  const fetchMock = stubFetch([{ id: 'rch-1' }])

  await fetchMyRecharges()

  expect(url(fetchMock)).toContain('/recharge/orders')
  expect(fetchMock.mock.calls[0][1]?.method ?? 'GET').toBe('GET')
})

it('reads one recharge back by id', async () => {
  const fetchMock = stubFetch({ id: 'rch-1' })

  await fetchRecharge('rch-1')

  expect(url(fetchMock)).toContain('/recharge/orders/rch-1')
})

it('treats exactly the three settled statuses as terminal', async () => {
  // What stops the receipt polling. MANUAL_REVIEW belongs here: the funds are
  // held pending a human, and no amount of further polling will move it.
  expect([...TERMINAL_STATUSES].sort()).toEqual([
    'COMPLETED',
    'FAILED',
    'MANUAL_REVIEW',
  ])
})
