import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Store, Sliders, Play, Pause, Percent, Info } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useAdminStore, type AdminMerchant } from '@/lib/admin-store'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { cn } from '@/lib/utils'
import { dp2 } from '../customer/wallet-adapter'
import { fetchOverview } from './admin-adapter'
import { AdminModal } from './AdminModal'

export function AdminMerchants() {
  const { merchantId } = useParams()
  const {
    merchants,
    toggleMerchantStatus,
    updateMerchantCommission,
  } = useAdminStore()

  const overview = useQuery({ queryKey: ['admin', 'overview'], queryFn: fetchOverview })
  const liveBonded = overview.data?.bondedUsdt

  const [selectedMerchant, setSelectedMerchant] = useState<AdminMerchant | null>(null)
  const [newCommission, setNewCommission] = useState('1.5')
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!merchantId) return
    const match = merchants.find((m) => m.id === merchantId)
    if (match) {
      setSelectedMerchant(match)
      setNewCommission((match.commissionRate * 100).toFixed(2))
    }
  }, [merchantId, merchants])

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const totalVault = merchants.reduce(
    (sum, m) => sum + (m.vaultBalanceUsdt ?? 0) + (m.lockedEscrowUsdt ?? 0),
    0,
  )
  const totalVolume = merchants.reduce((sum, m) => sum + (m.todayVolumeInr ?? 0), 0)

  const handleSaveCommission = (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedMerchant) return

    const rate = parseFloat(newCommission) / 100
    if (isNaN(rate) || rate <= 0) return

    updateMerchantCommission(selectedMerchant.id, rate)
    showToast(`Demo updated: spread display set to ${newCommission}% for ${selectedMerchant.deskName}`)
    setSelectedMerchant(null)
  }

  return (
    <div className="space-y-6">
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-nx-border">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-nx-text flex items-center gap-2.5 flex-wrap">
            <Store className="w-6 h-6 text-emerald-500" />
            <span>OTC Liquidity Partner Desks</span>
            <DemoBadge />
          </h1>
          <p className="text-xs text-nx-muted mt-0.5">
            Simulated partner desks & collateral directory. Platform-wide bond & eligibility rules live in Engine Settings.
          </p>
        </div>

        <Link
          to="/admin/settings"
          className="px-3.5 py-2 rounded-xl bg-nx-accent hover:opacity-90 text-white text-xs font-bold shrink-0 self-start sm:self-auto"
        >
          Configure Merchant Rules →
        </Link>
      </div>

      {/* Live Engine Rule Notice (PRD §6.4 / §6.5) */}
      <div className="rounded-2xl border border-nx-border bg-nx-surface p-4 flex items-start gap-3 text-xs text-nx-muted">
        <Info className="w-4 h-4 text-nx-accent shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Per PRD §6.4–6.5, merchants realize their rupee spread outside the system and post USDT bond collateral.
          To tune <strong className="text-nx-text font-mono">eligibility.bufferBps</strong>,{' '}
          <strong className="text-nx-text font-mono">dispute.penaltyBps</strong>, or{' '}
          <strong className="text-nx-text font-mono">dispute.defaultsBeforePause</strong>, open{' '}
          <Link to="/admin/settings" className="text-nx-accent font-bold hover:underline">
            Platform Control & Commercial Registry
          </Link>
          .
        </p>
      </div>

      {/* 4 Summary Stats */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1 min-w-0">
          <span className="text-sky-500 font-bold uppercase text-[10px] block">Live Total Bond Pool</span>
          <p className="text-lg sm:text-xl font-black text-sky-500 font-mono tabular-nums break-words">
            {liveBonded ? `${dp2(liveBonded)} USDT` : '—'}
          </p>
          <span className="text-[10px] text-nx-muted font-mono">authoritative engine ledger</span>
        </div>

        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1 min-w-0">
          <span className="text-nx-muted font-bold uppercase text-[10px] inline-flex items-center gap-1.5">
            Demo Desk Liquidity <DemoBadge />
          </span>
          <p className="text-lg sm:text-xl font-black text-nx-text font-mono tabular-nums break-words">
            {totalVault.toFixed(2)} USDT
          </p>
          <span className="text-[10px] text-nx-muted font-mono">sample store data</span>
        </div>

        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1 min-w-0">
          <span className="text-emerald-500 font-bold uppercase text-[10px] inline-flex items-center gap-1.5">
            Demo Volume <DemoBadge />
          </span>
          <p className="text-lg sm:text-xl font-black text-emerald-500 font-mono tabular-nums break-words">
            ₹{totalVolume.toLocaleString('en-IN')}
          </p>
          <span className="text-[10px] text-nx-muted">simulated OTC flow</span>
        </div>

        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1 min-w-0">
          <span className="text-amber-500 font-bold uppercase text-[10px] inline-flex items-center gap-1.5">
            Pending Applications <DemoBadge />
          </span>
          <p className="text-lg sm:text-xl font-black text-amber-500 font-mono tabular-nums">
            {merchants.filter((m) => m.status === 'PENDING').length} Desks
          </p>
          <span className="text-[10px] text-nx-muted">sample directory queue</span>
        </div>
      </div>

      {/* Merchants Table */}
      <div className="rounded-2xl bg-nx-card border border-nx-border shadow-sm overflow-hidden">
        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead>
              <tr className="border-b border-nx-border text-nx-muted font-bold uppercase text-[10px] tracking-wider bg-nx-surface/60">
                <th scope="col" className="py-3.5 pl-4">Merchant Desk</th>
                <th scope="col" className="py-3.5">Available Vault</th>
                <th scope="col" className="py-3.5">Locked Escrow</th>
                <th scope="col" className="py-3.5">Settled Volume</th>
                <th scope="col" className="py-3.5">Demo Tier</th>
                <th scope="col" className="py-3.5">Bank Rail</th>
                <th scope="col" className="py-3.5">Status</th>
                <th scope="col" className="py-3.5 text-right pr-4">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nx-border font-medium">
              {merchants.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-nx-muted">
                    No merchant desks in local preview store.
                  </td>
                </tr>
              ) : (
                merchants.map((m) => (
                <tr key={m.id} className="hover:bg-nx-surface/40 transition-colors">
                  <td className="py-3.5 pl-4">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 font-black text-xs flex items-center justify-center shrink-0">
                        <Store className="w-4 h-4" />
                      </div>
                      <div>
                        <span className="font-bold text-nx-text block">{m.deskName}</span>
                        <span className="text-[11px] text-nx-muted font-mono block">{m.ownerEmail}</span>
                      </div>
                    </div>
                  </td>

                  <td className="py-3.5 font-mono text-nx-mint font-bold">{(m.vaultBalanceUsdt ?? 0).toFixed(2)} USDT</td>
                  <td className="py-3.5 font-mono text-amber-500 font-bold">{(m.lockedEscrowUsdt ?? 0).toFixed(2)} USDT</td>
                  <td className="py-3.5 font-mono text-nx-text">
                    ₹{(m.todayVolumeInr ?? 0).toLocaleString('en-IN')}
                    <span className="text-[10px] text-nx-muted block font-normal">{m.totalOrders ?? 0} trades</span>
                  </td>

                  <td className="py-3.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMerchant(m)
                        setNewCommission(String(((m.commissionRate ?? 0.015) * 100).toFixed(2)))
                      }}
                      className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-500 border border-amber-500/30 text-[10px] font-black hover:bg-amber-500/20 transition-colors inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{((m.commissionRate ?? 0.015) * 100).toFixed(2)}%</span>
                      <Sliders className="w-2.5 h-2.5" />
                    </button>
                  </td>

                  <td className="py-3.5 text-nx-muted font-mono text-[11px]">
                    {m.settlementBank || '—'} {m.settlementAccount ? `(${m.settlementAccount})` : ''}
                  </td>

                  <td className="py-3.5">
                    <span
                      className={cn(
                        'px-2.5 py-0.5 rounded-full text-[10px] font-black border',
                        m.status === 'ACTIVE' && 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
                        m.status === 'PAUSED' && 'bg-nx-surface text-nx-muted border-nx-border',
                        m.status === 'PENDING' && 'bg-amber-500/15 text-amber-500 border-amber-500/30 animate-pulse',
                      )}
                    >
                      {m.status}
                    </span>
                  </td>

                  <td className="py-3.5 text-right pr-4 space-x-1.5 whitespace-nowrap">
                    {m.status === 'PENDING' ? (
                      <button
                        type="button"
                        onClick={() => {
                          toggleMerchantStatus(m.id, 'ACTIVE')
                          showToast(`Demo: ${m.deskName} marked active in local store`)
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[11px] shadow-xs cursor-pointer"
                      >
                        Approve Desk
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          toggleMerchantStatus(m.id)
                          showToast(`Demo: ${m.deskName} status toggled in local store`)
                        }}
                        className={cn(
                          'px-2.5 py-1.5 rounded-lg font-bold text-[11px] border transition-colors cursor-pointer inline-flex items-center gap-1',
                          m.status === 'ACTIVE'
                            ? 'bg-nx-surface hover:opacity-80 text-nx-text border-nx-border'
                            : 'bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-500 border-emerald-500/30',
                        )}
                      >
                        {m.status === 'ACTIVE' ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                        <span>{m.status === 'ACTIVE' ? 'Pause Desk' : 'Resume Desk'}</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Demo Rate Modal */}
      <AdminModal
        open={!!selectedMerchant}
        onClose={() => setSelectedMerchant(null)}
        title="Adjust Demo Desk Display Rate"
        subtitle={selectedMerchant?.deskName}
        icon={<Percent className="w-4 h-4" />}
        iconClassName="bg-amber-500/20 text-amber-500"
        maxWidth="sm"
      >
        {selectedMerchant && (
          <form onSubmit={handleSaveCommission} className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <label className="font-bold text-nx-text block">Demo Spread Reference (%)</label>
              <div className="relative">
                <input
                  type="text"
                  inputMode="decimal"
                  value={newCommission}
                  onChange={(e) => setNewCommission(e.target.value)}
                  className="w-full p-3 pr-8 rounded-xl bg-nx-bg border border-nx-border text-nx-text font-mono font-bold text-sm focus:outline-none focus:ring-2 focus:ring-nx-accent"
                  required
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-nx-muted font-bold">%</span>
              </div>
              <p className="text-[11px] text-nx-muted">
                Local preview only — live platform buy fee & collateral bounds are configured under Platform Settings.
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setSelectedMerchant(null)}
                className="flex-1 py-2.5 rounded-xl bg-nx-surface border border-nx-border text-nx-text font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black cursor-pointer"
              >
                Save Preview
              </button>
            </div>
          </form>
        )}
      </AdminModal>
    </div>
  )
}
