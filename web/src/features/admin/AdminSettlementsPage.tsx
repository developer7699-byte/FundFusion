import { useState } from 'react'
import { Building2, XCircle } from 'lucide-react'
import { useAdminStore, type AdminSettlement } from '@/lib/admin-store'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { AdminModal } from './AdminModal'
import { AdminFilterTabs, AdminPageHeader, AdminSearchInput, AdminStatusPill, AdminToolbar } from './AdminUi'

export function AdminSettlements() {
  const { settlements, approveSettlement, rejectSettlement, pendingSettlementsCount } = useAdminStore()
  const [filter, setFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [rejectTarget, setRejectTarget] = useState<AdminSettlement | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [rejectError, setRejectError] = useState<string | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const filteredSettlements = settlements.filter((s) => {
    if (filter !== 'ALL' && s.status !== filter) return false
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      return (
        s.id.toLowerCase().includes(q) ||
        s.merchantName.toLowerCase().includes(q) ||
        s.bankName.toLowerCase().includes(q) ||
        (s.utr && s.utr.toLowerCase().includes(q))
      )
    }
    return true
  })

  const handleConfirmReject = (e: React.FormEvent) => {
    e.preventDefault()
    if (!rejectTarget) return
    if (!rejectReason.trim()) {
      setRejectError('A typed rejection reason is required (PRD §9.4).')
      return
    }
    rejectSettlement(rejectTarget.id, rejectReason.trim())
    showToast(`Demo: Settlement ${rejectTarget.id} rejected with recorded reason`)
    setRejectTarget(null)
    setRejectReason('')
    setRejectError(null)
  }

  return (
    <div className="space-y-6">
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Header */}
      <AdminPageHeader
        icon={<Building2 className="w-5 h-5" />}
        tone="blue"
        title="Merchant Bank Payouts & Fiat Settlement Queue"
        badge={<DemoBadge />}
        subtitle="Simulated outbound RTGS, IMPS, and NEFT payout queue (client-side store preview)."
        right={
          <span className="px-3 py-1.5 rounded-full bg-nx-surface border border-nx-border text-xs font-mono text-nx-muted">
            Pending Approval: <strong className="text-blue-500">{pendingSettlementsCount}</strong>
          </span>
        }
      />

      {/* Filter Tabs & Search */}
      <AdminToolbar
        left={
          <AdminFilterTabs
            value={filter}
            onChange={setFilter}
            options={(['ALL', 'PENDING', 'APPROVED', 'REJECTED'] as const).map((st) => ({
              value: st,
              label: st,
              count: st === 'ALL' ? settlements.length : settlements.filter((s) => s.status === st).length,
            }))}
          />
        }
        right={
          <AdminSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search settlement, merchant, bank..."
            className="w-full"
          />
        }
      />

      {/* Settlements List (Mobile Cards + Desktop Table) */}
      <div className="rounded-2xl bg-nx-card border border-nx-border shadow-sm overflow-hidden">
        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-nx-border">
          {filteredSettlements.length === 0 ? (
            <p className="p-10 text-center text-xs text-nx-muted">No bank settlement requests match this filter.</p>
          ) : (
            filteredSettlements.map((s) => (
              <div key={s.id} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono font-bold text-nx-text block">{s.id}</span>
                    <span className="text-[10px] text-nx-muted">{s.requestedAt}</span>
                  </div>
                  <AdminStatusPill status={s.status} />
                </div>

                <div className="p-3 rounded-xl bg-nx-surface/60 border border-nx-border space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-nx-text truncate">{s.merchantName}</span>
                    <span className="font-mono text-nx-mint font-black text-sm shrink-0">
                      ₹{s.amountInr.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-nx-muted">
                    <span>{s.bankName} ({s.accountNumber})</span>
                    <span>-{s.usdtDeducted.toFixed(2)} USDT</span>
                  </div>
                  <p className="text-[10px] font-mono text-nx-muted">UTR: {s.utr || 'Pending batch transfer'}</p>
                </div>

                {s.status === 'PENDING' && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRejectTarget(s)
                        setRejectReason('')
                        setRejectError(null)
                      }}
                      className="flex-1 py-2 rounded-xl bg-nx-surface border border-nx-border text-rose-500 font-bold text-[11px] cursor-pointer"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        approveSettlement(s.id)
                        showToast(`Demo: Settlement ${s.id} approved in local store.`)
                      }}
                      className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[11px] cursor-pointer"
                    >
                      Execute Transfer
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead>
              <tr className="border-b border-nx-border text-nx-muted font-bold uppercase text-[10px] tracking-wider bg-nx-surface/60">
                <th scope="col" className="py-3.5 pl-4">Settlement ID</th>
                <th scope="col" className="py-3.5">Merchant Partner</th>
                <th scope="col" className="py-3.5">Payout Amount (INR)</th>
                <th scope="col" className="py-3.5">USDT Deducted</th>
                <th scope="col" className="py-3.5">Target Bank Account</th>
                <th scope="col" className="py-3.5">Bank UTR Ref</th>
                <th scope="col" className="py-3.5">Status</th>
                <th scope="col" className="py-3.5 text-right pr-4">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nx-border font-medium">
              {filteredSettlements.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-nx-muted">
                    No bank settlement requests match this filter.
                  </td>
                </tr>
              ) : (
                filteredSettlements.map((s) => (
                <tr key={s.id} className="hover:bg-nx-surface/40 transition-colors">
                  <td className="py-3.5 pl-4 font-mono font-bold text-nx-text">
                    {s.id}
                    <span className="text-[10px] text-nx-muted block font-normal">{s.requestedAt}</span>
                  </td>

                  <td className="py-3.5 font-bold text-nx-text">{s.merchantName}</td>

                  <td className="py-3.5 font-mono text-nx-mint font-bold text-sm">
                    ₹{s.amountInr.toLocaleString('en-IN')}
                  </td>

                  <td className="py-3.5 font-mono text-nx-muted">-{s.usdtDeducted.toFixed(2)} USDT</td>

                  <td className="py-3.5">
                    <span className="text-nx-text font-bold block">{s.bankName}</span>
                    <span className="font-mono text-nx-muted text-[11px] block">
                      {s.accountNumber} · {s.ifsc}
                    </span>
                  </td>

                  <td className="py-3.5 font-mono text-[11px] text-nx-muted">
                    {s.utr || 'Pending batch transfer'}
                  </td>

                  <td className="py-3.5">
                    <AdminStatusPill status={s.status} />
                  </td>

                  <td className="py-3.5 text-right pr-4 space-x-1.5 whitespace-nowrap">
                    {s.status === 'PENDING' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            approveSettlement(s.id)
                            showToast(`Demo: Settlement ${s.id} approved in local store.`)
                          }}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[11px] shadow-xs cursor-pointer"
                        >
                          Execute Transfer
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectTarget(s)
                            setRejectReason('')
                            setRejectError(null)
                          }}
                          className="px-2.5 py-1.5 rounded-xl bg-nx-surface border border-nx-border hover:bg-rose-500/10 text-rose-500 font-bold text-[11px] cursor-pointer"
                        >
                          Reject
                        </button>
                      </>
                    ) : (
                      <span className="text-nx-muted text-[11px] font-mono">Completed</span>
                    )}
                  </td>
                </tr>
              ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Reject Reason Modal (PRD §9.4 — never hardcoded reason) */}
      <AdminModal
        open={!!rejectTarget}
        onClose={() => setRejectTarget(null)}
        title="Reject Settlement Request"
        subtitle={rejectTarget ? `${rejectTarget.id} · ${rejectTarget.merchantName}` : ''}
        icon={<XCircle className="w-4 h-4" />}
        iconClassName="bg-rose-500/15 text-rose-500"
        maxWidth="sm"
      >
        {rejectTarget && (
          <form onSubmit={handleConfirmReject} className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <label className="font-bold text-nx-text block">Rejection Reason (Mandatory) *</label>
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. IFSC code mismatch reported by nodal IMPS gateway."
                required
                className="w-full p-3 rounded-xl bg-nx-bg border border-nx-border text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>

            {rejectError && (
              <p role="alert" className="text-rose-500 font-semibold">
                {rejectError}
              </p>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-nx-surface border border-nx-border text-nx-text font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black cursor-pointer"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        )}
      </AdminModal>
    </div>
  )
}
