import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  ShieldAlert,
  XCircle,
} from 'lucide-react'
import { ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { dp2 } from '../customer/wallet-adapter'
import {
  approveWithdrawal,
  fetchAdminWithdrawals,
  rejectWithdrawal,
  type AdminWithdrawal,
} from './admin-adapter'
import { AdminLoadError } from './AdminLoadError'
import { AdminModal } from './AdminModal'
import { AdminSearchInput, AdminStatusPill } from './AdminUi'

type ReviewDecision = 'APPROVE' | 'REJECT'

function bscScanAddressUrl(address: string, networkCode?: string): string {
  const host = networkCode === 'BSC_TESTNET' ? 'testnet.bscscan.com' : 'bscscan.com'
  return `https://${host}/address/${address}`
}

export function AdminWithdrawalsSection() {
  const { user } = useAuth()
  const qc = useQueryClient()
  const canReview = !!user?.roles.includes('SUPER_ADMIN')

  const q = useQuery({
    queryKey: ['admin', 'withdrawals'],
    queryFn: fetchAdminWithdrawals,
  })
  const rows = q.data ?? []

  const [searchQuery, setSearchQuery] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [target, setTarget] = useState<AdminWithdrawal | null>(null)
  const [decision, setDecision] = useState<ReviewDecision>('APPROVE')
  const [reason, setReason] = useState('')
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const copyAddr = (id: string, addr: string) => {
    navigator.clipboard?.writeText(addr)
    setCopiedId(id)
    setTimeout(() => setCopiedId(null), 2000)
  }

  const openModal = (w: AdminWithdrawal, d: ReviewDecision) => {
    setTarget(w)
    setDecision(d)
    setReason('')
    setReviewError(null)
  }

  const closeModal = () => {
    setTarget(null)
    setReason('')
    setReviewError(null)
  }

  const reviewMutation = useMutation({
    mutationFn: (input: { id: string; decision: ReviewDecision; reason: string }) =>
      input.decision === 'APPROVE'
        ? approveWithdrawal(input.id, input.reason)
        : rejectWithdrawal(input.id, input.reason),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['admin', 'withdrawals'] })
      void qc.invalidateQueries({ queryKey: ['admin', 'overview'] })
      closeModal()
      showToast(
        vars.decision === 'APPROVE'
          ? 'Withdrawal approved for on-chain dispatch.'
          : 'Withdrawal rejected — locked funds returned via compensating journal.',
      )
    },
    onError: (err: unknown) => {
      setReviewError(err instanceof ApiError ? err.message : 'Review decision did not post.')
    },
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!target || !canReview) return
    if (!reason.trim()) {
      setReviewError('A typed reason is mandatory for withdrawal decisions (PRD §9.4).')
      return
    }
    setReviewError(null)
    reviewMutation.mutate({ id: target.id, decision, reason: reason.trim() })
  }

  const filtered = rows.filter((w) => {
    if (!searchQuery.trim()) return true
    const s = searchQuery.toLowerCase()
    return (
      w.id.toLowerCase().includes(s) ||
      (w.email ?? '').toLowerCase().includes(s) ||
      w.address.toLowerCase().includes(s) ||
      w.accountId.toLowerCase().includes(s)
    )
  })

  if (q.isError) return <AdminLoadError error={q.error} />

  return (
    <section className="space-y-4">
      {toastMessage && <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />}

      <div className="rounded-2xl border border-nx-border bg-nx-card shadow-sm overflow-hidden">
        {/* Section Header */}
        <div className="border-b border-nx-border px-5 py-4 bg-nx-surface/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <ArrowUpRight className="w-4 h-4 text-amber-500 shrink-0" />
              <h2 className="text-base font-bold text-nx-text">
                Live Withdrawal Review Queue
              </h2>
              <span className="rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider">
                LIVE ENGINE
              </span>
              <span
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-[10px] font-black font-mono border',
                  rows.length > 0
                    ? 'bg-amber-500/15 text-amber-500 border-amber-500/30 animate-pulse'
                    : 'bg-nx-surface text-nx-muted border-nx-border',
                )}
              >
                {rows.length} Queued
              </span>
            </div>
            <p className="text-xs text-nx-muted mt-0.5">
              Withdrawals above auto-approve limits wait in <span className="font-mono">LOCKED</span> until reviewed (oldest first, PRD §8.4).
            </p>
          </div>

          <AdminSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search user email, BEP-20 address, ID..."
          />
        </div>

        {/* Loading State */}
        {q.isPending ? (
          <div className="p-5 space-y-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <div className="w-11 h-11 rounded-full bg-emerald-500/10 text-emerald-500 mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-black text-nx-text">
              {rows.length === 0 ? 'No Queued Withdrawals Awaiting Review' : 'No Matching Withdrawals'}
            </h3>
            <p className="text-xs text-nx-muted max-w-md mx-auto">
              {rows.length === 0
                ? 'All withdrawals within auto-approve ceilings and risk caps are settling automatically.'
                : 'Try clearing or adjusting your search query.'}
            </p>
          </div>
        ) : (
          <>
          {/* Mobile Cards */}
          <div className="md:hidden divide-y divide-nx-border">
            {filtered.map((w) => (
              <div key={w.id} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-nx-text block">{w.displayId}</span>
                    <span className="text-[10px] text-nx-muted font-mono">
                      {new Date(w.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <AdminStatusPill status={w.status} />
                </div>

                <div className="p-3 rounded-xl bg-nx-surface/60 border border-nx-border space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-nx-text truncate">{w.email ?? 'Unknown email'}</span>
                    <span className="font-mono font-black text-nx-mint shrink-0">{dp2(w.amount)} USDT</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-nx-muted gap-2">
                    <span className="truncate">
                      {w.address.slice(0, 8)}…{w.address.slice(-6)}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyAddr(w.id, w.address)}
                        aria-label="Copy destination address"
                        className="p-1 text-nx-muted hover:text-nx-text cursor-pointer"
                      >
                        {copiedId === w.id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                      <a
                        href={bscScanAddressUrl(w.address, w.networkCode)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="View address on BscScan"
                        className="p-1 text-nx-accent"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                </div>

                {canReview ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => openModal(w, 'REJECT')}
                      className="flex-1 py-2 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-500 font-bold text-[11px] cursor-pointer"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      onClick={() => openModal(w, 'APPROVE')}
                      className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[11px] cursor-pointer"
                    >
                      Approve
                    </button>
                  </div>
                ) : (
                  <p className="text-[10px] text-nx-muted font-semibold flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                    SUPER_ADMIN only — escalate
                  </p>
                )}
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto no-scrollbar">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-nx-border text-nx-muted font-bold uppercase text-[10px] tracking-wider bg-nx-surface/40">
                  <th scope="col" className="py-3 pl-5">Withdrawal / Requested</th>
                  <th scope="col" className="py-3">Account Owner</th>
                  <th scope="col" className="py-3">Amount &amp; Fee</th>
                  <th scope="col" className="py-3">Destination (BEP-20)</th>
                  <th scope="col" className="py-3">Status</th>
                  <th scope="col" className="py-3 text-right pr-5">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nx-border font-medium">
                {filtered.map((w) => (
                  <tr key={w.id} className="hover:bg-nx-surface/40 transition-colors">
                    <td className="py-3.5 pl-5">
                      <span className="font-mono font-bold text-nx-text block">
                        {w.displayId}
                      </span>
                      <span className="text-[10px] text-nx-muted font-mono">
                        {new Date(w.createdAt).toLocaleString()}
                      </span>
                    </td>

                    <td className="py-3.5">
                      <span className="font-bold text-nx-text block truncate max-w-[190px]">
                        {w.email ?? 'Unknown email'}
                      </span>
                      <span className="text-[10px] text-nx-muted font-mono">
                        acct:{w.accountDisplayId}
                      </span>
                    </td>

                    <td className="py-3.5 font-mono">
                      <span className="font-black text-nx-mint block">
                        {dp2(w.amount)} USDT
                      </span>
                      <span className="text-[10px] text-nx-muted">
                        Fee: {dp2(w.fee)} USDT
                      </span>
                    </td>

                    <td className="py-3.5">
                      <div className="flex items-center gap-1.5 font-mono text-nx-text">
                        <span>
                          {w.address.slice(0, 8)}…{w.address.slice(-6)}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyAddr(w.id, w.address)}
                          aria-label="Copy destination address"
                          className="p-1 text-nx-muted hover:text-nx-text cursor-pointer"
                        >
                          {copiedId === w.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <a
                          href={bscScanAddressUrl(w.address, w.networkCode)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="View address on BscScan"
                          className="p-1 text-nx-accent hover:opacity-80"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </td>

                    <td className="py-3.5">
                      <AdminStatusPill status={w.status} />
                    </td>

                    <td className="py-3.5 text-right pr-5 whitespace-nowrap">
                      {canReview ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openModal(w, 'REJECT')}
                            className="px-2.5 py-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-500 hover:bg-rose-500/20 font-bold text-[11px] transition-colors cursor-pointer"
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            onClick={() => openModal(w, 'APPROVE')}
                            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[11px] shadow-xs transition-colors cursor-pointer"
                          >
                            Approve
                          </button>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] text-nx-muted font-semibold">
                          <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                          SUPER_ADMIN only — escalate
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* Review Confirmation Modal */}
      <AdminModal
        open={!!target}
        onClose={closeModal}
        title={decision === 'APPROVE' ? 'Approve Queued Withdrawal' : 'Reject Queued Withdrawal'}
        subtitle={target ? `${dp2(target.amount)} USDT · ${target.email ?? target.accountId}` : undefined}
        icon={
          decision === 'APPROVE' ? (
            <CheckCircle2 className="w-5 h-5" />
          ) : (
            <XCircle className="w-5 h-5" />
          )
        }
        iconClassName={
          decision === 'APPROVE'
            ? 'bg-emerald-500/15 text-emerald-500'
            : 'bg-rose-500/15 text-rose-500'
        }
        maxWidth="md"
      >
        {target && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-nx-surface border border-nx-border space-y-1.5 text-xs font-mono">
              <div className="flex justify-between gap-2">
                <span className="text-nx-muted">User:</span>
                <span className="font-bold text-nx-text truncate">{target.email ?? target.accountId}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-nx-muted">Amount:</span>
                <span className="font-black text-nx-mint">{dp2(target.amount)} USDT</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-nx-muted">Network Fee:</span>
                <span className="text-nx-text">{dp2(target.fee)} USDT</span>
              </div>
              <div className="pt-1 border-t border-nx-border">
                <span className="text-nx-muted block text-[10px]">Destination Address (BEP-20):</span>
                <span className="text-nx-text break-all text-[11px]">{target.address}</span>
              </div>
            </div>

            <p className="text-xs text-nx-muted leading-relaxed">
              {decision === 'APPROVE'
                ? 'Approving clears this withdrawal for on-chain broadcast on the next sweep cycle. Funds remain locked until confirmed.'
                : 'Rejecting posts a compensating journal returning locked USDT + fee to the user’s available balance (PRD §5.1).'}
            </p>

            <div className="space-y-1.5">
              <label
                htmlFor="withdrawal-review-reason"
                className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted"
              >
                Audit Reason (Mandatory)
              </label>
              <textarea
                id="withdrawal-review-reason"
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Allowlisted cold wallet verified, cooldown elapsed, and velocity caps checked."
                className="w-full rounded-xl border border-nx-border bg-nx-bg p-3 text-xs text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-nx-accent"
              />
            </div>

            {reviewError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs font-bold">
                {reviewError}
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row gap-2 pt-1">
              <button
                type="button"
                onClick={closeModal}
                className="flex-1 rounded-xl border border-nx-border bg-nx-surface py-2.5 text-xs font-bold text-nx-text hover:opacity-85 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!reason.trim() || reviewMutation.isPending}
                className={cn(
                  'flex-1 rounded-xl py-2.5 text-xs font-black text-white shadow-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
                  decision === 'APPROVE'
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : 'bg-rose-600 hover:bg-rose-500',
                )}
              >
                {reviewMutation.isPending
                  ? 'Submitting...'
                  : decision === 'APPROVE'
                    ? 'Confirm & Approve'
                    : 'Confirm & Reject'}
              </button>
            </div>
          </form>
        )}
      </AdminModal>
    </section>
  )
}
