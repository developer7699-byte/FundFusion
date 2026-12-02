import { api } from '@/lib/api'
import type { WalletSnap } from './wallet-flows'

/** The engine's /wallet/summary (INT-1/INT-2). Money is strings. */
type Summary = {
  balances: { AVAILABLE: string; LOCKED: string; BONDED: string; PENDING: string }
  usdtInrRate: string | null
  total: string
  totalInr: string | null
  address: string | null
  network: string
}

export type ActivityRow = {
  id: string
  type: string
  status: string
  amount: string
  assetSymbol: string
  createdAt: string
}

export type CustomerOverview = {
  simulated: boolean
  usdtInrRate: string
  wallet: { availableUsdt: string; lockedUsdt: string; totalUsdt: string; inrEstimate: string }
  totals: { transactions: number }
  recent: ActivityRow[]
}

// Trim an 18-dp money string to 2 dp for display, by string slicing only —
// never Number()/parseFloat on money (PRD §5.1).
export function dp2(s: string): string {
  const [whole, frac = ''] = (s || '0').split('.')
  return `${whole}.${(frac + '00').slice(0, 2)}`
}

// dp2 plus en-IN digit grouping (10,088.50), still string-only: the integer
// part is grouped as a substring, never through Number().
export function grp2(s: string): string {
  const [whole, frac] = dp2(s).split('.')
  const neg = whole.startsWith('-')
  const d = neg ? whole.slice(1) : whole
  const g = d.length > 3 ? d.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + d.slice(-3) : d
  return `${neg ? '-' : ''}${g}.${frac}`
}

async function load(): Promise<{ s: Summary; activity: ActivityRow[] }> {
  const [s, activity] = await Promise.all([
    api<Summary>('/wallet/summary'),
    api<ActivityRow[]>('/wallet/activity'),
  ])
  return { s, activity }
}

const walletView = (s: Summary) => ({
  availableUsdt: s.balances.AVAILABLE,
  lockedUsdt: s.balances.LOCKED,
  totalUsdt: s.total,
  // Server-computed; empty when the feed is down, which the UI reads as
  // "show USDT only". The UI never multiplies money (PRD §5.1).
  inrEstimate: s.totalInr ?? '',
})

export async function fetchOverview(): Promise<CustomerOverview> {
  const { s, activity } = await load()
  return {
    simulated: true,
    usdtInrRate: s.usdtInrRate ?? '',
    wallet: walletView(s),
    totals: { transactions: activity.length },
    recent: activity.slice(0, 5),
  }
}

export async function fetchWallet(): Promise<WalletSnap> {
  const { s, activity } = await load()
  return {
    simulated: true,
    label: 'Wallet',
    usdtInrRate: s.usdtInrRate ?? '',
    wallet: walletView(s),
    // USDT only this slice (no BTC/ETH — memory #5).
    assets: [
      { symbol: 'USDT', available: s.balances.AVAILABLE, locked: s.balances.LOCKED, total: s.total },
    ],
    addresses: s.address
      ? [{ id: s.address, network: s.network, address: s.address, isDefault: true }]
      : [],
    activity,
  }
}

/** The user's stable BEP-20 deposit address. Rejects (403) until MFA-enrolled,
 *  or throws when the server has no chain configuration. */
export async function fetchAddress(): Promise<{ address: string; network: string }> {
  return api<{ address: string; network: string }>('/wallet/address')
}

export async function fetchActivity(id: string): Promise<ActivityRow> {
  const activity = await api<ActivityRow[]>('/wallet/activity')
  const row = activity.find((r) => r.id === id)
  if (!row) throw new Error('Transaction not found')
  return row
}

export type AllowlistEntry = {
  id: string
  address: string
  label: string | null
  /** ISO timestamp from which the address may receive withdrawals. */
  usableFrom: string
}

export type WithdrawalReceipt = {
  id: string
  amount: string
  fee: string
  address: string
  status: 'QUEUED' | 'APPROVED' | 'SENT' | 'REJECTED'
  txHash: string | null
  createdAt: string
}

export async function fetchAllowlist(): Promise<AllowlistEntry[]> {
  return api<AllowlistEntry[]>('/wallet/allowlist')
}

export async function addAllowlistAddress(input: {
  address: string
  code: string
  label?: string
}): Promise<AllowlistEntry> {
  return api<AllowlistEntry>('/wallet/allowlist', { method: 'POST', body: JSON.stringify(input) })
}

/** Money mutation: the server requires an Idempotency-Key (400 without). */
export async function requestWithdrawal(
  input: { address: string; amount: string; code: string },
  idempotencyKey: string,
): Promise<WithdrawalReceipt> {
  return api<WithdrawalReceipt>('/wallet/withdrawals', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(input),
  })
}
