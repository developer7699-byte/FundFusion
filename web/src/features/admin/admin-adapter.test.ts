import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import {
  fetchOverview,
  fetchAdminUsers,
  fetchAdminOrders,
  fetchAdminLedger,
  fetchAdminAudit,
  fetchDisputes,
  resolveDispute,
  fetchVault,
  fetchVaultBrands,
  loadVaultBatch,
  voidVaultCard,
  revealVaultCard,
  setBrandThreshold,
  fetchAdminCustody,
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


/* The vault (store slice 3, Task 12) — docs/API-ADMIN-VAULT.md. */

it('fetchVault GETs /admin/store/vault with no query when nothing is filtered', async () => {
  mockApi.mockResolvedValue({ cards: [], summary: { count: 0, faceValueInr: '0.00' } } as never)
  await fetchVault({})
  expect(callOf().path).toBe('/admin/store/vault')
})

it('fetchVault puts the filter and the page bounds in the query string', async () => {
  mockApi.mockResolvedValue({ cards: [], summary: { count: 0, faceValueInr: '0.00' } } as never)
  await fetchVault({ brandSlug: 'amazon', status: 'VOIDED', q: 'ama', limit: 50, offset: 100 })
  const { path } = callOf()
  expect(path).toBe('/admin/store/vault?brandSlug=amazon&status=VOIDED&q=ama&limit=50&offset=100')
})

it('fetchVaultBrands GETs /admin/store/vault/brands', async () => {
  mockApi.mockResolvedValue([] as never)
  await fetchVaultBrands()
  expect(callOf().path).toBe('/admin/store/vault/brands')
})

it('loadVaultBatch POSTs the batch to /admin/store/vault/batches', async () => {
  await loadVaultBatch({
    brandSlug: 'amazon',
    brandName: 'Amazon Gift Card',
    brandCategory: 'Shopping',
    faceValueInr: '500.00',
    costInr: '450.00',
    codes: 'A-1\nA-2',
  })
  const { path, init } = callOf()
  expect(path).toBe('/admin/store/vault/batches')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(String(init?.body))).toEqual({
    brandSlug: 'amazon',
    brandName: 'Amazon Gift Card',
    brandCategory: 'Shopping',
    faceValueInr: '500.00',
    costInr: '450.00',
    codes: 'A-1\nA-2',
  })
})

// `priceInr` omitted means rule 17's default, and `expiresAt` omitted means a
// card that never expires. Sending either as an empty string instead would be
// a 400 from the API's own validation.
it('loadVaultBatch omits the optional price and expiry rather than sending them blank', async () => {
  await loadVaultBatch({
    brandSlug: 'amazon',
    faceValueInr: '500.00',
    costInr: '450.00',
    codes: 'A-1',
    priceInr: '',
    expiresAt: '',
  })
  expect(JSON.parse(String(callOf().init?.body))).toEqual({
    brandSlug: 'amazon',
    faceValueInr: '500.00',
    costInr: '450.00',
    codes: 'A-1',
  })
})

it('voidVaultCard POSTs the reason to the card\'s void route', async () => {
  await voidVaultCard('card-1', 'distributor double-sold this batch')
  const { path, init } = callOf()
  expect(path).toBe('/admin/store/vault/card-1/void')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(String(init?.body))).toEqual({
    reason: 'distributor double-sold this batch',
  })
})

it('revealVaultCard POSTs the reason to the card\'s reveal route', async () => {
  mockApi.mockResolvedValue({ code: 'AMZN-1111', pin: null } as never)
  const revealed = await revealVaultCard('card-1', 'ticket #4821, verifying the code we sent')
  const { path, init } = callOf()
  expect(path).toBe('/admin/store/vault/card-1/reveal')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(String(init?.body))).toEqual({
    reason: 'ticket #4821, verifying the code we sent',
  })
  expect(revealed.code).toBe('AMZN-1111')
})

it('setBrandThreshold PATCHes the brand with the threshold and a reason', async () => {
  await setBrandThreshold('amazon', 10, 'this brand moves faster than the default assumed')
  const { path, init } = callOf()
  expect(path).toBe('/admin/store/vault/brands/amazon')
  expect(init?.method).toBe('PATCH')
  expect(JSON.parse(String(init?.body))).toEqual({
    lowStockThreshold: 10,
    reason: 'this brand moves faster than the default assumed',
  })
})

it('fetchAdminCustody GETs /admin/custody', async () => {
  await fetchAdminCustody()
  const { path, init } = callOf()
  expect(path).toBe('/admin/custody')
  expect(init?.method ?? 'GET').toBe('GET')
})
