import { api } from '@/lib/api'
import type { Side } from '../customer/orders-adapter'

/** Money metrics PRD §13.3 asks for. Mirrors `AdminReadService.overview()`.
 *  Money fields are strings; render via dp2/grp2. */
export type AdminOverview = {
  ordersByStatus: Record<string, number>
  escrowLockedUsdt: string
  bondedUsdt: string
  revenueUsdt: string
  openDisputes: number
}

/** Mirrors `AdminReadService.users()`. Dates arrive as ISO strings. */
export type AdminUser = {
  id: string
  email: string
  displayName: string
  status: string
  emailVerifiedAt: string | null
  mfaEnrolledAt: string | null
  createdAt: string
}

/** Mirrors `AdminReadService.orders()`. Money is strings, dates ISO strings. */
export type AdminOrderRow = {
  orderId: string
  status: string
  side: Side
  usdtAmount: string
  inrAmount: string
  customerRate: string
  platformFeeUsdt: string
  customerId: string
  buyerName: string | null
  merchantUserId: string | null
  merchantName: string | null
  broadcastAt: string | null
  createdAt: string
}

/** Mirrors `AdminReadService.ledger()` — journal entries, newest first.
 *  `amount` is a string; a balance is derived, never read from a column. */
export type AdminLedgerEntry = {
  id: string
  transactionId: string
  accountId: string
  accountType: string
  direction: string
  amount: string
  assetSymbol: string
  memo: string
  idempotency: string
  at: string
}

/** Mirrors the `audit_log` row (`v1.auditTrail()`). */
export type AdminAuditEntry = {
  id: string
  actorId: string | null
  action: string
  entity: string
  entityId: string
  oldValue: unknown
  newValue: unknown
  ipAddress: string | null
  reason: string | null
  createdAt: string
}

export async function fetchOverview(): Promise<AdminOverview> {
  return api<AdminOverview>('/admin/overview')
}

export async function fetchAdminUsers(): Promise<AdminUser[]> {
  return api<AdminUser[]>('/admin/users')
}

export async function fetchAdminOrders(): Promise<AdminOrderRow[]> {
  return api<AdminOrderRow[]>('/admin/orders')
}

export async function fetchAdminLedger(): Promise<AdminLedgerEntry[]> {
  return api<AdminLedgerEntry[]>('/admin/ledger')
}

export async function fetchAdminAudit(): Promise<AdminAuditEntry[]> {
  return api<AdminAuditEntry[]>('/admin/audit')
}

/** Mirrors `DisputeView` (dispute row + joined order/quote fields). Money is
 *  strings. Resolve is a separate, money-moving mutation — not wired here. */
export type AdminDispute = {
  id: string
  orderId: string
  status: string
  reason: string
  openedBy: string | null
  outcome: string | null
  resolvedAt: string | null
  createdAt: string
  orderStatus: string
  side: Side
  usdtAmount: string
  inrAmount: string
  customerRate: string
  platformFeeUsdt: string
  customerId: string
  buyerName: string | null
  merchantUserId: string | null
  merchantName: string | null
  utr: string | null
}

export async function fetchDisputes(): Promise<AdminDispute[]> {
  return api<AdminDispute[]>('/admin/disputes')
}


/** PRD §6.10. A closed list, mirroring `ResolveDisputeDto` — RELEASE runs the
 *  settlement that would have happened, REFUND returns the escrow to whoever
 *  escrowed it, and which party that is depends on the order's side. */
export type DisputeOutcome = 'RELEASE' | 'REFUND' | 'SPLIT' | 'REFUND_WITH_PENALTY'

/** Money mutation: the server requires an Idempotency-Key (400 without), and
 *  admits SUPER_ADMIN alone (PRD §9.2). */
export async function resolveDispute(
  id: string,
  input: { outcome: DisputeOutcome; reason: string; counterpartyAmount?: string },
  idempotencyKey: string,
): Promise<AdminDispute> {
  return api<AdminDispute>(`/admin/disputes/${id}/resolve`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(input),
  })
}

/** Real capability keys from `api/src/db/schema/enums.ts`. */
export const CAPABILITY_KEYS = [
  'DEPOSIT',
  'WITHDRAW',
  'SEND',
  'P2P_BUY',
  'P2P_SELL',
  'GIFT_CARD',
  'UTILITY',
] as const

export type CapabilityKey = (typeof CAPABILITY_KEYS)[number]

export const CAPABILITY_META: Record<CapabilityKey, { label: string; scope: string; desc: string }> = {
  DEPOSIT: { label: 'Deposit USDT', scope: 'Customer & Merchant', desc: 'On-chain BSC deposit crediting' },
  WITHDRAW: { label: 'Withdraw USDT', scope: 'Customer & Merchant', desc: 'On-chain USDT withdrawal requests' },
  SEND: { label: 'Send / Transfer', scope: 'Customer', desc: 'Internal or outbound crypto transfer' },
  P2P_BUY: { label: 'P2P Buy Orders', scope: 'Customer', desc: 'Place buy quotes & lock INR payment orders' },
  P2P_SELL: { label: 'P2P Sell Orders', scope: 'Customer', desc: 'Sell USDT from wallet escrow for INR' },
  GIFT_CARD: { label: 'Gift Cards Store', scope: 'Customer', desc: 'Purchase gift cards & vouchers' },
  UTILITY: { label: 'Utility & Bills', scope: 'Customer', desc: 'Recharges & utility bill payments' },
}

