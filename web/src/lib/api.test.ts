import { beforeEach, expect, it, vi } from 'vitest'
import { api } from './api'

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

it('calls the /api/v1 base and returns the envelope data', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { id: 'u1' } }),
  })
  vi.stubGlobal('fetch', fetchMock)

  const result = await api<{ id: string }>('/auth/me')

  expect(result).toEqual({ id: 'u1' })
  expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/v1\/auth\/me$/)
})

it('sends the bearer token from nx.access when present', async () => {
  localStorage.setItem('nx.access', 'tok123')
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: {} }),
  })
  vi.stubGlobal('fetch', fetchMock)

  await api('/auth/me')

  const headers = new Headers(fetchMock.mock.calls[0][1].headers)
  expect(headers.get('Authorization')).toBe('Bearer tok123')
})

it('refreshes on a 401 against /api/v1/auth/refresh then retries', async () => {
  localStorage.setItem('nx.access', 'old')
  localStorage.setItem('nx.refresh', 'r1')
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ success: false, error: { code: 'TOKEN_INVALID', message: 'x' } }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { accessToken: 'new', refreshToken: 'r2' } }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { ok: 1 } }),
    })
  vi.stubGlobal('fetch', fetchMock)

  const result = await api<{ ok: number }>('/wallet')

  expect(result).toEqual({ ok: 1 })
  expect(localStorage.getItem('nx.access')).toBe('new')
  expect(String(fetchMock.mock.calls[1][0])).toMatch(/\/api\/v1\/auth\/refresh$/)
})

it('surfaces a Nest-style error message, not the generic fallback', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false,
    status: 401,
    json: async () => ({
      message: 'That email and password do not match.',
      error: 'Unauthorized',
      statusCode: 401,
    }),
  })
  vi.stubGlobal('fetch', fetchMock)

  await expect(api('/auth/login', { method: 'POST' })).rejects.toThrow(
    'That email and password do not match.',
  )
})
