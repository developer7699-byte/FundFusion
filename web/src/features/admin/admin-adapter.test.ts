import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import {
  fetchOverview,
  fetchAdminUsers,
  fetchAdminOrders,
  fetchAdminLedger,
  fetchAdminAudit,
  fetchDisputes,
  fetchDispute,
  fetchSettings,
  resolveDispute,
} from './admin-adapter'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

const mockApi = vi.mocked(api)
const callOf = () => {
  const [path, init] = mockApi.mock.calls[0] as [string, RequestInit | undefined]
  return { path, init }
}

beforeEach(() => {
  mockApi.mockReset()
  mockApi.mockResolvedValue({} as never)
})

it('fetchOverview GETs /admin/overview', async () => {
  await fetchOverview()
  const { path, init } = callOf()
  expect(path).toBe('/admin/overview')
  expect(init?.method ?? 'GET').toBe('GET')
})

it('fetchAdminUsers GETs /admin/users', async () => {
  mockApi.mockResolvedValue([] as never)
  await fetchAdminUsers()
  expect(callOf().path).toBe('/admin/users')
})

it('fetchAdminOrders GETs /admin/orders', async () => {
  mockApi.mockResolvedValue([] as never)
  await fetchAdminOrders()
  expect(callOf().path).toBe('/admin/orders')
})

it('fetchAdminLedger GETs /admin/ledger', async () => {
  mockApi.mockResolvedValue([] as never)
  await fetchAdminLedger()
  expect(callOf().path).toBe('/admin/ledger')
})

it('fetchAdminAudit GETs /admin/audit', async () => {
  mockApi.mockResolvedValue([] as never)
  await fetchAdminAudit()
  expect(callOf().path).toBe('/admin/audit')
})

it('fetchDisputes GETs /admin/disputes', async () => {
  mockApi.mockResolvedValue([] as never)
  await fetchDisputes()
  expect(callOf().path).toBe('/admin/disputes')
})

it('fetchDispute GETs /admin/disputes/:id', async () => {
  await fetchDispute('dsp-1')
  expect(callOf().path).toBe('/admin/disputes/dsp-1')
})

it('fetchSettings GETs /admin/settings', async () => {
  await fetchSettings()
  expect(callOf().path).toBe('/admin/settings')
})

it('resolveDispute POSTs /admin/disputes/:id/resolve with the outcome and reason', async () => {
  await resolveDispute('dsp-1', { outcome: 'RELEASE', reason: 'bank statement checked' }, 'key-1')
  const { path, init } = callOf()
  expect(path).toBe('/admin/disputes/dsp-1/resolve')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(String(init?.body))).toEqual({
    outcome: 'RELEASE',
    reason: 'bank statement checked',
  })
})

it('resolveDispute sends the Idempotency-Key it was given', async () => {
  await resolveDispute('dsp-1', { outcome: 'REFUND', reason: 'no transfer found' }, 'key-2')
  const headers = new Headers(callOf().init?.headers)
  expect(headers.get('Idempotency-Key')).toBe('key-2')
})

it('resolveDispute omits counterpartyAmount unless a split asks for one', async () => {
  await resolveDispute(
    'dsp-1',
    { outcome: 'SPLIT', reason: 'partial delivery', counterpartyAmount: '40' },
    'key-3',
  )
  expect(JSON.parse(String(callOf().init?.body))).toEqual({
    outcome: 'SPLIT',
    reason: 'partial delivery',
    counterpartyAmount: '40',
  })
})
