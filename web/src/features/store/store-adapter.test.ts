import { beforeEach, expect, it, vi } from 'vitest'
import { buyGiftCard, PriceChangedError } from './store-adapter'

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

it('sends the Idempotency-Key the caller owns, never one of its own', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { id: 'ord-1' } }),
  })
  vi.stubGlobal('fetch', fetchMock)

  await buyGiftCard(
    { optionId: 'google-play:500.00', shownPriceInr: '495.00', shownUsdt: '5.103092783505154639' },
    'key-held-by-the-screen',
  )

  const headers = new Headers(fetchMock.mock.calls[0][1].headers)
  expect(headers.get('Idempotency-Key')).toBe('key-held-by-the-screen')
})

it('sends back the exact rupee price and USDT figures the screen showed, untouched', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { id: 'ord-1' } }),
  })
  vi.stubGlobal('fetch', fetchMock)

  await buyGiftCard(
    { optionId: 'google-play:500.00', shownPriceInr: '495.00', shownUsdt: '5.103092783505154639' },
    'k1',
  )

  const body = JSON.parse(String(fetchMock.mock.calls[0][1].body))
  expect(body).toEqual({
    optionId: 'google-play:500.00',
    shownPriceInr: '495.00',
    shownUsdt: '5.103092783505154639',
  })
})

it('surfaces a moved price as a catchable PriceChangedError carrying the new figures', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false,
    status: 409,
    json: async () => ({
      statusCode: 409,
      error: 'Conflict',
      code: 'PRICE_CHANGED',
      message:
        'The price changed while you were looking at it: this card is now ₹523.00, not ₹495.00. Nothing has been charged.',
      priceInr: '523.00',
    }),
  })
  vi.stubGlobal('fetch', fetchMock)

  expect.assertions(3)
  try {
    await buyGiftCard(
      { optionId: 'google-play:500.00', shownPriceInr: '495.00', shownUsdt: '5.103092783505154639' },
      'k1',
    )
  } catch (err) {
    expect(err).toBeInstanceOf(PriceChangedError)
    expect((err as PriceChangedError).newPriceInr).toBe('523.00')
    expect((err as PriceChangedError).newUsdt).toBeNull()
  }
})