export async function grantUserCapability(input: {
  userId: string
  capability: CapabilityKey
  reason: string
}): Promise<unknown> {
  return api('/admin/capabilities/grant', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function denyUserCapability(input: {
  userId: string
  capability: CapabilityKey
  reason: string
}): Promise<unknown> {
  return api('/admin/capabilities/deny', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** Mirrors `PlatformSettingsService.SettingView` in `api/src/settings/`. */
export type SettingKind = 'INTEGER' | 'MONEY_USDT'

export type SettingView = {
  value: string | number
  default: string | number
  min: string | number
  max: string | number
  kind: SettingKind
  description: string
}

export type SettingKey =
  | 'rate.markupBps'
  | 'rate.maxDeviationBps'
  | 'quote.ttlSeconds'
  | 'quote.buyFeeBps'
  | 'order.minUsdt'
  | 'order.maxUsdt'
  | 'eligibility.bufferBps'
  | 'order.searchWindowSeconds'
  | 'order.payerWindowSeconds'
  | 'order.receiverWindowSeconds'
  | 'abandonment.concurrentBuyOrderCap'
  | 'abandonment.cooldownBaseSeconds'
  | 'abandonment.forgiven'
  | 'wallet.sweepThresholdUsdt'
  | 'wallet.gasTopUpBnb'
  | 'wallet.gasFloorBnb'
  | 'withdrawal.minUsdt'
  | 'withdrawal.feeUsdt'
  | 'withdrawal.autoApproveUsdt'
  | 'withdrawal.dailyCapUsdt'
  | 'withdrawal.weeklyCapUsdt'
  | 'withdrawal.addressCooldownHours'
  | 'dispute.penaltyBps'
  | 'dispute.defaultsBeforePause'
  | 'giftcard.markupBps'
  | 'giftcard.priceToleranceBps'
  | 'reconciliation.dustToleranceUsdt'

export const SETTING_FAMILIES: { family: string; subtitle: string; keys: SettingKey[] }[] = [
  {
    family: 'Rate & Quote',
    subtitle: 'Customer P2P pricing spreads, rate deviation guardrails & quote expiry',
    keys: ['rate.markupBps', 'rate.maxDeviationBps', 'quote.ttlSeconds', 'quote.buyFeeBps'],
  },
  {
    family: 'Order & Matching Windows',
    subtitle: 'Customer order ticket sizes and live P2P matching / UTR / confirmation timers',
    keys: [
      'order.minUsdt',
      'order.maxUsdt',
      'order.searchWindowSeconds',
      'order.payerWindowSeconds',
      'order.receiverWindowSeconds',
    ],
  },
  {
    family: 'Merchant Desk & Disputes',
    subtitle: 'Merchant collateral buffer, dispute bond penalty & automatic desk pause rules',
    keys: ['eligibility.bufferBps', 'dispute.penaltyBps', 'dispute.defaultsBeforePause'],
  },
  {
    family: 'Customer Abandonment',
    subtitle: 'Concurrent buy caps and progressive cooldowns for abandoned P2P orders',
    keys: ['abandonment.concurrentBuyOrderCap', 'abandonment.cooldownBaseSeconds', 'abandonment.forgiven'],
  },
  {
    family: 'Withdrawals & Risk Caps',
    subtitle: 'Withdrawal minimums, fees, auto-approve ceiling, rolling limits & address cooldown',
    keys: [
      'withdrawal.minUsdt',
      'withdrawal.feeUsdt',
      'withdrawal.autoApproveUsdt',
      'withdrawal.dailyCapUsdt',
      'withdrawal.weeklyCapUsdt',
      'withdrawal.addressCooldownHours',
    ],
  },
  {
    family: 'Custody, Gas & Store',
    subtitle: 'BEP-20 sweep & BNB gas thresholds, ledger reconciliation & gift card store bounds',
    keys: [
      'wallet.sweepThresholdUsdt',
      'wallet.gasTopUpBnb',
      'wallet.gasFloorBnb',
      'reconciliation.dustToleranceUsdt',
      'giftcard.markupBps',
      'giftcard.priceToleranceBps',
    ],
  },
]

export async function fetchAdminSettings(): Promise<Record<string, SettingView>> {
  return api<Record<string, SettingView>>('/admin/settings')
}

export async function updateAdminSetting(
  key: string,
  input: { value: string | number; reason: string },
): Promise<Record<string, SettingView>> {
  return api<Record<string, SettingView>>(`/admin/settings/${encodeURIComponent(key)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  })
}
