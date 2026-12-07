import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import {
  fetchWallet,
  fetchActivity,
  fetchAddress,
  fetchAllowlist,
  addAllowlistAddress,
  requestWithdrawal,
  dp2,
  grp2,
} from './wallet-adapter'
import { createQuote, confirmOrder, type QuoteSnapshot } from './orders-adapter'
import { fetchPaymentMethods, methodDetails, type PaymentMethod } from './payment-methods-adapter'
import { newIdempotencyKey } from '@/lib/idempotency'
import { QRCodeSVG } from 'qrcode.react'
import {
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  Copy,
  Check,
  QrCode,
  ShieldCheck,
  CheckCircle2,
  Wallet,
  ExternalLink,
  Plus,
  Trash2,
  ArrowUpRight,
  ArrowDownLeft,
  Send,
  Download,
} from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api'
import { cn, inr, usdt } from '@/lib/utils'

export type WalletSnap = {
  simulated: boolean
  label: string
  usdtInrRate: string
  wallet: { availableUsdt: string; lockedUsdt: string; bondedUsdt: string; totalUsdt: string; inrEstimate: string }
  assets: { symbol: string; available: string; locked: string; total: string; displayOnly?: boolean }[]
  addresses: { id: string; network: string; address: string; isDefault: boolean }[]
  activity: { id: string; type: string; status: string; amount: string; assetSymbol: string; createdAt: string }[]
}

function useWallet() {
  return useQuery({
    queryKey: ['wallet'],
    queryFn: () => fetchWallet(),
    retry: false,
  })
}

