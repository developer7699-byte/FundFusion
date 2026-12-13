import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  Wallet,
  ArrowDown,
  ArrowUp,
  Lock,
  Building2,
  ChevronRight,
  Sparkles,
  Receipt,
  ShieldCheck,
  CheckCircle2,
} from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { dp2, fetchWallet, grp2 } from '@/features/customer/wallet-adapter'
import { fetchPaymentMethods, methodDetails } from '@/features/customer/payment-methods-adapter'
import { DepositLiquidityModal, WithdrawPayoutModal } from './components/MerchantModals'
import { useLanguage } from '@/lib/language'
import { ToastNotification } from '@/components/ui/ToastNotification'

function formatVaultDate(raw: string): string {
  if (!raw || raw === '—') return '—'
  const ts = Date.parse(raw)
  if (Number.isNaN(ts)) return raw
  return new Date(ts).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function MerchantWallet({ mode = 'wallet' }: { mode?: 'wallet' | 'settlements' | 'withdrawals' }) {
  const { t } = useLanguage()
  const { data: snap, isError: walletError } = useQuery({ queryKey: ['wallet'], queryFn: fetchWallet })
  // The vault ledger is the user's own wallet activity from v1 (fetchWallet
  // already returns it), newest-first; no mock list, no client-side money math.
  const allLedger = snap?.activity ?? []
  const ledger =
    mode === 'settlements'
      ? allLedger.filter((item) => /ESCROW|RELEASE|P2P|SETTLE/i.test(item.type))
      : mode === 'withdrawals'
        ? allLedger.filter((item) => /WITHDRAW/i.test(item.type))
        : allLedger
  const { data: accounts = [] } = useQuery({
    queryKey: ['payment-methods'],
    queryFn: fetchPaymentMethods,
  })
  const [isDepositOpen, setIsDepositOpen] = useState(false)
  const [isWithdrawOpen, setIsWithdrawOpen] = useState(false)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const defaultBank = accounts.find((a) => a.isDefault) || accounts[0]

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4 relative">
      {/* Toast Notification */}
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Top Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/merchant/dashboard" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              {mode === 'settlements'
                ? 'Fiat Settlements & Bank Rails'
                : mode === 'withdrawals'
                  ? 'On-Chain USDT Withdrawals'
                  : t('merchantWallet.title')}
            </h1>
            <p className="text-[11px] text-slate-500">
              {mode === 'settlements'
                ? 'Default payout bank & P2P escrow settlement ledger'
                : mode === 'withdrawals'
                  ? 'Available USDT balance & outbound withdrawal movements'
                  : t('merchantWallet.subtitle')}
            </p>
          </div>
        </div>
      </div>

      {/* Liquidity Vault Card */}
      <div className="rounded-3xl bg-gradient-to-br from-[#fff9eb] via-[#ffefc7] to-[#fde09b] text-slate-950 dark:from-[#171624] dark:via-[#221c12] dark:to-[#131420] dark:text-white p-5 shadow-md dark:shadow-xl border border-[#f7a83b]/55 dark:border-[#f7a83b]/35 relative overflow-hidden space-y-4">
        <div className="space-y-1">
          <div className="flex justify-between items-center text-xs text-amber-900/80 dark:text-amber-200 font-semibold">
            <span>Total Desk Balance</span>
            <span className="font-mono font-bold bg-white/75 dark:bg-[#f7a83b]/20 text-amber-900 dark:text-[#f7a83b] border border-[#f7a83b]/35 px-2.5 py-0.5 rounded-full">
              Rate: ₹{snap?.usdtInrRate ? dp2(snap.usdtInrRate) : '—'}
            </span>
          </div>

          <div className="flex items-baseline gap-2">
            <span className="text-3xl sm:text-4xl font-extrabold tracking-tight font-mono">
              {snap ? `$${dp2(snap.wallet.totalUsdt)}` : '—'}
            </span>
            <span className="text-xs text-amber-900/75 dark:text-amber-200/80 font-mono font-semibold">
              {snap?.wallet.inrEstimate ? `(≈ ₹${grp2(snap.wallet.inrEstimate)})` : null}
            </span>
          </div>
          {walletError ? (
            <p className="text-[11px] text-rose-600 dark:text-rose-300 font-semibold">Failed: could not load balance</p>
          ) : null}
        </div>

        {/* Split Details — available, locked escrow (BUY) and bond collateral
            (SELL); three buckets, shown side by side, never summed client-side. */}
        <div className="grid grid-cols-3 gap-2 text-[11px]">
          <div className="p-3 rounded-2xl bg-white/75 dark:bg-white/10 border border-[#f7a83b]/30 dark:border-white/10 space-y-0.5 shadow-2xs">
            <span className="text-amber-900/75 dark:text-amber-200 text-[10px] font-semibold block">Available</span>
            <span className="font-mono font-bold text-sm text-slate-950 dark:text-white">
              {snap ? `${dp2(snap.wallet.availableUsdt)} USDT` : '—'}
            </span>
          </div>

          <div className="p-3 rounded-2xl bg-amber-500/15 dark:bg-amber-500/20 border border-amber-500/35 dark:border-amber-500/30 space-y-0.5">
            <span className="text-amber-800 dark:text-amber-200 text-[10px] font-semibold block flex items-center gap-1">
              <Lock className="w-2.5 h-2.5" /> Locked
            </span>
            <span className="font-mono font-bold text-sm text-amber-900 dark:text-amber-300">
              {snap ? `${dp2(snap.wallet.lockedUsdt)} USDT` : '—'}
            </span>
          </div>

          <div className="p-3 rounded-2xl bg-sky-500/10 dark:bg-sky-500/20 border border-sky-500/25 dark:border-sky-500/30 space-y-0.5">
            <span className="text-sky-700 dark:text-sky-200 text-[10px] font-semibold block flex items-center gap-1">
              <ShieldCheck className="w-2.5 h-2.5" /> Bond
            </span>
            <span className="font-mono font-bold text-sm text-sky-800 dark:text-sky-300">
              {snap ? `${dp2(snap.wallet.bondedUsdt)} USDT` : '—'}
            </span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => setIsDepositOpen(true)}
            className="h-12 px-2.5 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 shadow-md shadow-amber-500/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
          >
            <span>{t('merchantDash.deposit')}</span>
            <ArrowDown className="w-4 h-4 stroke-[2.5] shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => setIsWithdrawOpen(true)}
            className="h-12 px-2.5 rounded-2xl bg-slate-900 dark:bg-white/15 hover:bg-slate-800 dark:hover:bg-white/25 text-white font-black text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer border border-slate-900/10 dark:border-white/20 whitespace-nowrap"
          >
            <span>{t('merchantDash.withdraw')}</span>
            <ArrowUp className="w-4 h-4 stroke-[2.5] shrink-0" />
          </button>
        </div>
      </div>

      {/* Primary Settlement Bank Card */}
      {defaultBank && (
        <div className="p-4 rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 hover:border-[#f7a83b]/40 transition-colors shadow-2xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/30 flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-slate-900 dark:text-white truncate">{defaultBank.label}</span>
                <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] shrink-0">
                  Default
                </span>
              </div>
              <p className="text-[10px] text-slate-400 font-mono truncate">{methodDetails(defaultBank)}</p>
            </div>
          </div>

          <Link
            to="/merchant/payment-methods"
            className="text-xs font-bold text-amber-700 dark:text-[#f7a83b] hover:underline shrink-0"
          >
            Manage
          </Link>
        </div>
      )}

      {/* Ledger History */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {mode === 'settlements'
              ? 'Escrow & Settlement Movements'
              : mode === 'withdrawals'
                ? 'Withdrawal Movements'
                : 'Vault Ledger & Settlements'}
          </h2>
          {mode !== 'wallet' && (
            <Link to="/merchant/wallet" className="text-[11px] font-bold text-amber-700 dark:text-[#f7a83b] hover:underline">
              All Vault Activity →
            </Link>
          )}
        </div>

        <div className="space-y-2">
          {ledger.length === 0 ? (
            <div className="p-6 text-center rounded-3xl bg-white dark:bg-[#111827] border border-dashed border-slate-200 dark:border-slate-800 space-y-1.5 shadow-2xs">
              <Receipt className="w-6 h-6 text-slate-400 mx-auto" />
              <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No vault movements yet</p>
              <p className="text-[11px] text-slate-400">Deposits, escrow locks, and settlements appear here.</p>
            </div>
          ) : (
            ledger.map((item) => {
              const isIn = /DEPOSIT|CREDIT|RELEASE/i.test(item.type)
              return (
                <div
                  key={item.id}
                  className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-2xs flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200/60 dark:border-slate-700/60 flex items-center justify-center text-amber-700 dark:text-[#f7a83b] shrink-0">
                      {isIn ? <ArrowDown className="w-4 h-4" /> : <ArrowUp className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-slate-900 dark:text-white block truncate">
                        {item.type.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono block">
                        {formatVaultDate(item.createdAt)}
                      </span>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="font-mono font-black text-xs block text-slate-900 dark:text-white">
                      {dp2(item.amount)} {item.assetSymbol}
                    </span>
                    <span className="inline-block px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] uppercase">
                      {item.status}
                    </span>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      <DepositLiquidityModal
        isOpen={isDepositOpen}
        onClose={() => setIsDepositOpen(false)}
        onSuccess={showToast}
      />
      <WithdrawPayoutModal
        isOpen={isWithdrawOpen}
        onClose={() => setIsWithdrawOpen(false)}
        onSuccess={showToast}
      />
    </div>
  )
}

