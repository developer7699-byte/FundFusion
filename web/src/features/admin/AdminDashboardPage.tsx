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
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts'
import { useQuery } from '@tanstack/react-query'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { fetchAdminOrders, fetchDisputes, fetchOverview } from './admin-adapter'
import { AdminLoadError } from './AdminLoadError'
import { dp2, grp2 } from '../customer/wallet-adapter'

type ChartRow = {
  day: string
  date?: string
  volumeNum: number
  revenueNum: number
  volumeInrStr: string
  revenueStr: string
  ordersCount?: number
}

const demoChartData: ChartRow[] = [
  { day: 'Mon', volumeNum: 1120000, revenueNum: 16800, volumeInrStr: '1120000.00', revenueStr: '16800.00' },
  { day: 'Tue', volumeNum: 1350000, revenueNum: 20250, volumeInrStr: '1350000.00', revenueStr: '20250.00' },
  { day: 'Wed', volumeNum: 1280000, revenueNum: 19200, volumeInrStr: '1280000.00', revenueStr: '19200.00' },
  { day: 'Thu', volumeNum: 1540000, revenueNum: 23100, volumeInrStr: '1540000.00', revenueStr: '23100.00' },
  { day: 'Fri', volumeNum: 1820000, revenueNum: 27300, volumeInrStr: '1820000.00', revenueStr: '27300.00' },
  { day: 'Sat', volumeNum: 2150000, revenueNum: 32250, volumeInrStr: '2150000.00', revenueStr: '32250.00' },
  { day: 'Sun', volumeNum: 1425000, revenueNum: 21375, volumeInrStr: '1425000.00', revenueStr: '21375.00' },
]

function formatCompactInr(val: number): string {
  if (!Number.isFinite(val) || val === 0) return '₹0'
  const abs = Math.abs(val)
  if (abs >= 100000) return `₹${(val / 100000).toFixed(1)}L`
  if (abs >= 1000) return `₹${(val / 1000).toFixed(1)}K`
  return `₹${Math.round(val)}`
}

function formatCompactUsdt(val: number): string {
  if (!Number.isFinite(val) || val === 0) return '0'
  if (Math.abs(val) >= 1000) return `${(val / 1000).toFixed(1)}K`
  if (Math.abs(val) >= 10) return val.toFixed(1)
  return val.toFixed(2)
}

