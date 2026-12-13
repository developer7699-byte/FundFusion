import { useEffect, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { ArrowLeftRight, Search } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { fetchAdminOrders, type AdminOrderRow } from './admin-adapter'
import { AdminLoadError } from './AdminLoadError'
import { AdminModal } from './AdminModal'
import { dp2, grp2 } from '../customer/wallet-adapter'

/** Engine order vocabulary (PRD §6.6). */
type OrderFilter =
  | 'ALL'
  | 'AWAITING_MERCHANT'
  | 'ACCEPTED'
  | 'PAYMENT_SUBMITTED'
  | 'COMPLETED'
  | 'DISPUTED'
  | 'REFUNDED'
  | 'EXPIRED'

export function AdminOrders() {
  const { orderId } = useParams()
  const { pathname } = useLocation()
  const isEscrowView = pathname.includes('/escrow')

  const q = useQuery({ queryKey: ['admin', 'orders'], queryFn: fetchAdminOrders })
  const orders = q.data ?? []
  const [filter, setFilter] = useState<OrderFilter>(isEscrowView ? 'ACCEPTED' : 'ALL')
  const [searchQuery, setSearchQuery] = useState(orderId ?? '')
  const [selectedOrder, setSelectedOrder] = useState<AdminOrderRow | null>(null)
  const detail = selectedOrder

  useEffect(() => {
    if (!orderId || orders.length === 0) return
    const match = orders.find((o) => o.orderId === orderId)
    if (match) setSelectedOrder(match)
  }, [orderId, orders])

  const filteredOrders = orders.filter((o) => {
    if (filter !== 'ALL' && o.status !== filter) return false
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase()
      return (
        o.orderId.toLowerCase().includes(query) ||
        o.customerId.toLowerCase().includes(query) ||
        (o.buyerName ?? '').toLowerCase().includes(query) ||
        (o.merchantUserId ?? '').toLowerCase().includes(query) ||
        (o.merchantName ?? '').toLowerCase().includes(query)
      )
    }
    return true
  })

  if (q.isError) return <AdminLoadError error={q.error} />

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-nx-border">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-nx-text flex items-center gap-2.5">
            <ArrowLeftRight className="w-6 h-6 text-nx-accent" />
            <span>{isEscrowView ? 'Active Escrow Custody Book' : 'Platform Escrow Book & Order Lifecycle'}</span>
          </h1>
          <p className="text-xs text-nx-muted mt-0.5">
            {isEscrowView
              ? 'Focused view of locked escrow orders (`ACCEPTED`, `PAYMENT_SUBMITTED`, `DISPUTED`) awaiting settlement.'
              : 'Live P2P customer orders, merchant assignments, platform fees, and escrow states.'}
          </p>
        </div>

        <span className="px-3 py-1.5 rounded-full bg-nx-surface border border-nx-border text-xs font-mono text-nx-muted shrink-0">
          Showing {filteredOrders.length} of up to 200 most recent ({orders.length} loaded)
        </span>
      </div>

      {/* 4 Summary Stat Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-amber-500 font-bold uppercase text-[10px]">Escrow Locked (Accepted)</span>
          <p className="text-xl font-black text-amber-500 font-mono">
            {orders.filter((o) => o.status === 'ACCEPTED').length} Orders
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-blue-500 font-bold uppercase text-[10px]">Payment Submitted</span>
          <p className="text-xl font-black text-blue-500 font-mono">
            {orders.filter((o) => o.status === 'PAYMENT_SUBMITTED').length} Orders
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-rose-500 font-bold uppercase text-[10px]">Disputed</span>
          <p className="text-xl font-black text-rose-500 font-mono">
            {orders.filter((o) => o.status === 'DISPUTED').length} Orders
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-emerald-500 font-bold uppercase text-[10px]">Completed</span>
          <p className="text-xl font-black text-emerald-500 font-mono">
            {orders.filter((o) => o.status === 'COMPLETED').length} Orders
          </p>
        </div>
      </div>

      {/* Filter Tabs & Search */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex flex-nowrap lg:flex-wrap overflow-x-auto no-scrollbar max-w-full p-1 rounded-2xl bg-nx-surface border border-nx-border gap-1 text-xs font-bold">
          {(
            [
              'ALL',
              'AWAITING_MERCHANT',
              'ACCEPTED',
              'PAYMENT_SUBMITTED',
              'COMPLETED',
              'DISPUTED',
              'REFUNDED',
              'EXPIRED',
            ] as const
          ).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilter(s)}
              className={cn(
                'px-3 py-1.5 rounded-xl transition-all cursor-pointer text-[11px] whitespace-nowrap shrink-0',
                filter === s ? 'bg-nx-accent text-white shadow-xs' : 'text-nx-muted hover:text-nx-text',
              )}
            >
              {s.replace(/_/g, ' ')}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-72 shrink-0">
          <Search className="w-4 h-4 text-nx-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search order, customer, merchant..."
            className="w-full pl-9 pr-4 py-2 rounded-xl bg-nx-card border border-nx-border text-xs font-semibold text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-nx-accent"
          />
        </div>
      </div>

      {/* Orders Table */}
      <div className="rounded-2xl bg-nx-card border border-nx-border shadow-sm overflow-hidden">
        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead>
              <tr className="border-b border-nx-border text-nx-muted font-bold uppercase text-[10px] tracking-wider bg-nx-surface/60">
                <th scope="col" className="py-3.5 pl-4">Order ID</th>
                <th scope="col" className="py-3.5">Side</th>
                <th scope="col" className="py-3.5">Customer</th>
                <th scope="col" className="py-3.5">Merchant</th>
                <th scope="col" className="py-3.5">Amount (INR / USDT)</th>
                <th scope="col" className="py-3.5">Status</th>
                <th scope="col" className="py-3.5 text-right pr-4">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nx-border font-medium">
              {q.isPending ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={7} className="p-4">
                      <Skeleton className="h-9 rounded-xl" />
                    </td>
                  </tr>
                ))
              ) : filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-nx-muted">
                    No orders matched this filter.
                  </td>
                </tr>
              ) : (
                filteredOrders.map((o) => (
                  <tr key={o.orderId} className="hover:bg-nx-surface/40 transition-colors">
                    <td className="py-3.5 pl-4 font-mono font-bold text-nx-text">
                      {o.orderId}
                      <span className="text-[10px] text-nx-muted block font-normal">
                        {new Date(o.createdAt).toLocaleString('en-IN')}
                      </span>
                    </td>

                    <td className="py-3.5">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-md text-[10px] font-black',
                          o.side === 'BUY'
                            ? 'bg-amber-500/15 text-amber-500'
                            : 'bg-sky-500/15 text-sky-500',
                        )}
                      >
                        {o.side}
                      </span>
                    </td>

                    <td className="py-3.5 font-bold text-nx-text">{o.buyerName ?? o.customerId}</td>
                    <td className="py-3.5 text-nx-muted">{o.merchantName ?? o.merchantUserId ?? 'Unassigned'}</td>

                    <td className="py-3.5 font-mono">
                      <span className="font-bold text-nx-text block">₹{grp2(o.inrAmount)}</span>
                      <span className="text-[11px] text-nx-mint">{dp2(o.usdtAmount)} USDT</span>
                    </td>

                    <td className="py-3.5">
                      <span
                        className={cn(
                          'px-2.5 py-0.5 rounded-full text-[10px] font-black border',
                          o.status === 'COMPLETED' && 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
                          o.status === 'DISPUTED' && 'bg-rose-500/15 text-rose-500 border-rose-500/30 animate-pulse',
                          o.status === 'ACCEPTED' && 'bg-amber-500/10 text-amber-500 border-amber-500/20',
                          o.status === 'PAYMENT_SUBMITTED' && 'bg-blue-500/10 text-blue-500 border-blue-500/20',
                          o.status === 'AWAITING_MERCHANT' && 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
                          (o.status === 'REFUNDED' || o.status === 'EXPIRED') &&
                            'bg-nx-surface text-nx-muted border-nx-border',
                        )}
                      >
                        {o.status}
                      </span>
                    </td>

                    <td className="py-3.5 text-right pr-4">
                      <button
                        type="button"
                        onClick={() => setSelectedOrder(o)}
                        className="px-3 py-1.5 rounded-xl bg-nx-surface border border-nx-border hover:opacity-80 text-nx-text font-bold text-[11px] transition-opacity cursor-pointer"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Order Detail Modal */}
      <AdminModal
        open={!!detail}
        onClose={() => setSelectedOrder(null)}
        title={detail ? `Order Inspector #${detail.orderId}` : 'Order Inspector'}
        subtitle="Live escrow state & ledger quote snapshot"
        icon={<ArrowLeftRight className="w-4 h-4" />}
        maxWidth="lg"
      >
        {detail && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px]">Customer</span>
                <p className="font-bold text-nx-text truncate">{detail.buyerName ?? detail.customerId}</p>
              </div>
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px]">Merchant Desk</span>
                <p className="font-bold text-nx-text truncate">{detail.merchantName ?? detail.merchantUserId ?? 'Unassigned'}</p>
              </div>
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px]">Crypto Escrow</span>
                <p className="font-mono font-bold text-nx-mint text-sm">{dp2(detail.usdtAmount)} USDT</p>
              </div>
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px]">Fiat Settlement</span>
                <p className="font-mono font-bold text-nx-text text-sm">₹{grp2(detail.inrAmount)}</p>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-nx-surface border border-nx-border text-xs space-y-1.5 font-mono">
              <div className="flex justify-between">
                <span className="text-nx-muted">Side:</span>
                <span className="text-nx-text font-bold">{detail.side}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-nx-muted">Exchange Rate:</span>
                <span className="text-nx-text">₹{grp2(detail.customerRate)} / USDT</span>
              </div>
              <div className="flex justify-between">
                <span className="text-nx-muted">Platform Fee:</span>
                <span className="text-nx-text">{dp2(detail.platformFeeUsdt)} USDT</span>
              </div>
              <div className="flex justify-between">
                <span className="text-nx-muted">Payment Channel / UTR:</span>
                <span className="text-nx-muted inline-flex items-center gap-1">on order detail <DemoBadge /></span>
              </div>
              <div className="flex justify-between">
                <span className="text-nx-muted">Current Status:</span>
                <span className="text-nx-accent font-bold">{detail.status}</span>
              </div>
            </div>

            {detail.status !== 'COMPLETED' &&
              detail.status !== 'REFUNDED' &&
              detail.status !== 'EXPIRED' && (
                <div className="pt-2 border-t border-nx-border space-y-1.5">
                  <span className="text-[10px] font-black uppercase text-amber-500 block">
                    Correction Rule (PRD §5.1)
                  </span>
                  <p className="text-[11px] text-nx-muted">
                    Direct order overrides do not exist on v1. Corrections post as compensating journals through{' '}
                    <strong className="text-nx-text">Arbitration & Disputes</strong>.
                  </p>
                </div>
              )}
          </div>
        )}
      </AdminModal>
    </div>
  )
}

export function AdminOrderDetail() {
  return <AdminOrders />
}
