import { api } from '@/lib/api'
import type { Side } from '../customer/orders-adapter'
import type { GiftCardOrder } from '../store/store-adapter'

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

/** Mirrors `StoreController.held()` — `GET /v1/admin/store/held`. The
 *  read-only `MANUAL_REVIEW` queue: `GiftCardOrder` plus the one field it
 *  omits that an admin screen legitimately needs, the owning account. Still
 *  no cost figure and no secret column. There is deliberately no resolve
 *  mutation to pair with this read — the provider's own resolve endpoint
 *  lives on the client's Rooter admin panel, not ours; see the controller's
 *  class doc. */
export type AdminHeldOrder = GiftCardOrder & { userId: string }

export async function fetchHeldStoreOrders(): Promise<AdminHeldOrder[]> {
  return api<AdminHeldOrder[]>('/admin/store/held')
}