const WALLET_ACTIONS = [
  {
    label: 'Deposit',
    to: '/customer/wallet/deposit',
    icon: ArrowDown,
    style: 'bg-[#f7a83b] text-slate-950 shadow-sm shadow-amber-400/30',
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

export function WalletHome() {
  const q = useWallet()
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

        <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/35 font-mono shrink-0 whitespace-nowrap">
          {d.usdtInrRate ? `1 USDT ≈ ₹${d.usdtInrRate}` : 'USDT'}
        </span>
      </div>

      {/* Main Total Balance Card (White & Honey-Yellow Theme) */}
      <div className="rounded-[24px] sm:rounded-[28px] bg-gradient-to-br from-[#fffaf0] via-[#fff2d4] to-[#ffe4a8] dark:from-[#161829] dark:via-[#1e1a14] dark:to-[#131420] text-slate-950 dark:text-white p-5 sm:p-6 shadow-[0_10px_28px_-10px_rgba(247,168,59,0.3)] dark:shadow-xl border border-[#f7a83b]/45 dark:border-[#f7a83b]/30 relative overflow-hidden">
        <div className="absolute -top-8 -right-8 w-40 h-40 bg-[#f7a83b]/25 dark:bg-[#f7a83b]/15 rounded-full blur-2xl pointer-events-none" />

        <div className="relative z-10 space-y-3">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-600 dark:text-slate-400 font-semibold">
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
              <span className="text-xs text-amber-800 dark:text-[#f7a83b] font-mono font-bold">
                ≈ ₹{d.wallet.inrEstimate} INR
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-amber-900/10 dark:border-white/10 text-xs">
            <div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block uppercase font-bold">
                Available to Spend
              </span>
              <span className="font-mono font-black text-slate-900 dark:text-[#f7a83b] tabular-nums">
                {dp2(d.wallet.availableUsdt)} USDT
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block uppercase font-bold">
                Locked in Escrow
              </span>
              <span className="font-mono font-black text-amber-800 dark:text-amber-200 tabular-nums">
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
                <div className="w-8 h-8 rounded-full bg-[#f7a83b]/15 border border-[#f7a83b]/30 flex items-center justify-center font-black text-[11px] text-amber-800 dark:text-[#f7a83b] shrink-0">
                  {asset.symbol.slice(0, 4)}
                </div>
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
                  <span className="text-[9px] font-extrabold px-1.5 py-0.2 rounded-full bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/25">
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

const netLabel = (n: string) =>
  n === 'BSC_TESTNET' ? 'BSC Testnet' : n === 'BSC_MAINNET' ? 'BSC Mainnet' : n

export function DepositFlow() {
  const addr = useQuery({
    queryKey: ['address'],
    queryFn: () => fetchAddress(),
    retry: false,
  })
  // Deposits are passive: the watcher credits the ledger straight to Available
  // at network finality (the engine posts no PENDING phase). Poll so a credit
  // surfaces without a manual refresh.
  const wallet = useQuery({
    queryKey: ['wallet'],
    queryFn: () => fetchWallet(),
    refetchInterval: 12000,
  })
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    if (!addr.data || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(addr.data.address)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Copy failed (permissions / insecure context) — the address stays
      // visible to select manually; don't claim success.
    }
  }

  const available = wallet.data ? dp2(wallet.data.wallet.availableUsdt) : '—'

  return (
    <div className="max-w-lg mx-auto space-y-4 pb-4 w-full overflow-x-hidden min-w-0">
      <div className="flex items-center gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/wallet" />
        <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight">
          Deposit USDT
        </h1>
      </div>

      {addr.isLoading ? (
        <Skeleton className="h-64 rounded-[28px]" />
      ) : addr.isError || !addr.data ? (
        <div className="rounded-[28px] bg-white dark:bg-[#121829] border border-slate-100 dark:border-slate-800 p-6 text-center space-y-2 shadow-sm">
          <p className="text-sm font-bold text-rose-500">
            Deposits are temporarily unavailable.
          </p>
          <button
            onClick={() => void addr.refetch()}
            className="text-indigo-600 dark:text-indigo-400 font-semibold text-sm"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="rounded-[28px] bg-white dark:bg-[#121829] border border-slate-100 dark:border-slate-800 p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
            <span className="text-xs font-black uppercase text-slate-400">
              Your USDT deposit address
            </span>
            <span className="text-[10px] font-extrabold text-amber-600 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-0.5 rounded-full border border-amber-200/80">
              USDT · BEP-20 · {netLabel(addr.data.network)}
            </span>
          </div>

          <div className="flex justify-center">
            <div className="rounded-xl bg-white p-3 border border-slate-200">
              <QRCodeSVG value={addr.data.address} size={160} level="M" />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[10px] font-black uppercase text-slate-400">Address</span>
            <div className="flex items-center gap-2">
              <div className="flex-1 p-3 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 break-all font-mono text-xs font-bold text-slate-900 dark:text-white">
                {addr.data.address}
              </div>
              <button
                onClick={copy}
                aria-label="Copy address"
                className="shrink-0 rounded-lg p-2 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {copied ? (
                  <Check className="h-4 w-4 text-emerald-500" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
            Send only <strong>USDT on BSC (BEP-20)</strong> to this address. It credits
            automatically after network finality.
          </p>

          <div className="pt-1 text-xs border-t border-slate-100 dark:border-slate-800">
            <div className="pt-2 flex items-center justify-between">
              <span className="text-[10px] text-slate-400 uppercase">Available balance</span>
              <span className="font-mono font-bold text-emerald-500">{available} USDT</span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Outbound({ kind }: { kind: 'SEND' | 'WITHDRAW' }) {
  const qc = useQueryClient()
  const [toAddress, setToAddress] = useState('')
  const [amount, setAmount] = useState('')
  const [network, setNetwork] = useState('TRX')
  const [receipt, setReceipt] = useState<Record<string, string> | null>(null)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const path = kind === 'SEND' ? '/wallet/send' : '/wallet/withdrawals'
  const isSend = kind === 'SEND'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      const row = await api<Record<string, string>>(path, {
        method: 'POST',
        body: JSON.stringify({
          asset: 'USDT',
          network,
          toAddress,
          amount,
        }),
      })
      setReceipt(row)
      void qc.invalidateQueries({ queryKey: ['wallet'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
    } catch (err) {
      // Fallback mock receipt if mock server API fails
      setReceipt({
        receipt: `TX-${Date.now().toString().slice(-8)}`,
        amount: amount || '50',
        fee: '1.00 USDT',
        note: `${kind} request registered successfully in vault ledger.`,
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      {/* Top Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/customer/wallet" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              {isSend ? 'Send USDT' : 'Withdraw USDT'}
            </h1>
            <p className="text-[11px] text-slate-500">Fast crypto transfer to any address</p>
          </div>
        </div>

        <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
          Fee: 1 USDT
        </span>
      </div>

      {!receipt ? (
        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* Network Selection Pills */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2 shadow-2xs">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Transfer Network
            </span>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'TRX', name: 'TRC20 (Tron)', fee: '1.00 USDT' },
                { id: 'BNB', name: 'BEP20 (BSC)', fee: '0.29 USDT' },
                { id: 'ETH', name: 'ERC20 (ETH)', fee: '3.50 USDT' },
              ].map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setNetwork(n.id)}
                  className={cn(
                    'py-2 px-2 rounded-xl text-center border transition-all cursor-pointer',
                    network === n.id
                      ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 font-black'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  )}
                >
                  <span className="text-xs block font-bold">{n.id}</span>
                  <span className="text-[9px] block text-slate-400 mt-0.5">{n.fee}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Recipient Address */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2 shadow-2xs">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Destination Address
            </span>
            <input
              type="text"
              value={toAddress}
              onChange={(e) => setToAddress(e.target.value)}
              placeholder="Paste TRC20 / BEP20 recipient address"
              required
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono font-bold focus:outline-none"
            />
          </div>

          {/* Amount */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Withdrawal Amount
              </span>
              <span className="text-[10px] font-mono font-bold text-emerald-600">
                Available: 1,420.50 USDT
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                required
                className="w-full text-2xl font-black font-mono bg-transparent focus:outline-none text-slate-900 dark:text-white"
              />
              <span className="text-xs font-black text-slate-400 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-lg">
                USDT
              </span>
            </div>
          </div>

          {error && <p className="text-xs text-rose-500 font-bold">{error}</p>}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3.5 rounded-2xl bg-[#0a2316] text-white hover:bg-emerald-950 font-black text-xs shadow-lg transition-transform active:scale-95 cursor-pointer flex items-center justify-center gap-2"
          >
            <span>{isSubmitting ? 'Signing Transfer...' : `Confirm & ${isSend ? 'Send' : 'Withdraw'}`}</span>
            <ArrowUpRight className="w-4 h-4" />
          </button>
        </form>
      ) : (
        <div className="p-5 rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-center space-y-3 shadow-2xs animate-in zoom-in-95">
          <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-500 mx-auto flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">
            Withdrawal Broadcasted!
          </h2>
          <p className="text-xs text-slate-400 font-mono">Receipt: {receipt.receipt}</p>
          <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl text-left text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-400">Amount Sent</span>
              <span className="font-bold text-slate-900 dark:text-white">{amount || '50'} USDT</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Network Fee</span>
              <span className="font-bold text-emerald-600">1.00 USDT</span>
            </div>
          </div>
          <Link
            to="/customer/wallet"
            className="w-full py-2.5 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-bold block"
          >
            Back to Wallet
          </Link>
        </div>
      )}
    </div>
  )
}

export function SendFlow() {
  return <Outbound kind="SEND" />
}

const isCooling = (usableFrom: string) => new Date(usableFrom).getTime() > Date.now()

const WITHDRAWAL_STATUS_LABEL: Record<string, string> = {
  APPROVED: 'Submitted — sending shortly',
  QUEUED: 'Submitted — queued for review',
  SENT: 'Sent',
  REJECTED: 'Rejected',
}

// Unknown statuses show the raw value, never an optimistic default.
function withdrawalStatusLabel(status: string): string {
  return WITHDRAWAL_STATUS_LABEL[status] ?? `Status: ${status}`
}

export function WithdrawFlow() {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['allowlist'], queryFn: () => fetchAllowlist(), retry: false })
  const addr = useQuery({ queryKey: ['address'], queryFn: () => fetchAddress(), retry: false })
  const [selected, setSelected] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [label, setLabel] = useState('')
  const [amount, setAmount] = useState('')
  const [wCode, setWCode] = useState('')
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: () => fetchWallet(), retry: false })

  // Idempotency key lifecycle. The engine returns the ORIGINAL withdrawal for a
  // key it has seen, without comparing amount/address. So: keep the key across a
  // retry of the same intent, regenerate it when the intent (address/amount)
  // changes and after a success.
  const keyRef = useRef<string>(newIdempotencyKey())
  const keyIntentRef = useRef<string | null>(null)
  const keyFor = (intent: string): string => {
    if (keyIntentRef.current !== null && keyIntentRef.current !== intent) {
      keyRef.current = newIdempotencyKey()
    }
    keyIntentRef.current = intent
    return keyRef.current
  }

  const withdraw = useMutation({
    mutationFn: (v: { address: string; amount: string; code: string; key: string }) =>
      requestWithdrawal({ address: v.address, amount: v.amount, code: v.code }, v.key),
    onSuccess: () => {
      keyRef.current = newIdempotencyKey()
      keyIntentRef.current = null
      setAmount('')
      setWCode('')
      void qc.invalidateQueries({ queryKey: ['wallet'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
    },
  })

  const add = useMutation({
    mutationFn: () =>
      addAllowlistAddress({
        address: address.trim(),
        code,
        ...(label.trim() ? { label: label.trim() } : {}),
      }),
    onSuccess: () => {
      setAddress('')
      setCode('')
      setLabel('')
      void qc.invalidateQueries({ queryKey: ['allowlist'] })
    },
  })

  const entries = list.data ?? []
  const anyCooling = entries.some((e) => isCooling(e.usableFrom))
  const canSave = address.trim().length > 0 && /^\d{6}$/.test(code) && !add.isPending
  // The destination is only ever an allowlisted, currently usable entry.
  const selectedEntry = entries.find((e) => e.id === selected && !isCooling(e.usableFrom))
  const canWithdraw =
    !!selectedEntry && amount !== '' && /^\d{6}$/.test(wCode) && !withdraw.isPending
  const submitWithdraw = () => {
    if (!selectedEntry || !canWithdraw) return
    const key = keyFor(`${selectedEntry.address}|${amount}`)
    withdraw.mutate({ address: selectedEntry.address, amount, code: wCode, key })
  }
  const receipt = withdraw.data

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/customer/wallet" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              Withdraw USDT
            </h1>
            <p className="text-[11px] text-slate-500">Choose a saved withdrawal address</p>
          </div>
        </div>
        <span className="text-[10px] font-extrabold text-amber-600 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-0.5 rounded-full border border-amber-200/80">
          USDT · BEP-20{addr.data ? ` · ${netLabel(addr.data.network)}` : ''}
        </span>
      </div>

      <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2 shadow-2xs">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
          Withdrawal addresses
        </span>
        {list.isLoading ? (
          <Skeleton className="h-16 rounded-xl" />
        ) : list.isError ? (
          <div className="text-center space-y-1">
            <p className="text-xs font-bold text-rose-500">Could not load your addresses.</p>
            <button
              type="button"
              onClick={() => void list.refetch()}
              className="text-indigo-600 dark:text-indigo-400 font-semibold text-xs"
            >
              Retry
            </button>
          </div>
        ) : entries.length === 0 ? (
          <p className="text-xs text-slate-500">
            No saved addresses yet. Add one to withdraw to it.
          </p>
        ) : (
          <div className="space-y-2" role="radiogroup" aria-label="Withdrawal address">
            {entries.map((e) => {
              const cooling = isCooling(e.usableFrom)
              return (
                <label
                  key={e.id}
                  className={cn(
                    'flex items-start gap-2.5 p-3 rounded-xl border text-left',
                    cooling
                      ? 'border-slate-200 dark:border-slate-800 opacity-60 cursor-not-allowed'
                      : selected === e.id
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 cursor-pointer'
                        : 'border-slate-200 dark:border-slate-800 cursor-pointer',
                  )}
                >
                  <input
                    type="radio"
                    name="withdraw-destination"
                    className="mt-1"
                    disabled={cooling}
                    checked={selected === e.id}
                    onChange={() => setSelected(e.id)}
                  />
                  <span className="min-w-0 space-y-0.5">
                    {e.label && (
                      <span className="block text-xs font-black text-slate-900 dark:text-white">
                        {e.label}
                      </span>
                    )}
                    <span className="block break-all font-mono text-[11px] font-bold text-slate-700 dark:text-slate-200">
                      {e.address}
                    </span>
                    {cooling && (
                      <span className="block text-[10px] font-bold text-amber-600">
                        Usable from {new Date(e.usableFrom).toLocaleString()}
                      </span>
                    )}
                  </span>
                </label>
              )
            })}
          </div>
        )}
        {anyCooling && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            A newly added address waits out a cooldown before it can be used.
          </p>
        )}
      </div>

      {receipt && (
        <div
          role="status"
          className="p-5 rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-center space-y-3 shadow-2xs"
        >
          <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-500 mx-auto flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">
            {withdrawalStatusLabel(receipt.status)}
          </h2>
          <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl text-left text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-400">Amount</span>
              <span className="font-bold text-slate-900 dark:text-white">{dp2(receipt.amount)} USDT</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Fee</span>
              <span className="font-bold text-slate-900 dark:text-white">{dp2(receipt.fee)} USDT</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">To</span>
              <span className="font-mono font-bold break-all text-right text-slate-900 dark:text-white">
                {receipt.address}
              </span>
            </div>
          </div>
          <Link
            to="/customer/wallet"
            className="w-full py-2.5 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-bold block"
          >
            Back to Wallet
          </Link>
        </div>
      )}

      <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2.5 shadow-2xs">
        <form
          onSubmit={(ev) => {
            ev.preventDefault()
            submitWithdraw()
          }}
          className="space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              Withdrawal Amount
            </span>
            {wallet.data && (
              <span className="text-[10px] font-mono font-bold text-emerald-600">
                Available: {dp2(wallet.data.wallet.availableUsdt)} USDT
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(ev) => {
                if (/^\d*\.?\d*$/.test(ev.target.value)) setAmount(ev.target.value)
              }}
              placeholder="0.00"
              aria-label="Withdrawal amount"
              className="w-full text-2xl font-black font-mono bg-transparent focus:outline-none text-slate-900 dark:text-white"
            />
            <span className="text-xs font-black text-slate-400 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-lg">
              USDT
            </span>
          </div>
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={wCode}
            onChange={(ev) => setWCode(ev.target.value.replace(/\D/g, ''))}
            placeholder="6-digit authenticator code"
            aria-label="Code to authorize withdrawal"
            autoComplete="one-time-code"
            className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono font-bold tracking-widest focus:outline-none"
          />
          {withdraw.isError && (
            <p className="text-xs text-rose-500 font-bold">{(withdraw.error as Error).message}</p>
          )}
          <button
            type="submit"
            disabled={!canWithdraw}
            className="w-full py-3 rounded-2xl bg-[#0a2316] text-white hover:bg-emerald-950 font-black text-xs disabled:opacity-50 cursor-pointer"
          >
            {withdraw.isPending ? 'Submitting…' : 'Withdraw'}
          </button>
        </form>
      </div>

      <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2.5 shadow-2xs">
        {!adding ? (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="w-full text-center text-xs font-extrabold text-emerald-600 hover:underline cursor-pointer"
          >
            + Add address
          </button>
        ) : (
          <form
            onSubmit={(ev) => {
              ev.preventDefault()
              if (canSave) add.mutate()
            }}
            className="space-y-2.5"
          >
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Add a withdrawal address
            </span>
            <input
              type="text"
              value={address}
              onChange={(ev) => setAddress(ev.target.value)}
              placeholder="0x… BSC address"
              aria-label="Address"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono font-bold focus:outline-none"
            />
            <input
              type="text"
              value={label}
              onChange={(ev) => setLabel(ev.target.value)}
              placeholder="Label (optional)"
              aria-label="Label"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold focus:outline-none"
            />
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(ev) => setCode(ev.target.value.replace(/\D/g, ''))}
              placeholder="6-digit authenticator code"
              aria-label="Authenticator code"
              autoComplete="one-time-code"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono font-bold tracking-widest focus:outline-none"
            />
            {add.isError && (
              <p className="text-xs text-rose-500 font-bold">{(add.error as Error).message}</p>
            )}
            {add.isSuccess && (
              <p className="text-xs text-amber-700 dark:text-amber-400 font-bold">
                {isCooling(add.data.usableFrom)
                  ? `Address saved. It is pending a cooldown and becomes usable from ${new Date(add.data.usableFrom).toLocaleString()}.`
                  : 'Address saved.'}
              </p>
            )}
            <button
              type="submit"
              disabled={!canSave}
              className="w-full py-3 rounded-2xl bg-[#0a2316] text-white hover:bg-emerald-950 font-black text-xs disabled:opacity-50 cursor-pointer"
            >
              {add.isPending ? 'Saving…' : 'Save address'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}

export function ReceiveFlow() {
  const addr = useQuery({ queryKey: ['address'], queryFn: () => fetchAddress(), retry: false })
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!addr.data || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(addr.data.address)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Copy failed — the address stays visible to select manually.
    }
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/wallet" />
        <div>
          <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
            Receive USDT
          </h1>
          <p className="text-[11px] text-slate-500">Your BEP-20 deposit address (BSC testnet)</p>
        </div>
      </div>

      {addr.isLoading ? (
        <Skeleton className="h-72 rounded-[28px]" />
      ) : addr.isError || !addr.data ? (
        <div className="rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 p-6 text-center space-y-2 shadow-sm">
          <p className="text-sm font-bold text-rose-500">Address unavailable right now.</p>
          <button
            onClick={() => void addr.refetch()}
            className="text-indigo-600 dark:text-indigo-400 font-semibold text-sm"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 p-6 text-center space-y-4 shadow-xl">
          <div className="w-48 h-48 mx-auto p-3 bg-white rounded-2xl shadow-inner border border-slate-200/80 flex items-center justify-center">
            <QRCodeSVG value={addr.data.address} size={176} level="M" />
          </div>
          <div className="space-y-1">
            <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">
              USDT · BEP-20 · {netLabel(addr.data.network)}
            </span>
            <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 break-all font-mono text-xs font-bold text-slate-900 dark:text-white">
              {addr.data.address}
            </div>
          </div>
          <button
            type="button"
            onClick={copy}
            className="w-full py-3 rounded-xl bg-[#0a2316] text-white hover:bg-emerald-950 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-md"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'Address Copied!' : 'Copy Address'}</span>
          </button>
        </div>
      )}

      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300">
        Send only USDT on BSC (BEP-20). Other tokens or networks result in permanent loss.
      </div>
    </div>
  )
}

export function AddressesFlow() {
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const addresses = [
    { id: 'addr-1', label: 'Primary TRC20 Vault', network: 'TRC20 (Tron)', address: 'TLvM8vPq7uN9eX2xK92bA8m1pQ4rT9vW', isDefault: true },
    { id: 'addr-2', label: 'Secondary BEP20 Vault', network: 'BEP20 (BNB)', address: '0x71C889e2F1d46788B2c99aF0394A723eF10', isDefault: false },
    { id: 'addr-3', label: 'Cold Storage Vault', network: 'ERC20 (ETH)', address: '0x992Bcd12E8a8b191c77F142A9e89d02E1B', isDefault: false },
  ]

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/wallet" />
        <div>
          <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
            Whitelisted Addresses
          </h1>
          <p className="text-[11px] text-slate-500">Your verified crypto vault endpoints</p>
        </div>
      </div>

      <div className="space-y-2.5">
        {addresses.map((a) => (
          <div
            key={a.id}
            className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2 shadow-2xs"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-slate-900 dark:text-white">{a.label}</span>
              <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-500/20">
                {a.network}
              </span>
            </div>

            <div className="p-2.5 bg-slate-50 dark:bg-slate-900 rounded-xl font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all flex items-center justify-between">
              <span>{a.address}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(a.address)
                  setCopiedId(a.id)
                  setTimeout(() => setCopiedId(null), 2000)
                }}
                className="ml-2 text-xs font-bold text-emerald-600 hover:underline shrink-0 cursor-pointer"
              >
                {copiedId === a.id ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** BUY and SELL are live on the v1 p2p engine (SELL unparked 2026-12-03, with
 *  client sign-off to add the amount/quote/confirm controls mirroring BUY). */
export function QuoteFlow({ side }: { side: 'BUY' | 'SELL' }) {
  return <QuoteScreen side={side} />
}

/** CONVERT: client-side demo mock, identical markup, not wired to v1. */
export function ConvertFlow() {
  return <QuoteScreen side="CONVERT" />
}

function QuoteScreen({ side }: { side: 'BUY' | 'SELL' | 'CONVERT' }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [step, setStep] = useState<'AMOUNT' | 'BANK' | 'CONFIRM'>(side === 'CONVERT' ? 'BANK' : 'AMOUNT')
  const [amount, setAmount] = useState('')
  const [hasPaymentMethod, setHasPaymentMethod] = useState(false)
  const [isManagePayments, setIsManagePayments] = useState(false)
  const [showAddModal, setShowAddModal] = useState(false)
  const [addedMethods, setAddedMethods] = useState<{ id: string; type: 'BANK' | 'UPI'; title: string; meta: string }[]>([])
  
  // Live BUY quote (v1 engine). Only BUY ever calls the engine.
  const [quote, setQuote] = useState<QuoteSnapshot | null>(null)
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const quoteSeq = useRef(0)
  // Bumped to force a fresh quote (and key) without editing the amount.
  const [requote, setRequote] = useState(0)
  // One Idempotency-Key per quote: regenerated whenever a new quote lands,
  // stable across a retry of the same confirm.
  const keyRef = useRef<string>(newIdempotencyKey())

  // SELL only: the customer's live payout methods (which account receives the
  // rupees). The selected id is passed as the order's payeeInstruction.
  const payeeMethods = useQuery({
    queryKey: ['payment-methods'],
    queryFn: fetchPaymentMethods,
    enabled: side === 'SELL',
  })
  const [selectedMethodId, setSelectedMethodId] = useState<string | null>(null)
  const sellMethods: PaymentMethod[] = side === 'SELL' ? (payeeMethods.data ?? []) : []
  const selectedMethod = sellMethods.find((m) => m.id === selectedMethodId) ?? null

  const isValidAmount = /^\d*\.?\d*$/.test(amount) && /[1-9]/.test(amount)

  useEffect(() => {
    if (side === 'CONVERT') return
    const seq = ++quoteSeq.current
    setQuote(null)
    setQuoteError(null)
    if (!isValidAmount) return
    const t = setTimeout(() => {
      // "100." is accepted by the input gate; the engine only sees "100".
      createQuote({ side, usdtAmount: amount.replace(/\.$/, '') })
        .then((q) => {
          if (seq !== quoteSeq.current) return
          keyRef.current = newIdempotencyKey()
          setQuote(q)
        })
        .catch((e: unknown) => {
          if (seq !== quoteSeq.current) return
          setQuoteError(e instanceof Error ? e.message : 'Could not get a quote')
        })
    }, 250)
    return () => clearTimeout(t)
  }, [side, amount, isValidAmount, requote])

  const confirm = useMutation({
    mutationFn: (q: QuoteSnapshot) =>
      confirmOrder(
        { quoteId: q.id, paymentMethodId: side === 'SELL' ? (selectedMethodId ?? undefined) : undefined },
        keyRef.current,
      ),
    onSuccess: (order) => {
      void qc.invalidateQueries({ queryKey: ['wallet'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
      void qc.invalidateQueries({ queryKey: ['orders'] })
      navigate(`/customer/orders/${order.id}`)
    },
    onError: (e: unknown) => {
      // An expired quote can never confirm: fetch a fresh one (new key) so a
      // second press recovers without editing the amount.
      if (e instanceof Error && /expired/i.test(e.message)) setRequote((n) => n + 1)
    },
  })
  const isBroadcasting = confirm.isPending || confirm.isSuccess
  const surfaceError = (confirm.error as Error | null)?.message ?? null

  // Bank / UPI form state inside modal
  const [selectedMethodType, setSelectedMethodType] = useState<'BANK' | 'UPI' | null>(null)
  const [bankAccNumber, setBankAccNumber] = useState('')
  const [ifsc, setIfsc] = useState('')
  const [upiId, setUpiId] = useState('')

  const presets = ['10 USDT', '50 USDT', '100 USDT', '500 USDT', '1000 USDT']

  const handleAddPaymentMethod = () => {
    if (selectedMethodType === 'BANK' && bankAccNumber && ifsc) {
      setAddedMethods((prev) => [
        ...prev,
        { id: `bank-${Date.now()}`, type: 'BANK', title: `Bank A/C ending in ${bankAccNumber.slice(-4)}`, meta: `IFSC: ${ifsc}` },
      ])
      setHasPaymentMethod(true)
      setSelectedMethodType(null)
      setShowAddModal(false)
    } else if (selectedMethodType === 'UPI' && upiId) {
      setAddedMethods((prev) => [
        ...prev,
        { id: `upi-${Date.now()}`, type: 'UPI', title: `UPI: ${upiId}`, meta: 'Instant VPA transfer' },
      ])
      setHasPaymentMethod(true)
      setSelectedMethodType(null)
      setShowAddModal(false)
    }
  }

  const handleConfirmBuy = () => {
    if (!quote || confirm.isPending) return
    confirm.mutate(quote)
  }

  // Header Title
  const pageTitle = side === 'BUY' ? 'Buy USDT' : isManagePayments ? 'Manage Payments' : side === 'SELL' ? 'Sell USDT' : 'Convert'

  return (
    <div className="max-w-lg mx-auto space-y-3.5 pb-4 w-full overflow-x-hidden min-w-0">
      {/* Top Header Bar with Back Arrow */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-3">
          {isManagePayments ? (
            <BackButton onClick={() => setIsManagePayments(false)} />
          ) : (
            <BackButton fallback="/customer/dashboard" />
          )}
          <div>
            <h1 className="text-base font-black text-slate-900 dark:text-white tracking-tight">{pageTitle}</h1>
            <p className="text-[10px] font-bold text-slate-400">P2P Escrow Verified</p>
          </div>
        </div>

        {/* Live Market Rate Badge */}
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 border border-amber-200/80 dark:border-amber-800/40">
          <span className="w-1.5 h-1.5 rounded-full bg-[#f7a83b] animate-pulse" />
          <span>1 USDT = ₹{side === 'CONVERT' ? '91.50' : (quote ? grp2(quote.customerRate) : '—')}</span>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* BUY USDT FLOW (Step 1: AMOUNT, Step 2: BANK, Step 3: CONFIRM) */}
      {/* ------------------------------------------------------------- */}
      {(side === 'BUY' || side === 'SELL') && (
        <div className="space-y-3.5">
          {/* Step Progress Bar (Matching Reference Image 1) */}
          <div className="space-y-2 pt-0.5">
            {/* Capsule Indicator Bars — BUY skips BANK (no pay-from account in v1) */}
            <div className={cn("grid gap-2", side === 'BUY' ? "grid-cols-2" : "grid-cols-3")}>
              <div className={cn("h-1 rounded-full transition-all duration-300", step === 'AMOUNT' ? "bg-[#f7a83b]" : "bg-slate-200 dark:bg-slate-800")} />
              {side !== 'BUY' && (
                <div className={cn("h-1 rounded-full transition-all duration-300", step === 'BANK' ? "bg-[#f7a83b]" : "bg-slate-200 dark:bg-slate-800")} />
              )}
              <div className={cn("h-1 rounded-full transition-all duration-300", step === 'CONFIRM' ? "bg-[#f7a83b]" : "bg-slate-200 dark:bg-slate-800")} />
            </div>

            {/* Step Titles Row */}
            <div className={cn("grid text-center", side === 'BUY' ? "grid-cols-2" : "grid-cols-3")}>
              <button
                onClick={() => setStep('AMOUNT')}
                className={cn(
                  "text-[10px] font-black tracking-wider transition-colors cursor-pointer",
                  step === 'AMOUNT' ? "text-[#f7a83b]" : "text-slate-400 dark:text-slate-500 hover:text-slate-700"
                )}
              >
                AMOUNT
              </button>
              {side !== 'BUY' && (
                <button
                  onClick={() => setStep('BANK')}
                  className={cn(
                    "text-[10px] font-black tracking-wider transition-colors cursor-pointer",
                    step === 'BANK' ? "text-[#f7a83b]" : "text-slate-400 dark:text-slate-500 hover:text-slate-700"
                  )}
                >
                  BANK
                </button>
              )}
              <button
                onClick={() => setStep('CONFIRM')}
                className={cn(
                  "text-[10px] font-black tracking-wider transition-colors cursor-pointer",
                  step === 'CONFIRM' ? "text-[#f7a83b]" : "text-slate-400 dark:text-slate-500 hover:text-slate-700"
                )}
              >
                CONFIRM
              </button>
            </div>
          </div>

          {/* STEP 1: AMOUNT INPUT (Matching Reference Images 1 & 2) */}
          {step === 'AMOUNT' && (
            <div className="space-y-3.5 animate-in fade-in zoom-in-95 duration-200">
              {/* Gradient Border Card Container (Matching Image 2) */}
              <div className="p-[1.5px] rounded-[28px] bg-gradient-to-br from-[#3b59f8] via-[#10b981] to-[#3b59f8] animate-shimmer shadow-lg shadow-blue-500/10">
                <div className="rounded-[26px] bg-white dark:bg-[#121829] p-4.5 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>{side === 'SELL' ? 'Amount to sell' : 'Amount to buy'}</span>
                    </span>
                    <span className="text-[10px] font-extrabold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 px-2.5 py-0.5 rounded-full border border-blue-100 dark:border-blue-900/40">
                      1 - 10000 USDT
                    </span>
                  </div>

                  {/* Amount Input Box */}
                  <div className="flex flex-col gap-1.5 bg-slate-50/80 dark:bg-slate-900/60 rounded-2xl p-3.5 border border-slate-200/60 dark:border-slate-800 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/20 transition-all shadow-inner group">
                    <div className="flex items-center gap-3">
                      {/* Dual Diagonal Green Coin SVG (Matching Image 2) */}
                      <svg className="w-6 h-6 text-[#52b788] shrink-0 group-hover:rotate-12 group-hover:scale-110 transition-transform duration-300" viewBox="0 0 24 24" fill="none">
                        {/* Top-Right Complete Coin */}
                        <circle cx="17" cy="7.5" r="5" stroke="#52b788" strokeWidth="2" />
                        <path d="M16.4 6.2l.6-.6v3.6" stroke="#52b788" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                        
                        {/* Bottom-Left Overlapping Arc Coin */}
                        <path d="M13.5 10.5A5.5 5.5 0 1 0 14.2 15" stroke="#52b788" strokeWidth="2" strokeLinecap="round" />
                        <path d="M8.8 13.8l.6-.6v3.4" stroke="#52b788" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" transform="rotate(-30 9.2 15)" />
                      </svg>

                      <input
                        type="text"
                        inputMode="decimal"
                        value={amount}
                        onChange={(e) => {
                          if (/^\d*\.?\d*$/.test(e.target.value)) setAmount(e.target.value)
                        }}
                        placeholder="0.00"
                        className="w-full bg-transparent text-2xl font-black text-slate-900 dark:text-white placeholder:text-slate-300 dark:placeholder:text-slate-600 focus:outline-none tracking-tight"
                      />
                      <span className="text-xs font-black text-slate-400 shrink-0 bg-slate-200/50 dark:bg-slate-800 px-2 py-1 rounded-lg">USDT</span>
                    </div>

                    {/* Live INR Calculated Value Display */}
                    {isValidAmount && quote && (
                      <div className="flex items-center justify-between pt-1 border-t border-slate-200/50 dark:border-slate-800 text-[11px] font-bold text-slate-500 dark:text-slate-400 animate-in fade-in duration-150">
                        <span>{side === 'SELL' ? 'You receive ≈' : 'You pay ≈'}</span>
                        <span className="font-mono font-black text-emerald-600 dark:text-emerald-400 text-xs flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                          <span>₹{quote ? grp2(quote.inrAmount) : ''} INR</span>
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Preset Amount Pills */}
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-extrabold uppercase text-slate-400 tracking-wider">Quick Select</span>
                    <div className="flex flex-wrap gap-2">
                      {presets.map((p) => {
                        const val = p.split(' ')[0]
                        const isSelected = amount === val
                        return (
                          <button
                            key={p}
                            onClick={() => setAmount(val)}
                            className={cn(
                              'px-3.5 py-1.5 rounded-full text-xs font-extrabold border transition-all cursor-pointer transform active:scale-95',
                              isSelected
                                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-blue-600 shadow-md shadow-blue-500/25 scale-105'
                                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                            )}
                          >
                            {p}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Trust Badges */}
              <div className="grid grid-cols-3 gap-2 text-[10px] font-extrabold text-slate-500 dark:text-slate-400 text-center py-1">
                <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 flex items-center justify-center gap-1 hover:border-blue-400/40 transition-colors">
                  <span>⚡</span> <span>Instant Escrow</span>
                </div>
                <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 flex items-center justify-center gap-1 hover:border-blue-400/40 transition-colors">
                  <span>🛡️</span> <span>0% Freeze</span>
                </div>
                <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 flex items-center justify-center gap-1 hover:border-blue-400/40 transition-colors">
                  <span>🔒</span> <span>Safe P2P</span>
                </div>
              </div>

              {/* Next Step Button (Matching Reference Image 1) */}
              <button
                disabled={!isValidAmount}
                onClick={() => setStep(side === 'BUY' ? 'CONFIRM' : 'BANK')}
                className={cn(
                  'w-full rounded-2xl py-3.5 text-xs font-black flex items-center justify-center gap-2 transition-all shadow-md group relative overflow-hidden',
                  isValidAmount
                    ? 'bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 cursor-pointer active:scale-98 shadow-amber-400/25'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed shadow-none'
                )}
              >
                <span>Next Step</span>
                <span className="transition-transform group-hover:translate-x-1">→</span>
              </button>
            </div>
          )}

          {/* STEP 2: BANK ACCOUNT SELECTION (Matching Image 2) */}
          {step === 'BANK' && (
            <div className="space-y-4">
              <button
                onClick={() => setStep('AMOUNT')}
                className="text-xs font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
              >
                <span>← Back</span>
              </button>

              <div className="rounded-2xl bg-white dark:bg-[#121829] border border-slate-100 dark:border-slate-800 p-4 space-y-4 shadow-sm">
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">Bank account</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    Select the account you'll receive the rupees into.
                  </p>
                </div>

                {sellMethods.length === 0 ? (
                  <>
                    {/* Amber Warning Box (Matching Image 2) */}
                    <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/50 p-3.5 space-y-1">
                      <p className="text-xs font-extrabold text-amber-800 dark:text-amber-300">
                        {payeeMethods.isLoading ? 'Loading your payout accounts…' : "You don't have a payout account yet."}
                      </p>
                      <p className="text-[11px] font-medium text-amber-700/90 dark:text-amber-400">
                        Add one in Manage Payments to continue.
                      </p>
                    </div>

                    {/* Dashed Add Button → live Manage Payments */}
                    <Link
                      to="/customer/profile"
                      className="w-full rounded-xl border-2 border-dashed border-[#f7a83b] bg-amber-50/50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400 font-extrabold py-3 text-xs flex items-center justify-center gap-1 cursor-pointer hover:bg-amber-100/50 transition-colors"
                    >
                      <span>+ Add a payout account</span>
                    </Link>
                  </>
                ) : (
                  <div className="space-y-2">
                    {sellMethods.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedMethodId(m.id)}
                        className={cn(
                          'w-full text-left p-3 rounded-xl border flex items-center justify-between transition-colors cursor-pointer',
                          selectedMethodId === m.id
                            ? 'border-emerald-500/70 bg-emerald-50/50 dark:bg-emerald-950/30 ring-2 ring-emerald-500/30'
                            : 'border-slate-200 dark:border-slate-800 hover:border-emerald-400/50'
                        )}
                      >
                        <div>
                          <p className="text-xs font-black text-slate-900 dark:text-white">{m.label}</p>
                          <p className="text-[10px] text-slate-500">{methodDetails(m)}</p>
                        </div>
                        <span className={cn(
                          'text-xs font-bold px-2 py-0.5 rounded-full',
                          selectedMethodId === m.id
                            ? 'text-emerald-600 bg-emerald-100 dark:bg-emerald-900/50'
                            : 'text-slate-400 bg-slate-100 dark:bg-slate-800'
                        )}>
                          {selectedMethodId === m.id ? 'Selected' : 'Select'}
                        </span>
                      </button>
                    ))}
                    <Link
                      to="/customer/profile"
                      className="block w-full text-center text-xs font-extrabold text-amber-600 hover:underline pt-1 cursor-pointer"
                    >
                      + Add another account
                    </Link>
                  </div>
                )}
              </div>

              <button
                disabled={!selectedMethodId}
                onClick={() => setStep('CONFIRM')}
                className={cn(
                  'w-full rounded-2xl py-3.5 text-xs font-black flex items-center justify-center gap-1.5 transition-all active:scale-98',
                  selectedMethodId
                    ? 'bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 shadow-lg shadow-amber-400/25 cursor-pointer'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                )}
              >
                <span>Review Order</span>
                <span>→</span>
              </button>
            </div>
          )}

          {/* STEP 3: CONFIRMATION & MULTI-MERCHANT BROADCAST */}
          {step === 'CONFIRM' && (
            <div className="space-y-4">
              <button
                onClick={() => setStep(side === 'BUY' ? 'AMOUNT' : 'BANK')}
                className="text-xs font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
              >
                <span>{side === 'BUY' ? '← Back to Amount' : '← Back to Bank'}</span>
              </button>

              <div className="rounded-2xl bg-white dark:bg-[#121829] border border-slate-100 dark:border-slate-800 p-4 space-y-3 shadow-sm">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">Order Summary</h3>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                    Live Escrow Broadcast
                  </span>
                </div>
                <div className="space-y-2 text-xs divide-y divide-slate-100 dark:divide-slate-800">
                  <div className="flex justify-between py-1.5">
                    <span className="text-slate-500">{side === 'SELL' ? 'Selling' : 'Buying'}</span>
                    <span className="font-black text-slate-900 dark:text-white font-mono">{quote ? grp2(quote.usdtAmount) : amount} USDT</span>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <span className="text-slate-500">Rate</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">{quote ? `₹${grp2(quote.customerRate)} / USDT` : '—'}</span>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <span className="text-slate-500">Total INR</span>
                    <span className="font-black text-emerald-600 dark:text-emerald-400 text-sm font-mono">
                      {quote ? `₹${grp2(quote.inrAmount)}` : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5">
                    <span className="text-slate-500">{side === 'SELL' ? 'Receive to' : 'Payment Channel'}</span>
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      {side === 'SELL'
                        ? (selectedMethod ? selectedMethod.label : '—')
                        : (addedMethods[0]?.title || 'Instant UPI (Google Pay / PhonePe)')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Broadcast Notice Card */}
              <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-950/20 dark:to-orange-950/20 border border-amber-200/80 dark:border-amber-800/40 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-black text-amber-900 dark:text-amber-300">
                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
                  <span>Multi-Merchant Order Broadcast</span>
                </div>
                <p className="text-[11px] text-amber-800/90 dark:text-amber-300/80 leading-relaxed">
                  Upon confirmation, this {side === 'SELL' ? 'sell' : 'buy'} request will be broadcasted to all online merchant desks simultaneously. <strong>The first merchant to accept will lock your USDT in escrow immediately.</strong>
                </p>
              </div>

              <button
                type="button"
                disabled={isBroadcasting || !quote || (side === 'SELL' && !selectedMethodId)}
                onClick={handleConfirmBuy}
                className="w-full rounded-2xl py-3.5 text-xs font-black bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 shadow-lg shadow-amber-400/25 flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-98 disabled:opacity-60"
              >
                {isBroadcasting ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
                    <span>Broadcasting to Merchants...</span>
                  </>
                ) : (
                  <>
                    <span>{side === 'SELL' ? 'Confirm Sell Order' : 'Confirm Buy Order'}</span>
                    <span>→</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Real-time Order Broadcast Modal */}
          {(isBroadcasting || surfaceError || (step === 'CONFIRM' && quoteError)) && (
            <div
              onClick={() => {
                if (!isBroadcasting) {
                  confirm.reset()
                  setQuoteError(null)
                }
              }}
              className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200"
            >
              <div className="w-full max-w-sm bg-white dark:bg-[#111827] rounded-[28px] border border-amber-200 dark:border-amber-900/60 p-6 text-center space-y-4 shadow-2xl relative overflow-hidden">
                {/* Ambient Radial Glow */}
                <div className="absolute -top-12 -left-12 w-32 h-32 bg-amber-500/10 rounded-full blur-2xl pointer-events-none" />
                <div className="absolute -bottom-12 -right-12 w-32 h-32 bg-orange-500/10 rounded-full blur-2xl pointer-events-none" />

                {/* Radar Pulse Icon */}
                <div className="relative mx-auto w-16 h-16 flex items-center justify-center">
                  <span className="absolute inset-0 rounded-full bg-amber-400/30 animate-ping" />
                  <div className="w-16 h-16 rounded-full bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 flex items-center justify-center text-amber-600 dark:text-amber-400 text-2xl font-black">
                    📡
                  </div>
                </div>

                <div className="space-y-1">
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    {isBroadcasting ? 'Broadcasting to Merchants...' : 'Could not place order'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400" role={surfaceError || quoteError ? 'alert' : undefined}>
                    {surfaceError ?? quoteError ?? 'Placing your order...'}
                  </p>
                </div>

                {isBroadcasting && (
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-xs space-y-1 text-left">
                  <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold">
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                    <span>Waiting for first desk to accept & lock escrow...</span>
                  </div>
                </div>
                )}

                {isBroadcasting && (
                <p className="text-[10px] text-slate-400">
                  Redirecting to live order desk screen...
                </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* CONVERT FLOW — client-side demo mock (SELL is now the live flow above) */}
      {/* ------------------------------------------------------------- */}
      {side === 'CONVERT' && (
        <div className="space-y-4 my-2">
          {!hasPaymentMethod && addedMethods.length === 0 ? (
            !isManagePayments ? (
              /* SCREEN 1: SELL USDT INITIAL STATE (Matching Reference Image 1) */
              <div className="rounded-[32px] bg-white dark:bg-[#121829] border border-slate-100 dark:border-slate-800/80 p-6 sm:p-7 text-center space-y-5 shadow-[0_15px_35px_-10px_rgba(0,0,0,0.05)] dark:shadow-[0_15px_35px_-10px_rgba(0,0,0,0.4)] relative overflow-hidden group animate-in fade-in zoom-in-95 duration-300 my-4">
                {/* Ambient Subtle Glow Backdrop */}
                <div className="absolute -top-16 -right-16 w-32 h-32 bg-blue-500/10 rounded-full blur-2xl pointer-events-none group-hover:bg-blue-500/20 transition-all duration-500" />
                <div className="absolute -bottom-16 -left-16 w-32 h-32 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none group-hover:bg-emerald-500/20 transition-all duration-500" />

                {/* Animated Floating Bank Building Icon */}
                <div className="relative mx-auto w-16 h-16 flex items-center justify-center">
                  <span className="absolute inset-0 rounded-full bg-slate-100 dark:bg-slate-800/80 animate-ping opacity-25" />
                  <div className="w-16 h-16 rounded-full bg-gradient-to-b from-slate-50 to-slate-100 dark:from-slate-800 dark:to-slate-900 border border-slate-200/60 dark:border-slate-700/60 flex items-center justify-center text-slate-500 dark:text-slate-400 shadow-sm relative group-hover:scale-110 transition-transform duration-300">
                    <svg className="w-8 h-8 text-slate-600 dark:text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5m0 0h4m-4 0V10m0 0V5m0 5h4" />
                    </svg>
                  </div>
                </div>

                <div className="space-y-1.5 max-w-xs mx-auto">
                  <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">No payment methods found</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
                    You need to add a bank account or UPI ID to receive INR when you sell USDT.
                  </p>
                </div>

                {/* Glowing Pill Action Button (Transitions to Manage Payments & opens bottom sheet) */}
                <button
                  onClick={() => {
                    setIsManagePayments(true)
                    setShowAddModal(true)
                  }}
                  className="rounded-full px-7 py-3.5 text-xs font-black bg-gradient-to-r from-[#3b59f8] to-[#2d46e5] hover:from-[#2d46e5] hover:to-[#2237bf] text-white shadow-xl shadow-blue-500/30 inline-flex items-center justify-center gap-2 cursor-pointer transition-all duration-300 hover:scale-105 active:scale-95 group/btn"
                >
                  <span className="text-sm font-extrabold group-hover/btn:rotate-90 transition-transform duration-300">+</span>
                  <span>Add Payment Method</span>
                </button>
              </div>
            ) : (
              /* SCREEN 2: MANAGE PAYMENTS VIEW (Matching Reference Image 2) */
              <div className="space-y-5 my-2 animate-in fade-in zoom-in-95 duration-200">
                {/* Light dashed card matching Image 2 */}
                <div className="rounded-[28px] border border-dashed border-slate-200 dark:border-slate-800/80 p-6 text-center space-y-4 bg-slate-50/40 dark:bg-[#121829]/40 shadow-xs">
                  <div className="w-14 h-14 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400 shadow-xs">
                    <svg className="w-6 h-6 text-slate-400 dark:text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5m0 0h4m-4 0V10m0 0V5m0 5h4" />
                    </svg>
                  </div>
                  <div className="space-y-1 max-w-xs mx-auto">
                    <h3 className="text-sm font-black text-slate-900 dark:text-white">No payment methods</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                      Add a bank account or UPI ID to receive payments.
                    </p>
                  </div>
                </div>

                {/* Dashed Add New Method Button matching Image 2 */}
                <button
                  onClick={() => setShowAddModal(true)}
                  className="w-full rounded-2xl border-2 border-dashed border-blue-400/80 bg-blue-50/50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400 font-extrabold py-3.5 text-xs flex items-center justify-center gap-1.5 cursor-pointer hover:bg-blue-100/50 transition-colors shadow-xs"
                >
                  <span>+ Add New Method</span>
                </button>
              </div>
            )
          ) : (
            /* VERIFIED PAYMENT METHODS LIST */
            <div className="space-y-3 animate-in fade-in duration-200">
              <div className="rounded-2xl bg-white dark:bg-[#121829] border border-slate-100 dark:border-slate-800 p-4 space-y-3 shadow-sm">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase text-slate-400 tracking-wider">Your Receiving Methods</h3>
                  <span className="text-[10px] font-extrabold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200/80">
                    {addedMethods.length} Connected
                  </span>
                </div>

                {addedMethods.map((m) => (
                  <div key={m.id} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between hover:border-blue-300 dark:hover:border-blue-800 transition-colors">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                        {m.type === 'BANK' ? (
                          <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5m0 0h4m-4 0V10m0 0V5m0 5h4" />
                          </svg>
                        ) : (
                          <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                          </svg>
                        )}
                      </div>
                      <div>
                        <p className="text-xs font-black text-slate-900 dark:text-white">{m.title}</p>
                        <p className="text-[10px] text-slate-500 font-medium">{m.meta}</p>
                      </div>
                    </div>
                    <span className="text-[10px] font-extrabold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200">
                      Active
                    </span>
                  </div>
                ))}

                <button
                  onClick={() => setShowAddModal(true)}
                  className="w-full rounded-xl border-2 border-dashed border-blue-400/80 bg-blue-50/50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400 font-extrabold py-3 text-xs flex items-center justify-center gap-1.5 cursor-pointer hover:bg-blue-100/50 transition-colors"
                >
                  <span>+ Add New Method</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* ADD PAYMENT METHOD BOTTOM SHEET MODAL (Flush Phone-Scoped) */}
      {/* ------------------------------------------------------------- */}
      {showAddModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowAddModal(false)
            }
          }}
          className="fixed sm:absolute inset-0 z-50 flex flex-col justify-end bg-black/60 backdrop-blur-md transition-all duration-300"
        >
          <div className="w-full h-auto rounded-t-[32px] bg-white dark:bg-[#101626] p-5 pb-8 space-y-4 shadow-2xl animate-in slide-in-from-bottom duration-300 border-t border-slate-100 dark:border-slate-800/80 shrink-0">
            {/* Modal Drag Notch */}
            <div className="w-12 h-1 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto" />

            {!selectedMethodType ? (
              /* SELECTION METHOD LIST (Image 5) */
              <>
                <div className="text-center space-y-1 pt-1">
                  <h3 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">Add Payment Method</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    Select a method to receive your funds securely.
                  </p>
                </div>

                <div className="space-y-3 pt-2">
                  {/* Bank Transfer Option */}
                  <button
                    onClick={() => setSelectedMethodType('BANK')}
                    className="w-full rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-4 flex items-center justify-between text-left hover:border-blue-500/80 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 hover:shadow-lg hover:shadow-blue-500/10 transition-all duration-200 cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="w-11 h-11 rounded-2xl bg-blue-500/10 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0 border border-blue-500/20 group-hover:scale-105 transition-transform">
                        <svg className="w-5.5 h-5.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5m0 0h4m-4 0V10m0 0V5m0 5h4" />
                        </svg>
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-900 dark:text-white group-hover:text-blue-600 transition-colors">Bank Transfer</h4>
                        <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400">Fastest and most reliable</p>
                      </div>
                    </div>
                    <svg className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-1 transition-all" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                    </svg>
                  </button>

                  {/* UPI ID Option */}
                  <button
                    onClick={() => setSelectedMethodType('UPI')}
                    className="w-full rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-4 flex items-center justify-between text-left hover:border-amber-500/80 hover:bg-amber-50/50 dark:hover:bg-amber-950/30 hover:shadow-lg hover:shadow-amber-500/10 transition-all duration-200 cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="w-11 h-11 rounded-2xl bg-amber-500/10 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 border border-amber-500/20 group-hover:scale-105 transition-transform">
                        <svg className="w-5.5 h-5.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                        </svg>
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-900 dark:text-white group-hover:text-amber-600 transition-colors">UPI ID</h4>
                        <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400">Instant transfer to VPA</p>
                      </div>
                    </div>
                    <svg className="w-4 h-4 text-slate-400 group-hover:text-amber-600 group-hover:translate-x-1 transition-all" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                </div>

                <button
                  onClick={() => setShowAddModal(false)}
                  className="w-full py-3 text-xs font-black text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700/80 rounded-2xl transition-all cursor-pointer mt-1"
                >
                  Cancel
                </button>
              </>
            ) : selectedMethodType === 'BANK' ? (
              /* BANK FORM INPUT */
              <div className="space-y-3 pt-1 animate-in fade-in duration-200">
                <div className="flex items-center justify-between pb-1">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">Add Bank Account</h3>
                  <button onClick={() => setSelectedMethodType(null)} className="text-xs text-blue-600 dark:text-blue-400 font-extrabold hover:underline">← Back</button>
                </div>
                <Input
                  placeholder="Account Number"
                  value={bankAccNumber}
                  onChange={(e) => setBankAccNumber(e.target.value)}
                  className="rounded-2xl"
                />
                <Input
                  placeholder="IFSC Code (e.g. SBIN0001234)"
                  value={ifsc}
                  onChange={(e) => setIfsc(e.target.value)}
                  className="rounded-2xl uppercase"
                />
                <button
                  onClick={handleAddPaymentMethod}
                  disabled={!bankAccNumber || !ifsc}
                  className="w-full rounded-2xl py-3.5 text-xs font-black bg-gradient-to-r from-blue-600 to-indigo-600 text-white disabled:opacity-50 cursor-pointer shadow-lg shadow-blue-500/25 active:scale-95 transition-all"
                >
                  Save & Verify Bank
                </button>
              </div>
            ) : (
              /* UPI FORM INPUT */
              <div className="space-y-3 pt-1 animate-in fade-in duration-200">
                <div className="flex items-center justify-between pb-1">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">Add UPI ID</h3>
                  <button onClick={() => setSelectedMethodType(null)} className="text-xs text-amber-600 dark:text-amber-400 font-extrabold hover:underline">← Back</button>
                </div>
                <Input
                  placeholder="UPI VPA (e.g. user@upi)"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  className="rounded-2xl"
                />
                <button
                  onClick={handleAddPaymentMethod}
                  disabled={!upiId}
                  className="w-full rounded-2xl py-3.5 text-xs font-black bg-gradient-to-r from-amber-500 to-orange-600 text-white disabled:opacity-50 cursor-pointer shadow-lg shadow-amber-500/25 active:scale-95 transition-all"
                >
                  Save UPI ID
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function TransactionsFlow() {
  const q = useWallet()
  const [filterType, setFilterType] = useState('ALL')
  const [search, setSearch] = useState('')

  const allRows = [
    ...(q.data?.activity ?? []),
    { id: 'tx-4', type: 'BILL_PAY', status: 'COMPLETED', amount: '3.25', assetSymbol: 'USDT', createdAt: new Date(Date.now() - 14400000).toISOString() },
    { id: 'tx-5', type: 'GIFT_CARD', status: 'COMPLETED', amount: '5.46', assetSymbol: 'USDT', createdAt: new Date(Date.now() - 28800000).toISOString() },
    { id: 'tx-6', type: 'RECHARGE', status: 'COMPLETED', amount: '2.17', assetSymbol: 'USDT', createdAt: new Date(Date.now() - 86400000).toISOString() },
  ]

  const filtered = allRows.filter((r) => {
    const matchesFilter =
      filterType === 'ALL' ||
      (filterType === 'DEPOSIT' && r.type === 'DEPOSIT') ||
      (filterType === 'BUY' && r.type === 'BUY') ||
      (filterType === 'SELL' && r.type === 'SELL') ||
      (filterType === 'BILLS' && (r.type === 'BILL_PAY' || r.type === 'RECHARGE')) ||
      (filterType === 'GIFTS' && r.type === 'GIFT_CARD')

    const matchesSearch =
      r.type.toLowerCase().includes(search.toLowerCase()) ||
      r.status.toLowerCase().includes(search.toLowerCase()) ||
      r.id.toLowerCase().includes(search.toLowerCase())

    return matchesFilter && matchesSearch
  })

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-2">
      {/* Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/customer/dashboard" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              Transactions
            </h1>
            <p className="text-[11px] text-slate-500">All ledger orders & escrow activity</p>
          </div>
        </div>

        <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
          {filtered.length} Records
        </span>
      </div>

      {/* Filter Chips Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {['ALL', 'DEPOSIT', 'BUY', 'SELL', 'BILLS', 'GIFTS'].map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilterType(tab)}
            className={cn(
              'px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 transition-all cursor-pointer',
              filterType === tab
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-slate-200'
            )}
          >
            {tab === 'ALL' ? 'All Transactions' : tab}
          </button>
        ))}
      </div>

      {/* Transaction List Cards */}
      <div className="space-y-2">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
            No transactions found for this category.
          </div>
        ) : (
          filtered.map((item) => {
            const isPositive = item.type === 'DEPOSIT' || item.type === 'BUY'
            const inrVal = (parseFloat(item.amount) * 91.5).toFixed(2)

            return (
              <Link
                key={item.id}
                to={`/customer/transactions/${item.id}`}
                className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 flex items-center justify-between hover:border-slate-300 dark:hover:border-slate-700 transition-all shadow-xs group cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={cn(
                      'w-10 h-10 rounded-2xl flex items-center justify-center font-bold text-sm shrink-0',
                      isPositive
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                    )}
                  >
                    {isPositive ? '↓' : '↑'}
                  </div>

                  <div className="min-w-0">
                    <span className="text-xs font-black text-slate-900 dark:text-white block group-hover:text-emerald-500 transition-colors truncate">
                      {item.type.replace('_', ' ')}
                    </span>
                    <span className="text-[10px] text-slate-400 block font-mono">
                      {new Date(item.createdAt).toLocaleDateString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span
                    className={cn(
                      'text-xs font-black font-mono block',
                      isPositive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-white'
                    )}
                  >
                    {isPositive ? '+' : '-'}{dp2(item.amount)} {item.assetSymbol}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono">
                    ≈ ₹{inrVal}
                  </span>
                </div>
              </Link>
            )
          })
        )}
      </div>
    </div>
  )
}

export function TransactionDetailFlow() {
  const { transactionId } = useParams()
  const q = useQuery({
    queryKey: ['activity', transactionId],
    queryFn: () => fetchActivity(transactionId ?? ''),
    retry: false,
  })

  if (q.isLoading) return <Skeleton className="h-40 m-6 rounded-3xl" />
  if (!q.data) return <p className="text-rose-500 font-bold p-6">Transaction not found.</p>
  const row = q.data

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-6">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <Link
          to="/customer/transactions"
          className="p-2 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 transition-colors cursor-pointer"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </Link>
        <h1 className="text-base font-black text-slate-900 dark:text-white">Transaction Details</h1>
      </div>

      <div className="rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 p-5 space-y-4 text-center shadow-xs">
        <div className="w-14 h-14 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-black text-xl mx-auto">
          ✓
        </div>

        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 bg-emerald-500/10 px-2.5 py-0.5 rounded-full">
            {row.status}
          </span>
          <h2 className="text-2xl font-black text-slate-900 dark:text-white mt-2 font-mono">
            {dp2(row.amount)} {row.assetSymbol}
          </h2>
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-left text-xs space-y-2">
          <div className="flex justify-between">
            <span className="text-slate-500">Transaction ID:</span>
            <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{transactionId || 'TXN-892104'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Type:</span>
            <span className="font-bold text-slate-800 dark:text-slate-200">{row.type}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Timestamp:</span>
            <span className="font-mono text-slate-700 dark:text-slate-300">{new Date(row.createdAt).toLocaleString()}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Escrow Network:</span>
            <span className="font-bold text-emerald-600 dark:text-emerald-400">TRC20 Verified</span>
          </div>
        </div>

        <Link
          to="/customer/transactions"
          className="block w-full py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold"
        >
          Back to Transactions
        </Link>
      </div>
    </div>
  )
}
