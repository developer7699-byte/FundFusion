import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp, ArrowUpRight, ArrowDownLeft } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { fetchWallet, dp2 } from './wallet-adapter'

const WALLET_ACTIONS = [
  {
    label: 'Deposit',
    to: '/customer/wallet/deposit',
    icon: ArrowDown,
    style: 'bg-[#f7a83b] text-slate-950 shadow-sm shadow-amber-400/35',
  },
  {
    label: 'Withdraw',
    to: '/customer/wallet/withdraw',
    icon: ArrowUp,
    style:
      'bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white border border-slate-200/80 dark:border-slate-700/80',
  },
  {
    label: 'Send',
    to: '/customer/wallet/send',
    icon: ArrowUpRight,
    style:
      'bg-amber-50 dark:bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-amber-200/80 dark:border-[#f7a83b]/30',
  },
  {
    label: 'Receive',
    to: '/customer/wallet/receive',
    icon: ArrowDownLeft,
    style:
      'bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white border border-slate-200/80 dark:border-slate-700/80',
  },
] as const

function formatLedgerDate(value?: string) {
  if (!value) return 'Recent'
  const dt = new Date(value)
  if (Number.isNaN(dt.getTime())) return value
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function AssetCoinLogo({ symbol }: { symbol: string }) {
  const key = symbol.toUpperCase()

  if (key === 'USDT') {
    return (
      <div className="relative w-9 h-9 rounded-full bg-gradient-to-br from-[#ffd166] via-[#f7a83b] to-[#d97706] p-[1.5px] shadow-[0_3px_10px_rgba(247,168,59,0.35)] shrink-0">
        <div className="w-full h-full rounded-full bg-gradient-to-b from-[#f9b84a] to-[#e5921c] flex items-center justify-center relative overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/35 to-transparent pointer-events-none" />
          {/* Authentic Tether ₮ Vector Emblem */}
          <svg viewBox="0 0 24 24" className="w-5 h-5 text-slate-950 relative z-10 fill-current">
            <path d="M13.5 10.12V7.8h4.9V5H5.6v2.8h4.9v2.32C6.8 10.35 4.2 11.2 4.2 12.22c0 1.03 2.6 1.88 6.3 2.1V19.5h3v-5.18c3.7-.22 6.3-1.07 6.3-2.1 0-1.02-2.6-1.87-6.3-2.1zm-1.5 3.45c-3.2 0-5.4-.58-5.4-1.2 0-.55 1.8-1.05 4.3-1.18v1.6c.35.03.72.05 1.1.05s.75-.02 1.1-.05v-1.6c2.5.13 4.3.63 4.3 1.18 0 .62-2.2 1.2-5.4 1.2z" />
          </svg>
        </div>
      </div>
    )
  }

  return (
    <div className="w-9 h-9 rounded-full bg-gradient-to-br from-amber-200 via-[#f7a83b] to-amber-600 p-[1.5px] shadow-xs shrink-0">
      <div className="w-full h-full rounded-full bg-amber-50 dark:bg-slate-900 flex items-center justify-center font-black text-[11px] text-amber-900 dark:text-[#f7a83b]">
        {key === 'BTC' ? '₿' : key === 'ETH' ? 'Ξ' : key.slice(0, 3)}
      </div>
    </div>
  )
}

export function WalletHome() {
  const q = useQuery({
    queryKey: ['wallet'],
    queryFn: () => fetchWallet(),
    retry: false,
  })

  if (q.isLoading) return <Skeleton className="h-40 rounded-3xl" />
  if (q.error) return <p className="text-rose-500 font-bold p-4">{q.error.message}</p>
  const d = q.data!

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-2">
      {/* Top Header with Back to Dashboard / Previous Page */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <BackButton fallback="/customer/dashboard" />
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white truncate">
              My Wallet Vault
            </h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Ledger & Escrow Assets
            </p>
          </div>
        </div>

        <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-[#f7a83b]/20 text-amber-900 dark:text-[#f7a83b] border border-[#f7a83b]/40 font-mono shrink-0 whitespace-nowrap">
          {d.usdtInrRate ? `1 USDT ≈ ₹${d.usdtInrRate}` : 'USDT'}
        </span>
      </div>

      {/* Main Total Balance Card (White & Honey-Yellow Theme) */}
      <div className="rounded-[24px] sm:rounded-[28px] bg-gradient-to-br from-[#fff9eb] via-[#ffefc7] to-[#fde09b] dark:from-[#171624] dark:via-[#221c12] dark:to-[#131420] text-slate-950 dark:text-white p-5 sm:p-6 shadow-[0_10px_28px_-10px_rgba(247,168,59,0.32)] dark:shadow-xl border border-[#f7a83b]/55 dark:border-[#f7a83b]/35 relative overflow-hidden">
        <div className="absolute -top-8 -right-8 w-40 h-40 bg-[#f7a83b]/25 dark:bg-[#f7a83b]/15 rounded-full blur-2xl pointer-events-none" />

        <div className="relative z-10 space-y-3">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-700 dark:text-slate-400 font-semibold">
                Total Vault Balance
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-[#f7a83b] text-slate-950 shadow-2xs">
                ₮ BEP20
              </span>
            </div>
            <div className="text-3xl sm:text-4xl font-black font-mono tracking-tight mt-1 tabular-nums">
              {dp2(d.wallet.totalUsdt)} USDT
            </div>
            {d.wallet.inrEstimate && (
              <span className="text-xs text-amber-900 dark:text-[#f7a83b] font-mono font-bold">
                ≈ ₹{d.wallet.inrEstimate} INR
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-amber-900/15 dark:border-white/10 text-xs">
            <div>
              <span className="text-[10px] text-slate-600 dark:text-slate-400 block uppercase font-bold">
                Available to Spend
              </span>
              <span className="font-mono font-black text-slate-950 dark:text-[#f7a83b] tabular-nums">
                {dp2(d.wallet.availableUsdt)} USDT
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-600 dark:text-slate-400 block uppercase font-bold">
                Locked in Escrow
              </span>
              <span className="font-mono font-black text-amber-900 dark:text-amber-200 tabular-nums">
                {dp2(d.wallet.lockedUsdt)} USDT
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 4 Wallet Quick Actions */}
      <div className="grid grid-cols-4 gap-2 pt-1 text-center">
        {WALLET_ACTIONS.map((btn) => {
          const Icon = btn.icon
          return (
            <Link
              key={btn.label}
              to={btn.to}
              className="flex flex-col items-center gap-1.5 group cursor-pointer"
            >
              <div
                className={cn(
                  'w-12 h-12 rounded-2xl flex items-center justify-center shadow-xs group-hover:scale-105 active:scale-95 transition-all',
                  btn.style
                )}
              >
                <Icon className="w-5 h-5 stroke-[2.3]" />
              </div>
              <span className="text-[11px] sm:text-xs font-bold text-slate-700 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-white transition-colors">
                {btn.label}
              </span>
            </Link>
          )
        })}
      </div>

      {/* Assets Breakdown */}
      <div className="rounded-[24px] sm:rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 p-4 space-y-3 shadow-xs">
        <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
          Asset Balances
        </h3>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {d.assets.map((asset) => (
            <div key={asset.symbol} className="py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <AssetCoinLogo symbol={asset.symbol} />
                <div className="min-w-0">
                  <span className="text-xs font-black text-slate-900 dark:text-white block truncate">
                    {asset.symbol}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono">
                    Avail: {dp2(asset.available)}
                  </span>
                </div>
              </div>

              <div className="text-right shrink-0">
                <span className="text-xs font-black font-mono text-slate-900 dark:text-white block tabular-nums">
                  {dp2(asset.total)} {asset.symbol}
                </span>
                <span className="text-[10px] text-amber-700 dark:text-[#f7a83b] font-semibold font-mono">
                  {dp2(asset.locked) !== '0.00' ? `Locked: ${dp2(asset.locked)}` : 'Available'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Recent Activity */}
      <div className="rounded-[24px] sm:rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 p-4 space-y-3 shadow-xs">
        <div className="flex items-center justify-between">
          <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
            Recent Ledger History
          </h3>
          <Link
            to="/customer/transactions"
            className="text-[11px] font-bold text-amber-700 dark:text-[#f7a83b] hover:underline"
          >
            All Activity →
          </Link>
        </div>

        {d.activity.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-4">
            No recent ledger activity yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {d.activity.slice(0, 5).map((row) => (
              <Link
                key={row.id}
                to={`/customer/transactions/${row.id}`}
                className="py-2.5 flex items-center justify-between gap-2 group cursor-pointer hover:bg-amber-50/50 dark:hover:bg-slate-800/40 rounded-xl px-1.5 transition-colors"
              >
                <div className="min-w-0">
                  <span className="text-xs font-black text-slate-900 dark:text-white block group-hover:text-[#f7a83b] transition-colors truncate">
                    {row.type}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {formatLedgerDate(row.createdAt)}
                  </span>
                </div>

                <div className="text-right shrink-0">
                  <span className="text-xs font-black font-mono text-slate-900 dark:text-white block tabular-nums">
                    {dp2(row.amount)} {row.assetSymbol}
                  </span>
                  <span className="text-[9px] font-extrabold px-1.5 py-0.2 rounded-full bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/30">
                    {row.status}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
