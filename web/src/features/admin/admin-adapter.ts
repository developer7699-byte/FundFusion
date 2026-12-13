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
 *  `MANUAL_REVIEW` queue: `GiftCardOrder` plus the one field it omits that an
 *  admin screen legitimately needs, the owning account. Still no cost figure
 *  and no secret column. Resolution is `resolveHeldOrder` below — it used to
 *  be impossible, because the engine was a third party's deployment and we
 *  held no admin secret for it. */
export type AdminHeldOrder = GiftCardOrder & { userId: string }

export async function fetchHeldStoreOrders(): Promise<AdminHeldOrder[]> {
  return api<AdminHeldOrder[]>('/admin/store/held')
}

/* ---------------------------------------------------------------------------
   The fulfilment engine.

   Every call below goes through our own API, never to the engine directly:
   the engine's admin secret stays server-side and each mutation writes an
   audit row before it is forwarded (`StoreController`'s proxy section).
   --------------------------------------------------------------------------- */

/** The engine's own `GET /api/v1/health`, forwarded verbatim.
 *
 *  Snake_case because these are the engine's field names and our API proxies
 *  its payload unchanged — renaming them here would invent a second schema to
 *  keep in step with a service on its own release cadence, and the mismatch
 *  would surface as a silently undefined field on a screen. */
export type EngineHealth = {
  status: string
  version: string
  /** `DRY_RUN` buys nothing. An admin who cannot see this reads a day of
   *  "successful" orders as real, so it is rendered, never assumed. */
  mode: string
  purchases_paused: boolean
  pause_reason: string
  accounts_total: number
  accounts_healthy: number
  catalog_sync_stale: boolean
  last_sync_at: string | null
  unacknowledged_alerts: number
}

export async function fetchEngineHealth(): Promise<EngineHealth> {
  return api<EngineHealth>('/admin/store/engine/health')
}

/** Stops the engine taking new orders. **Queued orders keep their customer's
 *  USDT locked** for as long as the pause lasts, exactly as a held order
 *  does, which is why the screen confirms before calling this. */
export async function pauseEngine(reason: string): Promise<unknown> {
  return api<unknown>('/admin/store/engine/pause', {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

export async function resumeEngine(reason: string): Promise<unknown> {
  return api<unknown>('/admin/store/engine/resume', {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

/**
 * What to put on screen when an engine call fails.
 *
 * A 503 is the engine being unreachable, which is an operational answer an
 * admin can act on; anything else is our own API refusing, and its message is
 * written for exactly this screen. Never the raw error — a thrown `Error`'s
 * message is a developer's sentence.
 */
export function engineErrorText(err: unknown): string {
  const status = (err as { status?: number } | null)?.status
  if (status === 503) {
    return 'The fulfilment engine could not be reached. Orders already placed still settle on the polling sweep.'
  }
  const message = (err as { message?: string } | null)?.message
  return message && status ? message : 'That engine action could not be completed.'
}

/** What an admin decided about an order the engine was holding. */
export type ResolveHeldOrderInput = {
  /** The engine accepts these two words and no others. */
  status: 'COMPLETED' | 'FAILED'
  /** Required by the screen for a COMPLETED resolution — see the form. */
  code?: string
  pin?: string
  /** Goes on our audit row and on the engine's own order event trail. */
  reason: string
}

/**
 * Resolves an order the engine is holding in MANUAL_REVIEW.
 *
 * Addressed by **our** order id: the API looks the engine's own
 * `provider_order_id` up from the row, because the browser has no business
 * knowing the engine's identifiers.
 *
 * **This call moves no money by itself.** The engine fires its signed
 * callback on the resolution and our API posts the completion or refund
 * journal from that — so the customer's balance changes a moment later, not
 * in this response. The form says so, because an admin who expected it to be
 * instant would report a bug every time it took a second.
 */
export async function resolveHeldOrder(
  orderId: string,
  input: ResolveHeldOrderInput,
): Promise<unknown> {
  return api<unknown>(`/admin/store/orders/${orderId}/resolve`, {
    method: 'POST',
    body: JSON.stringify({
      status: input.status,
      code: input.code,
      pin: input.pin,
      // The engine records a note of its own beside our audit reason. One
      // typed sentence serves both rather than asking for two.
      note: input.reason,
      reason: input.reason,
    }),
  })
}
