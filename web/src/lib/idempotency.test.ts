import { expect, it, vi, afterEach } from 'vitest'
import { newIdempotencyKey } from './idempotency'

afterEach(() => vi.unstubAllGlobals())

it('returns a v4-shaped uuid from crypto.randomUUID when present', () => {
  vi.stubGlobal('crypto', { randomUUID: () => '11111111-1111-4111-8111-111111111111' })
  expect(newIdempotencyKey()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

it('falls back to getRandomValues when randomUUID is absent (insecure context)', () => {
  const fill = (a: Uint8Array) => { for (let i = 0; i < a.length; i++) a[i] = i }
  vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => (fill(a), a) })
  expect(newIdempotencyKey()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

it('returns a different key on each call', () => {
  expect(newIdempotencyKey()).not.toEqual(newIdempotencyKey())
})
