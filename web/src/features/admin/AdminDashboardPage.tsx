import { Link, useLocation } from 'react-router-dom'
import {
  Scale,
  Lock,
  ArrowRight,
  ShieldAlert,
  DollarSign,
  Activity,
  ChevronRight,
  Clock,
  ShieldCheck,
  ArrowLeftRight,
} from 'lucide-react'
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts'
import { useQuery } from '@tanstack/react-query'
import { useAdminStore } from '@/lib/admin-store'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { fetchDisputes, fetchOverview } from './admin-adapter'
import { AdminLoadError } from './AdminLoadError'
import { dp2, grp2 } from '../customer/wallet-adapter'

const demoChartData = [
  { day: 'Mon', volume: 1120000, revenue: 16800 },
  { day: 'Tue', volume: 1350000, revenue: 20250 },
  { day: 'Wed', volume: 1280000, revenue: 19200 },
  { day: 'Thu', volume: 1540000, revenue: 23100 },
  { day: 'Fri', volume: 1820000, revenue: 27300 },
  { day: 'Sat', volume: 2150000, revenue: 32250 },
  { day: 'Sun', volume: 1425000, revenue: 21375 },
]

export function AdminHome() {
  const { pathname } = useLocation()
  const isReports = pathname.includes('/reports')
  const isAnalytics = pathname.includes('/analytics')
  const { orders } = useAdminStore()

  const overview = useQuery({ queryKey: ['admin', 'overview'], queryFn: fetchOverview })
  const disputesQ = useQuery({ queryKey: ['admin', 'disputes'], queryFn: fetchDisputes })

  const live = overview.data
  const liveDisputes = (disputesQ.data ?? []).filter(
    (d) => d.status === 'OPEN' || d.status === 'UNDER_REVIEW',
  )

  const byStatus = live?.ordersByStatus ?? {}
  const totalOrdersCount = Object.values(byStatus).reduce((sum, n) => sum + n, 0)
  const completedCount = byStatus.COMPLETED ?? 0
  const inFlightCount =
    (byStatus.AWAITING_MERCHANT ?? 0) +
    (byStatus.ACCEPTED ?? 0) +
    (byStatus.PAYMENT_SUBMITTED ?? 0)

  const recentOrders = orders.slice(0, 5)

  return (
    <div className="space-y-6">
      {/* Hero Telemetry Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-3xl bg-nx-card border border-nx-border shadow-sm">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-nx-accent/15 text-nx-accent border border-nx-accent/30 uppercase">
              Live Telemetry Node
            </span>
            <span className="text-xs text-nx-muted">Customer & Merchant Operations</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-nx-text tracking-tight">
            {isReports
              ? 'Platform Ledger & Settlement Reports'
              : isAnalytics
                ? 'Platform Volume & Liquidity Analytics'
                : 'FundFusion Master Platform Overview'}
          </h1>
          <p className="text-xs text-nx-muted">
            {isReports
              ? 'Reconciled ledger totals, active escrow lock counts, and fee reporting.'
              : isAnalytics
                ? 'Order state breakdown, escrow velocity, and bond pool distribution.'
                : 'Authoritative escrow locked balances, merchant bond collateral, revenue ledger, and dispute queue.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <Link
            to="/admin/disputes"
            className={cn(
              'flex-1 sm:flex-initial justify-center px-4 py-2.5 rounded-2xl text-xs font-black flex items-center gap-2 transition-all shadow-sm whitespace-nowrap',
              (live?.openDisputes ?? 0) > 0
                ? 'bg-rose-600 hover:bg-rose-500 text-white animate-pulse'
                : 'bg-nx-surface border border-nx-border text-nx-text hover:opacity-90',
            )}
          >
            <Scale className="w-4 h-4 shrink-0" />
            <span>{live ? `${live.openDisputes} Active Disputes` : '— Disputes'}</span>
          </Link>
          <Link
            to="/admin/settings"
            className="flex-1 sm:flex-initial justify-center px-4 py-2.5 rounded-2xl bg-nx-accent hover:opacity-90 text-white text-xs font-black flex items-center gap-2 transition-opacity shadow-sm whitespace-nowrap"
          >
            <span>Engine Parameters</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
          </Link>
        </div>
      </div>

      {overview.isError && <AdminLoadError error={overview.error} />}

      {/* 4 Live Core Platform Metric Cards (spec §7.4) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* 1. Orders by State */}
        <div className="p-4 sm:p-5 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-2">
          <div className="flex items-center justify-between text-nx-muted text-xs">
            <span className="font-bold uppercase tracking-wider text-[10px]">Total P2P Orders</span>
            <div className="w-7 h-7 rounded-xl bg-nx-accent/15 text-nx-accent flex items-center justify-center">
              <ArrowLeftRight className="w-4 h-4" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="h-8 w-28" />
          ) : (
            <p className="text-2xl sm:text-3xl font-black text-nx-text font-mono tracking-tight">
              {live ? totalOrdersCount : '—'}
            </p>
          )}
          <div className="flex items-center gap-2 text-xs font-mono text-nx-muted">
            <span className="text-emerald-500 font-bold">{completedCount} Settled</span>
            <span>·</span>
            <span className="text-amber-500 font-bold">{inFlightCount} Active</span>
          </div>
        </div>

        {/* 2. Platform Net Fees (Revenue) */}
        <div className="p-4 sm:p-5 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-2">
          <div className="flex items-center justify-between text-nx-muted text-xs">
            <span className="font-bold uppercase tracking-wider text-[10px]">Platform Revenue</span>
            <div className="w-7 h-7 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <DollarSign className="w-4 h-4" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="h-8 w-32" />
          ) : (
            <p className="text-2xl sm:text-3xl font-black text-nx-mint font-mono tracking-tight">
              {live ? `${dp2(live.revenueUsdt)} USDT` : '—'}
            </p>
          )}
          <p className="text-xs text-nx-muted">Live journal balance (`REVENUE`)</p>
        </div>

        {/* 3. Active Escrows Locked */}
        <div className="p-4 sm:p-5 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-2">
          <div className="flex items-center justify-between text-nx-muted text-xs">
            <span className="font-bold uppercase tracking-wider text-[10px]">Escrow Locked</span>
            <div className="w-7 h-7 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center">
              <Lock className="w-4 h-4" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="h-8 w-32" />
          ) : (
            <p className="text-2xl sm:text-3xl font-black text-nx-text font-mono tracking-tight">
              {live ? `${dp2(live.escrowLockedUsdt)} USDT` : '—'}
            </p>
          )}
          <p className="text-xs text-nx-muted">Held in `LOCKED` ledger buckets</p>
        </div>

        {/* 4. Merchant Bond Collateral (PRD §6.5) */}
        <div className="p-4 sm:p-5 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-2">
          <div className="flex items-center justify-between text-nx-muted text-xs">
            <span className="font-bold uppercase tracking-wider text-[10px]">Merchant Bond Pool</span>
            <div className="w-7 h-7 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="h-8 w-32" />
          ) : (
            <p className="text-2xl sm:text-3xl font-black text-sky-500 font-mono tracking-tight">
              {live ? `${dp2(live.bondedUsdt)} USDT` : '—'}
            </p>
          )}
          <p className="text-xs text-nx-muted">Active collateral (`BONDED`)</p>
        </div>
      </div>

      {/* Live Priority Action Queue (Real Open Disputes) */}
      {liveDisputes.length > 0 && (
        <div className="p-5 rounded-2xl bg-rose-500/10 border border-rose-500/25 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-rose-500">
              <ShieldAlert className="w-5 h-5 animate-pulse" />
              <h2 className="text-sm font-black uppercase tracking-wider">
                Live Arbitration Queue ({liveDisputes.length} Requiring Decision)
              </h2>
            </div>
            <Link to="/admin/disputes" className="text-xs text-rose-500 font-bold hover:underline">
              Open Queue →
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {liveDisputes.slice(0, 4).map((disp) => (
              <div
                key={disp.id}
                className="p-3.5 rounded-2xl bg-nx-card border border-rose-500/30 flex items-center justify-between gap-3 shadow-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-black font-mono text-rose-500">{disp.id}</span>
                    <span className="text-nx-muted font-mono">Order #{disp.orderId}</span>
                  </div>
                  <p className="font-bold text-nx-text truncate">
                    {disp.buyerName ?? disp.customerId} vs {disp.merchantName ?? disp.merchantUserId ?? 'Unassigned'}
                  </p>
                  <p className="text-[11px] text-nx-muted font-mono">
                    ₹{grp2(disp.inrAmount)} ({dp2(disp.usdtAmount)} USDT)
                  </p>
                </div>
                <Link
                  to="/admin/disputes"
                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-xs shrink-0 shadow-xs"
                >
                  Arbitrate
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Demo Time-Series Chart (Honestly Badged until time-series API exists) */}
      <div className="p-5 sm:p-6 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-nx-text flex items-center gap-2">
              <Activity className="w-5 h-5 text-nx-accent" />
              <span>7-Day Liquidity Trend</span>
              <DemoBadge />
            </h2>
            <p className="text-xs text-nx-muted">Sample trend placeholder — historical time-series API planned</p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="flex items-center gap-1.5 text-nx-accent font-bold">
              <span className="w-2.5 h-2.5 rounded-full bg-nx-accent" /> INR Volume
            </span>
            <span className="flex items-center gap-1.5 text-emerald-500 font-bold">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Fee Flow
            </span>
          </div>
        </div>

        <div className="h-60 sm:h-68 w-full pt-2">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={demoChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="volGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#6366f1" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="day" stroke="#64748b" fontSize={11} tickLine={false} />
              <YAxis
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                tickFormatter={(val) => `₹${(val / 100000).toFixed(1)}L`}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  borderColor: '#334155',
                  borderRadius: '14px',
                  color: '#fff',
                  fontSize: '12px',
                }}
                formatter={(value: unknown, name: unknown) => [
                  `₹${Number(value).toLocaleString('en-IN')}`,
                  name === 'volume' ? 'Sample Volume' : 'Sample Fee',
                ]}
              />
              <Area type="monotone" dataKey="volume" stroke="#6366f1" strokeWidth={2.5} fillOpacity={1} fill="url(#volGrad)" />
              <Area type="monotone" dataKey="revenue" stroke="#10b981" strokeWidth={2} fillOpacity={1} fill="url(#revGrad)" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Recent Orders Feed (Demo placeholder linking cleanly to Live Orders Book) */}
      <div className="p-5 sm:p-6 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-nx-text flex items-center gap-2">
              <Clock className="w-5 h-5 text-blue-500" />
              <span>Sample Orders Preview</span>
              <DemoBadge />
            </h2>
            <p className="text-xs text-nx-muted">For live database orders, inspect the Escrow Book</p>
          </div>
          <Link
            to="/admin/orders"
            className="text-xs font-bold text-nx-accent hover:underline flex items-center gap-1 shrink-0"
          >
            <span>Open Live Escrow Book</span>
            <ChevronRight className="w-4 h-4" />
          </Link>
        </div>

        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead>
              <tr className="border-b border-nx-border text-nx-muted font-bold uppercase text-[10px] tracking-wider">
                <th scope="col" className="pb-3 pl-2">Order ID</th>
                <th scope="col" className="pb-3">Buyer</th>
                <th scope="col" className="pb-3">Merchant</th>
                <th scope="col" className="pb-3">Amount</th>
                <th scope="col" className="pb-3">Status</th>
                <th scope="col" className="pb-3 text-right pr-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nx-border font-medium">
              {recentOrders.map((o) => (
                <tr key={o.id} className="hover:bg-nx-surface/40 transition-colors">
                  <td className="py-3 pl-2 font-mono font-bold text-nx-text">{o.id}</td>
                  <td className="py-3 font-bold text-nx-text">{o.buyerName}</td>
                  <td className="py-3 text-nx-muted">{o.merchantName}</td>
                  <td className="py-3 font-mono">
                    <span className="font-bold text-nx-text">₹{o.inrAmount.toLocaleString('en-IN')}</span>
                    <span className="text-[11px] text-nx-muted block">({o.usdtAmount.toFixed(2)} USDT)</span>
                  </td>
                  <td className="py-3">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-nx-surface border border-nx-border text-nx-text">
                      {o.status}
                    </span>
                  </td>
                  <td className="py-3 text-right pr-2">
                    <Link
                      to="/admin/orders"
                      className="px-3 py-1.5 rounded-xl bg-nx-surface border border-nx-border hover:opacity-80 text-nx-text font-bold text-[11px]"
                    >
                      Inspect
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
