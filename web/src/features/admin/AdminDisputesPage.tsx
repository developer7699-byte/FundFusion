import { useState } from 'react'
import {
  Scale,
  CheckCircle2,
  XCircle,
  User,
  Store,
  MessageSquare,
  X,
  Search,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { cn } from '@/lib/utils'
import { fetchDisputes, type AdminDispute } from './admin-adapter'
import { AdminLoadError } from './AdminLoadError'
import { dp2, grp2 } from '../customer/wallet-adapter'

// Engine `disputeStatus`: OPEN and UNDER_REVIEW are both still active; the
// admin queue returns exactly those two. RESOLVED_CUSTOMER, RESOLVED_MERCHANT
// and CLOSED are terminal.
const isActiveDispute = (status: string) => status === 'OPEN' || status === 'UNDER_REVIEW'

export function AdminDisputes() {
  const q = useQuery({ queryKey: ['admin', 'disputes'], queryFn: fetchDisputes })
  const disputes = q.data ?? []
  const activeDisputesCount = disputes.filter((d) => isActiveDispute(d.status)).length
  const [filter, setFilter] = useState<'ACTIVE' | 'RESOLVED' | 'ALL'>('ACTIVE')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedDispute, setSelectedDispute] = useState<AdminDispute | null>(null)
  const [rulingAction, setRulingAction] = useState<'RELEASE_TO_BUYER' | 'REFUND_TO_MERCHANT' | null>(null)
  const [rulingNote, setRulingNote] = useState('')
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const filteredDisputes = disputes.filter((d) => {
    if (filter === 'ACTIVE') {
      if (!isActiveDispute(d.status)) return false
    } else if (filter === 'RESOLVED') {
      if (isActiveDispute(d.status)) return false
    }

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase()
      return (
        d.id.toLowerCase().includes(query) ||
        d.orderId.toLowerCase().includes(query) ||
        d.customerId.toLowerCase().includes(query) ||
        (d.merchantUserId ?? '').toLowerCase().includes(query) ||
        (d.utr ?? '').toLowerCase().includes(query)
      )
    }
    return true
  })

  // Demo only: v1 resolve moves escrow and needs an Idempotency-Key + admin
  // guard. Per the "reads live, Demo writes" decision it is NOT wired here.
  const handleConfirmRuling = (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedDispute || !rulingAction) return
    showToast('Demo only — dispute resolution is not wired on this build.')
    setSelectedDispute(null)
    setRulingAction(null)
    setRulingNote('')
  }

  if (q.isError) return <AdminLoadError error={q.error} />

  return (
    <div className="space-y-6">
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-white flex items-center gap-2.5">
            <Scale className="w-6 h-6 text-rose-500" />
            <span>P2P Escrow Arbitration & Dispute Resolution</span>
          </h1>
          <p className="text-xs text-slate-400">
            Platform judicial desk for escrow multi-sig releases, fraudulent UTR claims, and refund executions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-3 py-1.5 rounded-full bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-black flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
            <span>{activeDisputesCount} Active Disputes</span>
          </span>
        </div>
      </div>

      {/* Filter Tabs & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex p-1 rounded-2xl bg-slate-900 border border-slate-800 gap-1 text-xs font-bold">
          <button
            type="button"
            onClick={() => setFilter('ACTIVE')}
            className={cn(
              'px-4 py-2 rounded-xl transition-all cursor-pointer flex items-center gap-1.5',
              filter === 'ACTIVE'
                ? 'bg-rose-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            )}
          >
            <span>Active Disputes</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-950/40 text-white">
              {disputes.filter((d) => isActiveDispute(d.status)).length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setFilter('RESOLVED')}
            className={cn(
              'px-4 py-2 rounded-xl transition-all cursor-pointer',
              filter === 'RESOLVED'
                ? 'bg-slate-800 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            )}
          >
            Resolved ({disputes.filter((d) => !isActiveDispute(d.status)).length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('ALL')}
            className={cn(
              'px-4 py-2 rounded-xl transition-all cursor-pointer',
              filter === 'ALL'
                ? 'bg-slate-800 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            )}
          >
            All ({disputes.length})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search dispute, order, buyer..."
            className="w-full pl-9 pr-4 py-2 rounded-2xl bg-slate-900 border border-slate-800 text-xs font-semibold text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-rose-500/40"
          />
        </div>
      </div>

      {/* Disputes List */}
      <div className="space-y-4">
        {q.isSuccess && filteredDisputes.length === 0 ? (
          <div className="p-12 text-center rounded-3xl bg-slate-900/40 border border-slate-800 space-y-3">
            <div className="w-12 h-12 rounded-full bg-emerald-500/10 text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-black text-white">Zero Pending Disputes Found</h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              All peer-to-peer escrow trades are currently settling cleanly across verified bank and UPI channels.
            </p>
          </div>
        ) : (
          filteredDisputes.map((disp) => (
            <div
              key={disp.id}
              className="p-5 sm:p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-4 relative overflow-hidden"
            >
              {/* Top Row: Case Meta */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-rose-500/10 text-rose-400 flex items-center justify-center font-black">
                    <Scale className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-black text-sm text-white">{disp.id}</span>
                      <span className="text-slate-500">·</span>
                      <span className="font-mono text-xs text-slate-400">Order #{disp.orderId}</span>
                    </div>
                    <p className="text-[11px] text-slate-500">{new Date(disp.createdAt).toLocaleString('en-IN')}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      'px-3 py-1 rounded-full text-xs font-black',
                      disp.status === 'OPEN' && 'bg-rose-500/15 text-rose-400 border border-rose-500/30 animate-pulse',
                      disp.status === 'UNDER_REVIEW' && 'bg-amber-500/15 text-amber-400 border border-amber-500/30',
                      disp.status === 'RESOLVED_CUSTOMER' && 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30',
                      disp.status === 'RESOLVED_MERCHANT' && 'bg-amber-500/15 text-amber-400 border border-amber-500/30',
                      disp.status === 'CLOSED' && 'bg-slate-800 text-slate-400 border border-slate-700'
                    )}
                  >
                    {disp.status === 'OPEN' ? 'ARBITRATION ACTIVE' : disp.status}
                  </span>
                </div>
              </div>

              {/* Two Parties & Trade Amounts */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                {/* Buyer */}
                <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/80 space-y-1">
                  <div className="flex items-center gap-1.5 text-slate-400 font-bold uppercase text-[10px]">
                    <User className="w-3.5 h-3.5 text-blue-400" />
                    <span>Buyer (Claiming Paid)</span>
                  </div>
                  <p className="font-bold text-white text-sm truncate">{disp.buyerName ?? disp.customerId}</p>
                  <p className="text-slate-500 font-mono text-[11px] inline-flex items-center gap-1">Paid via <DemoBadge /></p>
                </div>

                {/* Merchant */}
                <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/80 space-y-1">
                  <div className="flex items-center gap-1.5 text-slate-400 font-bold uppercase text-[10px]">
                    <Store className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Merchant (Escrow Holder)</span>
                  </div>
                  <p className="font-bold text-white text-sm truncate">{disp.merchantName ?? disp.merchantUserId ?? 'Unassigned'}</p>
                  <p className="text-slate-500 font-mono text-[11px]">UTR Claim: {disp.utr || 'None'}</p>
                </div>

                {/* Amount in Dispute */}
                <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/80 space-y-1">
                  <div className="text-slate-400 font-bold uppercase text-[10px]">Locked Escrow</div>
                  <p className="font-mono font-black text-emerald-400 text-sm">
                    {dp2(disp.usdtAmount)} USDT
                  </p>
                  <p className="text-slate-400 font-mono text-[11px]">
                    ₹{grp2(disp.inrAmount)} (Rate: ₹{grp2(disp.customerRate)})
                  </p>
                </div>
              </div>

              {/* Dispute Reason & Chat Transcript */}
              <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2 text-xs">
                <div className="space-y-1">
                  <span className="text-[10px] font-black uppercase tracking-wider text-rose-400">
                    Dispute Reason Stated:
                  </span>
                  <p className="text-slate-200 leading-relaxed font-medium">{disp.reason}</p>
                </div>

                <div className="pt-2 border-t border-slate-900 space-y-1">
                  <span className="text-[10px] font-bold text-slate-400 flex items-center gap-1">
                    <MessageSquare className="w-3 h-3 text-indigo-400" />
                    <span className="inline-flex items-center gap-1">Trade chat transcript <DemoBadge /></span>
                  </span>
                </div>

                {disp.outcome && (
                  <div className="pt-2 border-t border-slate-900 text-emerald-400 text-xs">
                    <span className="font-black block uppercase text-[10px]">Admin Ruling Recorded:</span>
                    <p className="font-medium">{disp.outcome}</p>
                    {disp.resolvedAt && (
                      <span className="text-[10px] text-slate-500 font-mono">
                        Resolved: {new Date(disp.resolvedAt).toLocaleString('en-IN')}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Action Buttons for open disputes — Demo: resolve not wired */}
              {isActiveDispute(disp.status) && (
                <div className="flex flex-col sm:flex-row items-center justify-end gap-2.5 pt-2">
                  <span className="mr-auto"><DemoBadge /></span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDispute(disp)
                      setRulingAction('REFUND_TO_MERCHANT')
                    }}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer border border-amber-500/20"
                  >
                    <XCircle className="w-4 h-4 text-amber-400" />
                    <span>Refund Escrow to Merchant</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDispute(disp)
                      setRulingAction('RELEASE_TO_BUYER')
                    }}
                    className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center justify-center gap-1.5 transition-all shadow-md shadow-emerald-600/30 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Force Release {dp2(disp.usdtAmount)} USDT to Buyer</span>
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Arbitration Ruling Execution Modal */}
      {selectedDispute && rulingAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-200">
          <form
            onSubmit={handleConfirmRuling}
            className="w-full max-w-md bg-slate-900 rounded-3xl border border-slate-800 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className={cn(
                  'w-8 h-8 rounded-xl flex items-center justify-center font-bold',
                  rulingAction === 'RELEASE_TO_BUYER' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-400'
                )}>
                  <Scale className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-white">Execute Arbitration Ruling</h3>
                  <p className="text-xs text-slate-400">Case {selectedDispute.id} · Order #{selectedDispute.orderId}</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedDispute(null)
                  setRulingAction(null)
                }}
                className="p-1.5 rounded-full text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5 text-xs">
              <span className="text-[10px] font-black uppercase text-slate-500">Ruling Execution Summary:</span>
              <p className="text-white font-bold">
                {rulingAction === 'RELEASE_TO_BUYER'
                  ? `Release ${dp2(selectedDispute.usdtAmount)} USDT to Buyer ${selectedDispute.buyerName ?? selectedDispute.customerId}`
                  : `Refund ${dp2(selectedDispute.usdtAmount)} USDT back to Merchant ${selectedDispute.merchantName ?? selectedDispute.merchantUserId ?? 'Unassigned'}`}
              </p>
              <p className="text-[11px] text-slate-400">
                INR Transaction Amount: ₹{grp2(selectedDispute.inrAmount)} (UTR: {selectedDispute.utr || 'N/A'})
              </p>
              <p className="text-[11px] text-amber-400 inline-flex items-center gap-1">
                <DemoBadge /> resolution is not wired on this build
              </p>
            </div>

            <div className="space-y-1.5 text-xs">
              <label className="font-bold text-slate-300">
                Official Judicial / Bank Verification Note *
              </label>
              <textarea
                value={rulingNote}
                onChange={(e) => setRulingNote(e.target.value)}
                placeholder="e.g. Bank statement reviewed, UTR credited to merchant HDFC account on 13/11. Release approved."
                rows={3}
                required
                className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-white font-medium text-xs placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedDispute(null)
                  setRulingAction(null)
                }}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs"
              >
                Cancel
              </button>

              <button
                type="submit"
                className={cn(
                  'flex-1 py-2.5 rounded-xl text-white font-black text-xs shadow-md transition-all',
                  rulingAction === 'RELEASE_TO_BUYER'
                    ? 'bg-emerald-600 hover:bg-emerald-500 shadow-emerald-600/30'
                    : 'bg-amber-600 hover:bg-amber-500 shadow-amber-600/30'
                )}
              >
                Confirm & Execute Ruling
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