function LiquidityTooltip({
  active,
  payload,
  isLive,
}: {
  active?: boolean
  payload?: Array<{ payload: ChartRow }>
  isLive: boolean
}) {
  if (!active || !payload?.length) return null
  const row = payload[0]?.payload
  if (!row) return null

  return (
    <div className="rounded-2xl border border-nx-border bg-nx-card/95 backdrop-blur-md px-3.5 py-2.5 shadow-xl text-xs space-y-1.5 min-w-[175px]">
      <div className="flex items-center justify-between gap-3 border-b border-nx-border pb-1.5">
        <span className="font-extrabold text-nx-text">{row.day}</span>
        {isLive && typeof row.ordersCount === 'number' && (
          <span className="font-mono text-[10px] text-nx-muted">
            {row.ordersCount} {row.ordersCount === 1 ? 'order' : 'orders'}
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="flex items-center gap-1.5 text-nx-muted">
          <span className="w-2 h-2 rounded-full bg-nx-accent" />
          {isLive ? 'Order Volume' : 'Sample Volume'}
        </span>
        <span className="font-mono font-bold text-nx-text">₹{grp2(row.volumeInrStr)}</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="flex items-center gap-1.5 text-nx-muted">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          {isLive ? 'Fee Revenue' : 'Sample Fee'}
        </span>
        <span className="font-mono font-bold text-emerald-500">
          {isLive ? `${dp2(row.revenueStr)} USDT` : `₹${grp2(row.revenueStr)}`}
        </span>
      </div>
    </div>
  )
}

export function AdminHome() {
  const { pathname } = useLocation()
  const isReports = pathname.includes('/reports')
  const isAnalytics = pathname.includes('/analytics')

  const overview = useQuery({ queryKey: ['admin', 'overview'], queryFn: fetchOverview })
  const disputesQ = useQuery({ queryKey: ['admin', 'disputes'], queryFn: fetchDisputes })
  const ordersQ = useQuery({ queryKey: ['admin', 'orders'], queryFn: fetchAdminOrders })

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

  const liveOrders = Array.isArray(ordersQ.data) ? ordersQ.data : []
  const recentOrders = liveOrders.slice(0, 5)
  const liveTrend = Array.isArray(live?.dailyTrend) && live.dailyTrend.length > 0 ? live.dailyTrend : null
  const hasLiveSeries = liveTrend !== null
  const chartData: ChartRow[] = liveTrend
    ? liveTrend.map((p) => ({
        day: p.label,
        date: p.date,
        volumeNum: Number(p.volumeInr) || 0,
        revenueNum: Number(p.revenueUsdt) || 0,
        volumeInrStr: p.volumeInr,
        revenueStr: p.revenueUsdt,
        ordersCount: p.ordersCount,
      }))
    : demoChartData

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
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* 1. Orders by State */}
        <div className="p-4 sm:p-5 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-2 min-w-0">
          <div className="flex items-center justify-between text-nx-muted text-xs gap-2">
            <span className="font-bold uppercase tracking-wider text-[10px] truncate">Total P2P Orders</span>
            <div className="w-7 h-7 rounded-xl bg-nx-accent/15 text-nx-accent flex items-center justify-center shrink-0">
              <ArrowLeftRight className="w-4 h-4" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="h-8 w-28" />
          ) : (
            <p className="text-xl sm:text-2xl xl:text-[26px] font-black text-nx-text font-mono tabular-nums tracking-tight">
              {live ? totalOrdersCount : '—'}
            </p>
          )}
          <div className="flex items-center gap-2 text-xs font-mono text-nx-muted flex-wrap">
            <span className="text-emerald-500 font-bold">{completedCount} Settled</span>
            <span>·</span>
            <span className="text-amber-500 font-bold">{inFlightCount} Active</span>
          </div>
        </div>

        {/* 2. Platform Net Fees (Revenue) */}
        <div className="p-4 sm:p-5 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-2 min-w-0">
          <div className="flex items-center justify-between text-nx-muted text-xs gap-2">
            <span className="font-bold uppercase tracking-wider text-[10px] truncate">Platform Revenue</span>
            <div className="w-7 h-7 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
              <DollarSign className="w-4 h-4" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="h-8 w-32" />
          ) : (
            <p className="text-xl sm:text-2xl xl:text-[26px] font-black text-nx-mint font-mono tabular-nums tracking-tight break-words">
              {live ? `${dp2(live.revenueUsdt)} USDT` : '—'}
            </p>
          )}
          <p className="text-xs text-nx-muted">Live journal balance (`REVENUE`)</p>
        </div>

        {/* 3. Active Escrows Locked */}
        <div className="p-4 sm:p-5 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-2 min-w-0">
          <div className="flex items-center justify-between text-nx-muted text-xs gap-2">
            <span className="font-bold uppercase tracking-wider text-[10px] truncate">Escrow Locked</span>
            <div className="w-7 h-7 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="h-8 w-32" />
          ) : (
            <p className="text-xl sm:text-2xl xl:text-[26px] font-black text-nx-text font-mono tabular-nums tracking-tight break-words">
              {live ? `${dp2(live.escrowLockedUsdt)} USDT` : '—'}
            </p>
          )}
          <p className="text-xs text-nx-muted">Held in `LOCKED` ledger buckets</p>
        </div>

        {/* 4. Merchant Bond Collateral (PRD §6.5) */}
        <div className="p-4 sm:p-5 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-2 min-w-0">
          <div className="flex items-center justify-between text-nx-muted text-xs gap-2">
            <span className="font-bold uppercase tracking-wider text-[10px] truncate">Merchant Bond Pool</span>
            <div className="w-7 h-7 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="h-8 w-32" />
          ) : (
            <p className="text-xl sm:text-2xl xl:text-[26px] font-black text-sky-500 font-mono tabular-nums tracking-tight break-words">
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

      {/* 7-Day Liquidity & Fee Trend */}
      <div className="p-5 sm:p-6 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-nx-text flex items-center gap-2 flex-wrap">
              <Activity className="w-5 h-5 text-nx-accent shrink-0" />
              <span>7-Day Liquidity Trend</span>
              {!overview.isPending && !hasLiveSeries && <DemoBadge />}
            </h2>
            <p className="text-xs text-nx-muted">
              {hasLiveSeries
                ? 'Live 7-day P2P INR order volume & platform fee revenue (PostgreSQL)'
                : 'Sample trend placeholder — waiting for time-series endpoint'}
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs shrink-0">
            <span className="flex items-center gap-1.5 text-nx-accent font-bold">
              <span className="w-2.5 h-2.5 rounded-full bg-nx-accent" /> INR Volume
            </span>
            <span className="flex items-center gap-1.5 text-emerald-500 font-bold">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />{' '}
              {hasLiveSeries ? 'Revenue (USDT)' : 'Fee Flow'}
            </span>
          </div>
        </div>

        {overview.isPending ? (
          <Skeleton className="h-[250px] sm:h-[280px] w-full rounded-2xl" />
        ) : (
          <div className="h-[250px] sm:h-[280px] w-full pt-1">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart data={chartData} margin={{ top: 12, right: 8, left: 4, bottom: 0 }}>
                <defs>
                  <linearGradient id="volGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366f1" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#6366f1" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.18)" vertical={false} />
                <XAxis
                  dataKey="day"
                  stroke="#94a3b8"
                  fontSize={11}
                  axisLine={false}
                  tickLine={false}
                  tickMargin={8}
                />
                <YAxis
                  yAxisId="vol"
                  width={62}
                  stroke="#94a3b8"
                  fontSize={11}
                  axisLine={false}
                  tickLine={false}
                  tickMargin={6}
                  tickFormatter={formatCompactInr}
                />
                <YAxis
                  yAxisId="rev"
                  orientation="right"
                  width={54}
                  stroke="#10b981"
                  fontSize={11}
                  axisLine={false}
                  tickLine={false}
                  tickMargin={6}
                  tickFormatter={(val: number) =>
                    hasLiveSeries ? formatCompactUsdt(val) : formatCompactInr(val)
                  }
                />
                <Tooltip content={<LiquidityTooltip isLive={hasLiveSeries} />} />
                <Area
                  yAxisId="vol"
                  type="monotone"
                  dataKey="volumeNum"
                  stroke="#6366f1"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#volGrad)"
                  activeDot={{ r: 5, strokeWidth: 2 }}
                />
                <Area
                  yAxisId="rev"
                  type="monotone"
                  dataKey="revenueNum"
                  stroke="#10b981"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#revGrad)"
                  activeDot={{ r: 4, strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Live Recent P2P Escrow Orders */}
      <div className="p-5 sm:p-6 rounded-2xl bg-nx-card border border-nx-border shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-nx-text flex items-center gap-2">
              <Clock className="w-5 h-5 text-blue-500 shrink-0" />
              <span>Recent Live Escrow Orders</span>
            </h2>
            <p className="text-xs text-nx-muted">Latest P2P database orders from PostgreSQL (`GET /admin/orders`)</p>
          </div>
          <Link
            to="/admin/orders"
            className="text-xs font-bold text-nx-accent hover:underline flex items-center gap-1 shrink-0 self-start sm:self-auto"
          >
            <span>Open Full Escrow Book</span>
            <ChevronRight className="w-4 h-4" />
          </Link>
        </div>

        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr className="border-b border-nx-border text-nx-muted font-bold uppercase text-[10px] tracking-wider">
                <th scope="col" className="pb-3 pl-2">Order ID</th>
                <th scope="col" className="pb-3">Side</th>
                <th scope="col" className="pb-3">Customer</th>
                <th scope="col" className="pb-3">Merchant</th>
                <th scope="col" className="pb-3">Amount</th>
                <th scope="col" className="pb-3">Status</th>
                <th scope="col" className="pb-3 text-right pr-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nx-border font-medium">
              {ordersQ.isPending ? (
                Array.from({ length: 3 }).map((_, idx) => (
                  <tr key={idx}>
                    <td colSpan={7} className="py-3">
                      <Skeleton className="h-8 rounded-xl" />
                    </td>
                  </tr>
                ))
              ) : recentOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-nx-muted">
                    No P2P orders recorded in the live database yet.
                  </td>
                </tr>
              ) : (
                recentOrders.map((o) => (
                  <tr key={o.orderId} className="hover:bg-nx-surface/40 transition-colors">
                    <td className="py-3 pl-2 font-mono font-bold text-nx-text">
                      {o.orderId.slice(0, 12)}…
                      <span className="text-[10px] text-nx-muted block font-normal">
                        {new Date(o.createdAt).toLocaleString('en-IN')}
                      </span>
                    </td>
                    <td className="py-3">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-md text-[10px] font-black',
                          o.side === 'BUY' ? 'bg-amber-500/15 text-amber-500' : 'bg-sky-500/15 text-sky-500',
                        )}
                      >
                        {o.side}
                      </span>
                    </td>
                    <td className="py-3 font-bold text-nx-text">{o.buyerName ?? o.customerId.slice(0, 10)}</td>
                    <td className="py-3 text-nx-muted">{o.merchantName ?? o.merchantUserId ?? 'Unassigned'}</td>
                    <td className="py-3 font-mono">
                      <span className="font-bold text-nx-text">₹{grp2(o.inrAmount)}</span>
                      <span className="text-[11px] text-nx-mint block">{dp2(o.usdtAmount)} USDT</span>
                    </td>
                    <td className="py-3">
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
                    <td className="py-3 text-right pr-2">
                      <Link
                        to={`/admin/orders/${o.orderId}`}
                        className="px-3 py-1.5 rounded-xl bg-nx-surface border border-nx-border hover:opacity-80 text-nx-text font-bold text-[11px] inline-block"
                      >
                        Inspect
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
