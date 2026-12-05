import { useQuery } from '@tanstack/react-query'
import { BackButton } from '@/components/ui/BackButton'
import { useLanguage } from '@/lib/language'
import { TrendingUp, Percent, ShieldCheck, Info } from 'lucide-react'
import { fetchMerchantStats } from './merchant-orders-adapter'
import { dp2, grp2 } from '../customer/wallet-adapter'

/**
 * What this desk settled, from the engine (PRD §5.1).
 *
 * There is no commission figure here, and that is the point. The merchant's
 * margin is their own spread, realised in rupees outside the system (PRD
 * §6.4) — the platform never sees those rupees and cannot report them. On a
 * buy the merchant *pays* the platform a fee, so the fee line reads as paid,
 * not earned. The previous screen showed a "1.50% commission" and a tier
 * nothing computes, and converted USDT to rupees by multiplying by a
 * hardcoded 91.5 in JavaScript. Every figure below is a server string.
 */
export function MerchantEarnings() {
  const { t } = useLanguage()
  const q = useQuery({
    queryKey: ['merchant', 'stats'],
    queryFn: fetchMerchantStats,
  })
  const stats = q.data

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      {/* Top Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/merchant/dashboard" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              {t('merchantEarnings.title')}
            </h1>
            <p className="text-[11px] text-slate-500">{t('merchantEarnings.subtitle')}</p>
          </div>
        </div>
      </div>

      {q.isError && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-semibold">
          The engine read failed. These figures come from the ledger, so nothing
          is shown rather than an estimate.
        </div>
      )}

      {/* Hero Overview Card */}
      <div className="rounded-3xl bg-gradient-to-tr from-amber-500/20 via-emerald-500/15 to-blue-500/10 border border-emerald-500/30 p-5 space-y-4 shadow-xl">
        <div className="flex justify-between items-center text-xs">
          <span className="font-bold text-slate-700 dark:text-slate-300">Total Settled Volume</span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
            Completed trades only
          </span>
        </div>

        <div>
          <span className="text-3xl sm:text-4xl font-black text-slate-900 dark:text-white font-mono block">
            {dp2(stats?.settledUsdt ?? '0')} USDT
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
            ₹{grp2(stats?.settledInr ?? '0')} settled through this desk
          </span>
        </div>

        {/* 2 Stats Split */}
        <div className="grid grid-cols-2 gap-2 pt-2 text-xs">
          <div className="p-3 rounded-2xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-0.5">
            <span className="text-slate-400 text-[10px] block uppercase font-bold">Settled Today</span>
            <span className="font-mono font-black text-emerald-600 dark:text-emerald-400 text-sm">
              {dp2(stats?.todaySettledUsdt ?? '0')} USDT
            </span>
            <span className="text-[10px] text-slate-400 block font-mono">
              ₹{grp2(stats?.todaySettledInr ?? '0')}
            </span>
          </div>

          <div className="p-3 rounded-2xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-0.5">
            <span className="text-slate-400 text-[10px] block uppercase font-bold">Platform Fee</span>
            <span className="font-mono font-black text-slate-900 dark:text-white text-sm">
              {dp2(stats?.platformFeesPaidUsdt ?? '0')} USDT
            </span>
            <span className="text-[10px] text-slate-400 block">
              paid to the platform
            </span>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {stats?.completedTrades ?? 0} completed trades
        </p>
      </div>

      {/* Where a desk's margin actually comes from */}
      <div className="p-4 rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-2xs space-y-3">
        <div className="flex items-center gap-2">
          <Info className="w-5 h-5 text-blue-500" />
          <div>
            <h2 className="text-xs font-black text-slate-900 dark:text-white">Where your margin comes from</h2>
            <p className="text-[10px] text-slate-400">
              The rupee legs settle bank to bank, outside the platform
            </p>
          </div>
        </div>

        <div className="space-y-2 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-start gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <span className="text-slate-600 dark:text-slate-300">
              Your spread is realised in the rupees you send or receive directly.
              The platform never holds those rupees, so it cannot show them here.
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-start gap-2">
            <Percent className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span className="text-slate-600 dark:text-slate-300">
              The platform fee above is the USDT taken inside each settlement
              journal. On a buy it is debited from your available balance.
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
            <span className="text-slate-600 dark:text-slate-300">
              Every figure on this screen is summed by the ledger. Nothing here
              is estimated or converted in your browser.
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
