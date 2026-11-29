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
