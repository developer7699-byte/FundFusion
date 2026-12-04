import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  Store,
  ShieldCheck,
  TrendingUp,
  ArrowDown,
  ArrowUp,
  Lock,
  History,
  ChevronRight,
  Building2,
  Sliders,
  Bell,
  UserCheck,
  Eye,
  EyeOff,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/lib/language'
import { dp2, grp2, fetchWallet } from '@/features/customer/wallet-adapter'
import { fetchOrders, type OrderDetail } from '@/features/customer/orders-adapter'
import { isTerminal } from '@/features/customer/order-actions'
import { fetchMerchantFeed, fetchDesk } from './merchant-orders-adapter'
import { merchantAction } from './merchant-actions'

// Unbacked by v1 this slice (no engine surface): a merchant's rating, completion
// rate and period earnings (today volume / net fee). The engine does not expose
// them, and money can never be summed client-side without a decimal library
// (PRD §5.1). The dashboard renders them as "—" rather than inventing figures.
// See questions/ round int-merchant-dashboard-2026-12-03.
const NA = '—'

export function MerchantHome() {
  const { t } = useLanguage()
  const [isBalanceVisible, setIsBalanceVisible] = useState(true)

  const wallet = useQuery({ queryKey: ['wallet'], queryFn: fetchWallet })
  const feed = useQuery({
    queryKey: ['merchant-feed'],
    queryFn: fetchMerchantFeed,
    refetchInterval: 4000,
  })
  const orders = useQuery({
    queryKey: ['merchant-orders'],
    queryFn: fetchOrders,
    refetchInterval: 4000,
  })
  const desk = useQuery({ queryKey: ['merchant-desk'], queryFn: fetchDesk })

  const snap = wallet.data
  const feedOrders = feed.data ?? []
  const mine = (orders.data ?? []).filter((o) => o.role === 'MERCHANT')

  // Orders needing the merchant now, engine vocabulary, both sides: BUY → confirm
  // receipt; SELL → submit the UTR (SELL went live 2026-12-03).
  const actionRequired = mine.filter((o) => {
    const a = merchantAction(o)
    return a === 'CONFIRM_RECEIPT' || a === 'SUBMIT_UTR'
  })
  const activeCount = mine.filter((o) => !isTerminal(o.status)).length
  // Integer read from COMPLETED orders — not money, safe client-side.
  const settledTrades = mine.filter((o) => o.status === 'COMPLETED').length

  const deskName = desk.data?.deskName ?? (desk.isLoading ? '…' : 'Your Desk')
  const deskStatus = desk.data?.status ?? null
  const noDesk = !desk.isLoading && !desk.isError && desk.data == null

  const money = (s: string | undefined, suffix = ' USDT') =>
    s === undefined ? NA : isBalanceVisible ? `${dp2(s)}${suffix}` : '••••'

  return (
    <div className="space-y-3.5 sm:space-y-4 max-w-lg mx-auto w-full pb-3 relative">
      {/* 1. DESK IDENTITY & STATUS */}
      <div className="rounded-3xl bg-gradient-to-tr from-[#0a2316] via-[#0d3420] to-[#0a2316] text-white p-4.5 sm:p-5 shadow-xl border border-emerald-500/30 relative overflow-hidden space-y-3.5">
        <div className="absolute -top-12 -right-12 w-36 h-36 bg-emerald-500/20 rounded-full blur-2xl pointer-events-none" />
        <div className="flex items-start justify-between gap-3 relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 flex items-center justify-center font-bold shadow-md">
              <Store className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <h1 className="text-base font-black tracking-tight">{deskName}</h1>
                <span className="p-0.5 rounded-full bg-emerald-400 text-slate-950 text-[9px] font-bold">✓</span>
              </div>
              <p className="text-[11px] text-emerald-200/80 font-medium">
                {settledTrades} Settled Trades · Rating {NA}
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold flex items-center gap-1 backdrop-blur-sm shrink-0">
            <ShieldCheck className="w-3 h-3 text-emerald-400" />
            <span>Verified Desk</span>
          </span>
        </div>

        <div className="pt-1 flex items-center justify-between border-t border-emerald-500/20 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'w-2.5 h-2.5 rounded-full',
                deskStatus === 'ACTIVE' ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500',
              )}
            />
            <span className="font-bold text-[11px] text-emerald-100">
              {desk.isError
                ? 'Desk status unavailable'
                : noDesk
                  ? 'No desk yet'
                  : deskStatus
                    ? `Desk ${deskStatus}`
                    : 'Desk status unavailable'}
            </span>
          </div>
          {noDesk ? (
            <Link
              to="/merchant/profile"
              className="px-3 py-1 rounded-full text-[10px] font-black bg-emerald-400 text-slate-950 hover:bg-emerald-300"
            >
              Open Desk
            </Link>
          ) : null}
        </div>
      </div>

      {/* 2. LIQUIDITY VAULT */}
      <div className="w-full rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100/90 dark:border-slate-800/80 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="space-y-1">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold">Desk Liquidity Vault</span>
              <button
                type="button"
                onClick={() => setIsBalanceVisible(!isBalanceVisible)}
                className="p-0.5 rounded text-slate-400 hover:text-slate-600"
                aria-label="Toggle balance visibility"
              >
                {isBalanceVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              </button>
            </div>
            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded-full">
              Rate: ₹{snap?.usdtInrRate ? dp2(snap.usdtInrRate) : NA} / USDT
            </span>
          </div>

          <div className="flex items-baseline gap-2">
            <span className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white font-mono">
              {snap ? (isBalanceVisible ? `$${dp2(snap.wallet.totalUsdt)}` : '$••••••') : NA}
            </span>
            {snap?.wallet.inrEstimate && isBalanceVisible ? (
              <span className="text-xs text-slate-400 font-medium font-mono">
                (≈ ₹{grp2(snap.wallet.inrEstimate)})
              </span>
            ) : null}
          </div>
          {wallet.isError ? (
            <p className="text-[11px] text-rose-500">Failed: could not load the desk balance.</p>
          ) : null}

          {/* Available / Locked escrow (BUY) / Bond collateral (SELL) — three
              buckets side by side, never summed (no decimal lib on web). */}
          <div className="grid grid-cols-3 gap-2 pt-2 text-[11px]">
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
              <span className="text-slate-400 block text-[10px]">{t('merchantDash.availableToTrade')}</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {money(snap?.wallet.availableUsdt)}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-500/5 border border-amber-500/15">
              <span className="text-amber-500 block text-[10px] flex items-center gap-1">
                <Lock className="w-2.5 h-2.5" />
                {t('merchantDash.lockedEscrow')}
              </span>
              <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                {money(snap?.wallet.lockedUsdt)}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-sky-500/5 border border-sky-500/15">
              <span className="text-sky-500 block text-[10px] flex items-center gap-1">
                <ShieldCheck className="w-2.5 h-2.5" />
                Bond
              </span>
              <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                {money(snap?.wallet.bondedUsdt)}
              </span>
            </div>
          </div>
        </div>

        {/* Deposit / Withdraw open the real wallet flow (INT-3a/INT-3b) */}
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <Link
            to="/merchant/wallet"
            className="h-12 px-2.5 rounded-2xl bg-[#22c55e] hover:bg-[#16a34a] text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm shadow-emerald-500/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
          >
            <span>{t('merchantDash.deposit')}</span>
            <ArrowDown className="w-4 h-4 stroke-[2.5] shrink-0" />
          </Link>
          <Link
            to="/merchant/wallet"
            className="h-12 px-2.5 rounded-2xl bg-[#0c2417] dark:bg-[#10291e] hover:bg-[#133321] text-emerald-100 dark:text-emerald-300 font-black text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer border border-emerald-900/30 whitespace-nowrap"
          >
            <span>{t('merchantDash.withdraw')}</span>
            <ArrowUp className="w-4 h-4 stroke-[2.5] shrink-0" />
          </Link>
        </div>
      </div>

      {/* 3. PERFORMANCE STATS — 2×2 frozen grid; unbacked values render — */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 shadow-2xs space-y-1">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            {t('merchantDash.todayVolume')}
          </span>
          <p className="text-base font-black text-slate-400 font-mono tracking-tight">{NA}</p>
          <span className="text-[10px] text-slate-400 block font-medium">Not tracked in v1</span>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 shadow-2xs space-y-1">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            {t('merchantDash.todayNetFee')}
          </span>
          <p className="text-base font-black text-slate-400 font-mono tracking-tight">{NA}</p>
          <span className="text-[10px] text-slate-400 block font-medium">Not tracked in v1</span>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 shadow-2xs space-y-1">
          <span className="text-[10px] font-black uppercase tracking-wider text-amber-500">
            {t('merchantDash.activeEscrows')}
          </span>
          <p className="text-base font-black text-slate-900 dark:text-white font-mono tracking-tight">
            {activeCount} {t('merchantDash.orders')}
          </p>
          <span className="text-[10px] text-amber-600 dark:text-amber-400 block font-mono">
            {money(snap?.wallet.lockedUsdt, '')} locked · {money(snap?.wallet.bondedUsdt, '')} bond
          </span>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 shadow-2xs space-y-1">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            {t('merchantDash.completion')}
          </span>
          <p className="text-base font-black text-slate-400 font-mono tracking-tight">{NA}</p>
          <span className="text-[10px] text-slate-400 block font-medium">Not tracked in v1</span>
        </div>
      </div>

      {/* 4. QUICK ACTIONS */}
      <div className="grid grid-cols-4 gap-2 py-1">
        {[
          { label: t('merchantQuick.available'), icon: Store, to: '/merchant/available-orders', badge: `${feedOrders.length}` },
          { label: t('merchantQuick.escrows'), icon: Lock, to: '/merchant/active-orders', badge: activeCount > 0 ? `${activeCount}` : undefined },
          { label: t('merchantQuick.allOrders'), icon: History, to: '/merchant/orders' },
          { label: t('merchantQuick.earnings'), icon: TrendingUp, to: '/merchant/earnings' },
          { label: t('merchantQuick.banks'), icon: Building2, to: '/merchant/payment-methods' },
          { label: t('merchantQuick.limits'), icon: Sliders, to: '/merchant/settings' },
          { label: t('merchantQuick.alerts'), icon: Bell, to: '/merchant/notifications' },
          { label: t('merchantQuick.profile'), icon: UserCheck, to: '/merchant/profile' },
        ].map((item) => (
          <Link
            key={item.label}
            to={item.to}
            className="flex flex-col items-center justify-start group cursor-pointer text-center relative p-1"
          >
            <div className="relative mb-1">
              {item.badge && (
                <span className="absolute -top-1 -right-1 text-[8px] font-black px-1.5 py-0.2 rounded-full bg-emerald-500 text-white shadow-xs z-10">
                  {item.badge}
                </span>
              )}
              <div className="w-12 h-12 rounded-2xl flex items-center justify-center transition-all bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 group-hover:bg-slate-100 dark:group-hover:bg-slate-700 group-hover:scale-105 border border-slate-200/50 dark:border-slate-700/60 shadow-xs">
                <item.icon className="w-5 h-5 group-hover:text-emerald-500 transition-colors" />
              </div>
            </div>
            <span className="text-[10px] font-bold text-slate-700 dark:text-slate-300 truncate max-w-[72px]">
              {item.label}
            </span>
          </Link>
        ))}
      </div>

      {/* 5. ACTION REQUIRED (live orders needing the merchant) */}
      {orders.isError ? (
        <p className="text-[11px] text-rose-500 px-1">Failed: could not load your orders.</p>
      ) : actionRequired.length > 0 ? (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-black uppercase tracking-wider text-rose-500 dark:text-rose-400 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
              Action Required
            </h2>
            <span className="text-[10px] font-mono text-slate-400 font-bold">{actionRequired.length} Pending</span>
          </div>
          <div className="space-y-2">
            {actionRequired.map((order) => (
              <ActionCard key={order.orderId} order={order} />
            ))}
          </div>
        </div>
      ) : null}

      {/* 6. LIVE CUSTOMER ORDER BOOK */}
      <div className="space-y-2 pt-1">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Live Customer Orders
          </h2>
          <Link
            to="/merchant/available-orders"
            className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-0.5"
          >
            <span>View All ({feedOrders.length})</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="space-y-2">
          {feed.isError ? (
            <div className="p-6 text-center rounded-2xl bg-rose-500/5 border border-rose-500/20">
              <p className="text-[11px] text-rose-500">
                Failed: could not load the order feed. A desk and collateral are required to receive orders.
              </p>
            </div>
          ) : feedOrders.length === 0 ? (
            <div className="p-6 text-center rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-800">
              <p className="text-[11px] text-slate-500">New customer orders appear here automatically.</p>
            </div>
          ) : (
            feedOrders.slice(0, 3).map((order) => (
              <div
                key={order.orderId}
                className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-2xs hover:border-emerald-500/40 transition-all space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-extrabold text-xs text-slate-900 dark:text-white block">
                      {order.side === 'BUY' ? 'Customer buying USDT' : 'Customer selling USDT'}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">Order #{order.orderId}</span>
                  </div>
                  <div className="text-right">
                    <span className="font-mono font-black text-sm text-slate-900 dark:text-white block">
                      ₹{grp2(order.inrAmount)}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono">{dp2(order.usdtAmount)} USDT</span>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800/60 text-xs">
                  <span className="text-[10px] font-bold text-slate-400">
                    Escrow lock {dp2(order.obligationUsdt)} USDT
                  </span>
                  <Link
                    to="/merchant/available-orders"
                    className="py-1.5 px-3.5 rounded-xl bg-[#0a2316] dark:bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-xs active:scale-95 transition-all cursor-pointer"
                  >
                    Accept Order
                  </Link>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

function ActionCard({ order }: { order: OrderDetail }) {
  const action = merchantAction(order)
  const label = action === 'CONFIRM_RECEIPT' ? 'Verify & Release' : 'Submit UTR'
  return (
    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border-2 border-emerald-500/40 shadow-md space-y-2.5">
      <div className="flex justify-between items-start">
        <div>
          <span className="text-[10px] font-mono font-bold text-slate-400 block">Order #{order.orderId}</span>
          <span className="text-sm font-black text-slate-900 dark:text-white font-mono">
            ₹{grp2(order.inrAmount)}
          </span>
          <span className="text-xs text-slate-500 font-mono pl-1.5">({dp2(order.usdtAmount)} USDT)</span>
        </div>
        <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
          {order.status}
        </span>
      </div>
      <Link
        to={`/merchant/orders/${order.orderId}`}
        className="block w-full py-2 px-3 rounded-xl bg-[#22c55e] hover:bg-[#16a34a] text-white text-xs font-black shadow-xs cursor-pointer active:scale-95 transition-all text-center"
      >
        {label}
      </Link>
    </div>
  )
}
