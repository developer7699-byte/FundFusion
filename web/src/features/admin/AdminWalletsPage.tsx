import { Link, useLocation } from 'react-router-dom'
import {
  ShieldCheck,
  RefreshCw,
  Lock,
  // ExternalLink, // Demo BEP-20 vaults hidden
  // Copy,
  // Check,
  Smartphone,
  Wallet,
  TrendingUp,
  // Layers,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { UsdtLogo } from '@/components/brand/UsdtLogo'
// import { useAdminStore } from '@/lib/admin-store'
import { useAuth } from '@/lib/auth'
// import { DemoBadge } from '@/components/ui/DemoBadge'
import { Skeleton } from '@/components/ui/skeleton'
import { AnimatedBalance } from '@/components/ui/AnimatedBalance'
// import { ToastNotification } from '@/components/ui/ToastNotification'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/lib/language'
import { useBalanceRefresh } from '@/lib/useBalanceRefresh'
import { dp2, grp2 } from '../customer/wallet-adapter'
import { fetchAdminRechargeBalance, fetchOverview } from './admin-adapter'
import { AdminWithdrawalsSection } from './AdminWithdrawalsSection'
import { AdminPageHeader } from './AdminUi'

export function AdminWallets() {
  const { t } = useLanguage()
  const { pathname } = useLocation()
  const { user } = useAuth()
  const isSuperAdmin = !!user?.roles.includes('SUPER_ADMIN')
  const isWithdrawalsView = pathname.includes('/withdrawals')
  const isFinancialsView = pathname.includes('/financials')

  // const { settings, addAuditLog } = useAdminStore()
  // const baseUsdtRate = Number.isFinite(settings?.baseUsdtRate) ? settings.baseUsdtRate : 90
  const overview = useQuery({ queryKey: ['admin', 'overview'], queryFn: fetchOverview })
  const {
    isRefreshing: isUsdtRefreshing,
    refreshTick: usdtRefreshTick,
    justRefreshed: usdtJustRefreshed,
    triggerRefresh: triggerUsdtRefresh,
  } = useBalanceRefresh(() => overview.refetch(), overview.isFetching)
  const rechargeFloat = useQuery({
    queryKey: ['admin', 'recharge', 'balance'],
    queryFn: fetchAdminRechargeBalance,
    enabled: isSuperAdmin,
    retry: false,
  })
  const live = overview.data

  /* Demo custody preview state & static vaults commented out
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [isVerifyingReserves, setIsVerifyingReserves] = useState(false)
  const [lastAuditTimestamp, setLastAuditTimestamp] = useState('Demo preview')

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard?.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 2000)
  }

  const runReserveAudit = () => {
    setIsVerifyingReserves(true)
    setTimeout(() => {
      setIsVerifyingReserves(false)
      setLastAuditTimestamp('Checked locally')
      addAuditLog('PROOF_OF_RESERVES_CHECK', 'SOLVENCY', 'Demo proof-of-reserves preview triggered on BSC custody')
      showToast('Demo check completed (BEP-20 BSC Testnet).')
    }, 900)
  }

  // BEP-20 / BSC Testnet vault topology preview (spec §6.7)
  const demoVaults = [
    {
      id: 'cold-multisig',
      name: 'Cold Multi-Sig Vault',
      role: 'Long-term Liquidity Reserve',
      chain: 'BNB Smart Chain (BEP-20)',
      address: '0x000000000000000000000000000000000000dEaD',
      balanceUsdt: 50000.0,
      signers: 'Multi-Sig Hardware Keys (Demo)',
      type: 'COLD',
    },
    {
      id: 'hot-escrow',
      name: 'Hot Escrow & Sweep Vault',
      role: 'Automated P2P Deposit & Settlement Gas Float',
      chain: 'BNB Smart Chain (BEP-20 Testnet)',
      address: '0x71C889e2F1d46788B2c99aF0394A723eF1000000',
      balanceUsdt: 21620.0,
      signers: 'BSC Signer Service (Env Managed)',
      type: 'HOT',
    },
    {
      id: 'platform-revenue',
      name: 'Platform Fee Treasury Vault',
      role: 'Retained Platform Margins & Penalties',
      chain: 'BNB Smart Chain (BEP-20)',
      address: '0x992Bcd12E8a8b191c77F142A9e89d02E1B000000',
      balanceUsdt: 4820.0,
      signers: 'Treasury Multi-Sig (Demo)',
      type: 'REVENUE',
    },
  ]

  const totalVaultsUsdt = demoVaults.reduce((acc, v) => acc + v.balanceUsdt, 0)

  const fiatNodalAccounts = [
    { bank: 'HDFC Bank Ltd', accNo: '••••9102', role: 'P2P Reference Rail', balance: 2500000 },
    { bank: 'ICICI Bank Ltd', accNo: '••••3821', role: 'IMPS Settlement Pool', balance: 1800000 },
    { bank: 'Axis Bank Ltd', accNo: '••••1109', role: 'Backup Merchant Buffer', balance: 1250000 },
  ]
  */

  return (
    <div className="space-y-6">
      {/* {toastMessage && <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />} */}

      {/* Header */}
      <AdminPageHeader
        icon={<Wallet className="w-5 h-5" />}
        tone="emerald"
        title={
          isWithdrawalsView
            ? 'Withdrawal Review & Custody Ceilings'
            : isFinancialsView
              ? 'Platform Financials, Custody & Reserves'
              : 'System Vaults, Custody & Reserves'
        }
        subtitle={
          isWithdrawalsView
            ? 'Live manual review queue for queued BEP-20 withdrawals (PRD §8.4) alongside authoritative engine ledger totals.'
            : 'Authoritative engine ledger totals and live BEP-20 withdrawal review queue (PRD §8.4).'
        }
        right={
          <Link
            to="/admin/settings"
            className="flex-1 sm:flex-initial text-center rounded-xl border border-nx-border bg-nx-surface px-3.5 py-2 text-xs font-bold text-nx-text hover:opacity-85 whitespace-nowrap"
          >
            Gas & Sweep Bounds →
          </Link>
        }
      />

      {/* Prioritise Live Withdrawal Queue at top when on /admin/withdrawals */}
      {isWithdrawalsView && <AdminWithdrawalsSection />}

      {/* Live Ledger vs Demo Custody Banner */}
      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-500">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-bold text-sm text-emerald-500">BEP-20 Custody & Ledger Reconciliation</h3>
                <span className="rounded-full bg-nx-card px-2.5 py-0.5 text-[10px] font-mono font-bold text-nx-text border border-nx-border">
                  BNB Smart Chain (BSC)
                </span>
                {usdtJustRefreshed && !isUsdtRefreshing && (
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-500 border border-emerald-500/30 animate-balance-pop">
                    {t('admin.walletsSynced')}
                  </span>
                )}
              </div>
              <p className="text-xs text-nx-muted mt-0.5 font-mono flex flex-wrap items-center gap-x-1.5">
                <span>Live Escrow Locked:</span>
                <AnimatedBalance
                  value={live ? `${dp2(live.escrowLockedUsdt ?? '0')} USDT` : '—'}
                  isRefreshing={isUsdtRefreshing}
                  refreshTick={usdtRefreshTick}
                  skeletonClassName="h-[1.2em] w-20"
                  skeletonTone="neutral"
                />
                <span>· Live Bond Pool:</span>
                <AnimatedBalance
                  value={live ? `${dp2(live.bondedUsdt ?? '0')} USDT` : '—'}
                  isRefreshing={isUsdtRefreshing}
                  refreshTick={usdtRefreshTick}
                  skeletonClassName="h-[1.2em] w-20"
                  skeletonTone="neutral"
                />
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            {isSuperAdmin && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-nx-card px-3 py-1.5 text-xs font-mono font-bold text-nx-text border border-nx-border">
                <Smartphone className="h-3.5 w-3.5 text-nx-accent" />
                <span>
                  A1Topup Float:{' '}
                  {rechargeFloat.isPending
                    ? '…'
                    : rechargeFloat.isSuccess
                      ? `₹${grp2(rechargeFloat.data.balanceInr)}`
                      : 'Unavailable'}
                </span>
              </span>
            )}
            <button
              type="button"
              disabled={isUsdtRefreshing}
              onClick={() => void triggerUsdtRefresh()}
              aria-label="Refresh USDT ledger balances"
              title="Refresh live USDT ledger balances"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] px-3 py-1.5 text-xs font-black text-slate-950 shadow-xs active:scale-95 transition-all cursor-pointer disabled:opacity-80"
            >
              <UsdtLogo className="w-3.5 h-3.5" />
              <span>{isUsdtRefreshing ? t('admin.walletsRefreshing') : t('admin.walletsRefresh')}</span>
              <RefreshCw className={cn('h-3.5 w-3.5 stroke-[2.5]', isUsdtRefreshing && 'animate-spin')} />
            </button>
          </div>
        </div>
      </div>

      {/* 3 Live Ledger KPI Cards (Demo custody card hidden) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-nx-border bg-nx-card p-5 min-w-0 shadow-xs hover:border-nx-accent/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">Live Escrow Locked</p>
            <div className="w-7 h-7 rounded-xl bg-amber-500/15 text-amber-500 border border-amber-500/25 flex items-center justify-center shrink-0">
              <Lock className="w-3.5 h-3.5" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="mt-2 h-8 w-32" />
          ) : (
            <p className="mt-2 text-xl sm:text-2xl font-black font-mono tabular-nums text-amber-500 break-words">
              {live ? (
                <AnimatedBalance
                  value={`${dp2(live.escrowLockedUsdt ?? '0')} USDT`}
                  isRefreshing={isUsdtRefreshing}
                  refreshTick={usdtRefreshTick}
                  skeletonClassName="h-[1.2em] w-32"
                />
              ) : (
                '—'
              )}
            </p>
          )}
          <p className="mt-1 text-xs text-nx-muted">Authoritative LOCKED ledger</p>
        </div>

        <div className="rounded-2xl border border-nx-border bg-nx-card p-5 min-w-0 shadow-xs hover:border-nx-accent/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">Live Merchant Bond Pool</p>
            <div className="w-7 h-7 rounded-xl bg-sky-500/15 text-sky-500 border border-sky-500/25 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-3.5 h-3.5" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="mt-2 h-8 w-32" />
          ) : (
            <p className="mt-2 text-xl sm:text-2xl font-black font-mono tabular-nums text-sky-500 break-words">
              {live ? (
                <AnimatedBalance
                  value={`${dp2(live.bondedUsdt ?? '0')} USDT`}
                  isRefreshing={isUsdtRefreshing}
                  refreshTick={usdtRefreshTick}
                  skeletonClassName="h-[1.2em] w-32"
                  skeletonTone="neutral"
                />
              ) : (
                '—'
              )}
            </p>
          )}
          <p className="mt-1 text-xs text-nx-muted">Authoritative BONDED ledger</p>
        </div>

        <div className="rounded-2xl border border-nx-border bg-nx-card p-5 min-w-0 shadow-xs hover:border-nx-accent/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">Live Platform Revenue</p>
            <div className="w-7 h-7 rounded-xl bg-emerald-500/15 text-nx-mint border border-emerald-500/25 flex items-center justify-center shrink-0">
              <TrendingUp className="w-3.5 h-3.5" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="mt-2 h-8 w-32" />
          ) : (
            <p className="mt-2 text-xl sm:text-2xl font-black font-mono tabular-nums text-nx-mint break-words">
              {live ? (
                <AnimatedBalance
                  value={`${dp2(live.revenueUsdt ?? '0')} USDT`}
                  isRefreshing={isUsdtRefreshing}
                  refreshTick={usdtRefreshTick}
                  skeletonClassName="h-[1.2em] w-32"
                  skeletonTone="neutral"
                />
              ) : (
                '—'
              )}
            </p>
          )}
          <p className="mt-1 text-xs text-nx-muted">Authoritative REVENUE ledger</p>
        </div>

        {/* Demo KPI Card + Static Custody Vaults & Fiat Nodal Pools commented out
        <div className="rounded-2xl border border-nx-border bg-nx-card p-5 min-w-0 shadow-xs hover:border-nx-accent/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted inline-flex items-center gap-1.5">
              Sample Vault Backing <DemoBadge />
            </p>
            <div className="w-7 h-7 rounded-xl bg-nx-surface text-nx-text border border-nx-border flex items-center justify-center shrink-0">
              <Layers className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-black font-mono tabular-nums text-nx-text break-words">
            ${totalVaultsUsdt.toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </p>
          <p className="mt-1 text-xs text-nx-muted">Static preview values</p>
        </div>
        */}
      </div>

      {/* Show Live Withdrawal Queue below KPI cards when viewing Wallets / Financials */}
      {!isWithdrawalsView && <AdminWithdrawalsSection />}

      {/* Demo On-Chain Vault Infrastructure & Fiat Nodal Pools commented out until live custody telemetry routes exist */}
    </div>
  )
}
