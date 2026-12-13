import { useEffect, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { Users, Search, ShieldCheck, ShieldBan, CheckCircle2, KeyRound } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { Skeleton } from '@/components/ui/skeleton'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { AdminLoadError } from './AdminLoadError'
import { AdminModal } from './AdminModal'
import {
  CAPABILITY_KEYS,
  CAPABILITY_META,
  denyUserCapability,
  fetchAdminUsers,
  grantUserCapability,
  type AdminUser,
  type CapabilityKey,
} from './admin-adapter'

export function AdminUsers() {
  const { userId } = useParams()
  const { pathname } = useLocation()
  const isFraudView = pathname.includes('/fraud-monitoring')

  const { user } = useAuth()
  const qc = useQueryClient()
  const canManageCaps = !!user?.roles.includes('SUPER_ADMIN')

  const q = useQuery({ queryKey: ['admin', 'users'], queryFn: fetchAdminUsers })
  const users = q.data ?? []

  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>(
    isFraudView ? 'SUSPENDED' : 'ALL',
  )
  const [searchQuery, setSearchQuery] = useState(userId ?? '')
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null)
  const [selectedCap, setSelectedCap] = useState<CapabilityKey>('WITHDRAW')
  const [capEffect, setCapEffect] = useState<'DENY' | 'ALLOW'>('DENY')
  const [capReason, setCapReason] = useState('')
  const [capError, setCapError] = useState<string | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!userId || users.length === 0) return
    const match = users.find((u) => u.id === userId)
    if (match) setSelectedUser(match)
  }, [userId, users])

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const openInspector = (u: AdminUser) => {
    setSelectedUser(u)
    setSelectedCap('WITHDRAW')
    setCapEffect('DENY')
    setCapReason('')
    setCapError(null)
  }

  const closeInspector = () => {
    setSelectedUser(null)
    setCapReason('')
    setCapError(null)
  }

  const capMutation = useMutation({
    mutationFn: (input: {
      userId: string
      capability: CapabilityKey
      effect: 'DENY' | 'ALLOW'
      reason: string
    }) =>
      input.effect === 'DENY'
        ? denyUserCapability({ userId: input.userId, capability: input.capability, reason: input.reason })
        : grantUserCapability({ userId: input.userId, capability: input.capability, reason: input.reason }),
    onSuccess: (_res, vars) => {
      void qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
      setCapReason('')
      setCapError(null)
      showToast(
        `${vars.effect === 'DENY' ? 'Denied' : 'Granted'} ${vars.capability} for ${selectedUser?.displayName ?? vars.userId}.`,
      )
    },
    onError: (err: unknown) => {
      setCapError(err instanceof ApiError ? err.message : 'Capability update could not be recorded.')
    },
  })

  const handleApplyCapability = (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedUser) return
    setCapError(null)

    const trimmed = capReason.trim()
    if (!trimmed) {
      setCapError('A typed reason is mandatory for every capability override (PRD §9.3).')
      return
    }

    capMutation.mutate({
      userId: selectedUser.id,
      capability: selectedCap,
      effect: capEffect,
      reason: trimmed,
    })
  }

  const filteredUsers = users.filter((u) => {
    if (statusFilter !== 'ALL' && u.status !== statusFilter) return false
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase()
      return (
        u.displayName.toLowerCase().includes(query) ||
        u.email.toLowerCase().includes(query) ||
        u.id.toLowerCase().includes(query)
      )
    }
    return true
  })

  if (q.isError) return <AdminLoadError error={q.error} />

  const mfaCount = users.filter((u) => !!u.mfaEnrolledAt).length
  const verifiedCount = users.filter((u) => !!u.emailVerifiedAt).length

  return (
    <div className="space-y-6">
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-nx-border">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-nx-text flex items-center gap-2.5">
            <Users className="w-6 h-6 text-nx-accent" />
            <span>
              {isFraudView
                ? 'Fraud Monitoring & Capability Holds'
                : 'Platform User Directory & Capabilities'}
            </span>
          </h1>
          <p className="text-xs text-nx-muted mt-0.5">
            {isFraudView
              ? 'Review suspended accounts, MFA enrollment gaps, and place deny-wins capability risk holds (PRD §9.3).'
              : 'Inspect customer & merchant accounts, MFA readiness, email verification, and live PRD §9.3 capability holds.'}
          </p>
        </div>

        <span className="px-3 py-1.5 rounded-full bg-nx-surface border border-nx-border text-xs font-mono text-nx-muted shrink-0">
          Registered: <strong className="text-nx-text">{users.length}</strong>
        </span>
      </div>

      {/* 4 Live Summary Stat Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-nx-muted font-bold uppercase text-[10px]">Active Accounts</span>
          <p className="text-xl font-black text-nx-text font-mono">
            {q.isPending ? '—' : users.filter((u) => u.status === 'ACTIVE').length}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-emerald-500 font-bold uppercase text-[10px]">Email Verified</span>
          <p className="text-xl font-black text-emerald-500 font-mono">{q.isPending ? '—' : verifiedCount}</p>
        </div>
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-nx-accent font-bold uppercase text-[10px]">MFA Enrolled</span>
          <p className="text-xl font-black text-nx-accent font-mono">{q.isPending ? '—' : mfaCount}</p>
        </div>
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-rose-500 font-bold uppercase text-[10px]">Suspended</span>
          <p className="text-xl font-black text-rose-500 font-mono">
            {q.isPending ? '—' : users.filter((u) => u.status === 'SUSPENDED').length}
          </p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar max-w-full p-1 rounded-2xl bg-nx-surface border border-nx-border gap-1 text-xs font-bold self-start">
          {(['ALL', 'ACTIVE', 'SUSPENDED'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={cn(
                'px-3 py-1.5 rounded-xl transition-all cursor-pointer text-xs whitespace-nowrap shrink-0',
                statusFilter === s ? 'bg-nx-accent text-white shadow-xs' : 'text-nx-muted hover:text-nx-text',
              )}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-nx-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, email, ID..."
            className="w-full pl-9 pr-4 py-2 rounded-xl bg-nx-card border border-nx-border text-xs font-semibold text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-nx-accent"
          />
        </div>
      </div>

      {/* Users Table */}
      <div className="rounded-2xl bg-nx-card border border-nx-border shadow-sm overflow-hidden">
        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[660px] text-left text-xs">
            <thead>
              <tr className="border-b border-nx-border text-nx-muted font-bold uppercase text-[10px] tracking-wider bg-nx-surface/60">
                <th scope="col" className="py-3.5 pl-4">User</th>
                <th scope="col" className="py-3.5">Email Verified</th>
                <th scope="col" className="py-3.5">Authenticator (MFA)</th>
                <th scope="col" className="py-3.5">
                  KYC / Vault <DemoBadge />
                </th>
                <th scope="col" className="py-3.5">Status</th>
                <th scope="col" className="py-3.5 text-right pr-4">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nx-border font-medium">
              {q.isPending ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="p-4">
                      <Skeleton className="h-9 rounded-xl" />
                    </td>
                  </tr>
                ))
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-10 text-center text-nx-muted">
                    No users matched this filter.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-nx-surface/40 transition-colors">
                    <td className="py-3.5 pl-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-600 to-purple-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                          {(u.displayName || u.email).slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <span className="font-bold text-nx-text block truncate">{u.displayName}</span>
                          <span className="text-[11px] text-nx-muted font-mono truncate block">{u.email}</span>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5">
                      {u.emailVerifiedAt ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                          <CheckCircle2 className="w-3 h-3" /> Verified
                        </span>
                      ) : (
                        <span className="text-[11px] text-nx-muted">Pending</span>
                      )}
                    </td>

                    <td className="py-3.5">
                      {u.mfaEnrolledAt ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-nx-accent/15 text-nx-accent border border-nx-accent/25">
                          <KeyRound className="w-3 h-3" /> Enrolled
                        </span>
                      ) : (
                        <span className="text-[11px] text-amber-500 font-semibold">Not enrolled</span>
                      )}
                    </td>

                    <td className="py-3.5 text-[11px] text-nx-muted font-mono">—</td>

                    <td className="py-3.5">
                      <span
                        className={cn(
                          'px-2.5 py-0.5 rounded-full text-[10px] font-black border',
                          u.status === 'ACTIVE'
                            ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                            : 'bg-rose-500/15 text-rose-500 border-rose-500/30',
                        )}
                      >
                        {u.status}
                      </span>
                    </td>

                    <td className="py-3.5 text-right pr-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openInspector(u)}
                        className="px-3 py-1.5 rounded-xl bg-nx-accent hover:opacity-90 text-white font-bold text-[11px] transition-opacity cursor-pointer"
                      >
                        Inspect & Capabilities
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* User Inspection & Capability Control Modal */}
      <AdminModal
        open={!!selectedUser}
        onClose={closeInspector}
        title={selectedUser?.displayName ?? 'User Inspector'}
        subtitle={selectedUser?.email}
        icon={<Users className="w-4 h-4" />}
        maxWidth="lg"
      >
        {selectedUser && (
          <div className="space-y-4 text-xs">
            {/* Identity & Security Details */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px] font-bold uppercase">Account Status</span>
                <p className="font-black text-nx-text">{selectedUser.status}</p>
              </div>
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px] font-bold uppercase">Email</span>
                <p className="font-black text-nx-text">{selectedUser.emailVerifiedAt ? 'Verified' : 'Unverified'}</p>
              </div>
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5 col-span-2 sm:col-span-1">
                <span className="text-nx-muted text-[10px] font-bold uppercase">Authenticator MFA</span>
                <p className="font-black text-nx-text">{selectedUser.mfaEnrolledAt ? 'Enrolled' : 'None'}</p>
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-1 font-mono text-[11px]">
              <p className="text-nx-muted">
                User ID: <span className="text-nx-text font-bold select-all">{selectedUser.id}</span>
              </p>
              <p className="text-nx-muted">
                Registered: <span className="text-nx-text">{new Date(selectedUser.createdAt).toLocaleString('en-IN')}</span>
              </p>
            </div>

            {/* Live Capability Controls (PRD §9.3) */}
            <div className="p-4 rounded-2xl bg-nx-surface/70 border border-nx-border space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-nx-text flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-nx-accent" />
                  <span>Capability Risk Controls (Live Engine)</span>
                </span>
                <span className="text-[10px] font-mono text-nx-muted">DENY always overrides ALLOW</span>
              </div>

              {canManageCaps ? (
                <form onSubmit={handleApplyCapability} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-nx-muted block">Capability</label>
                      <select
                        value={selectedCap}
                        onChange={(e) => setSelectedCap(e.target.value as CapabilityKey)}
                        className="w-full px-3 py-2 rounded-xl bg-nx-bg border border-nx-border text-xs font-bold text-nx-text focus:outline-none focus:ring-2 focus:ring-nx-accent"
                      >
                        {CAPABILITY_KEYS.map((cap) => (
                          <option key={cap} value={cap}>
                            {CAPABILITY_META[cap].label} ({cap})
                          </option>
                        ))}
                      </select>
                      <p className="text-[10px] text-nx-muted">
                        {CAPABILITY_META[selectedCap].scope} · {CAPABILITY_META[selectedCap].desc}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-nx-muted block">Override Effect</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCapEffect('DENY')}
                          className={cn(
                            'py-2 px-2 rounded-xl font-black text-xs border flex items-center justify-center gap-1 cursor-pointer transition-colors',
                            capEffect === 'DENY'
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-nx-bg text-nx-muted border-nx-border hover:text-nx-text',
                          )}
                        >
                          <ShieldBan className="w-3.5 h-3.5" /> DENY
                        </button>
                        <button
                          type="button"
                          onClick={() => setCapEffect('ALLOW')}
                          className={cn(
                            'py-2 px-2 rounded-xl font-black text-xs border flex items-center justify-center gap-1 cursor-pointer transition-colors',
                            capEffect === 'ALLOW'
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-nx-bg text-nx-muted border-nx-border hover:text-nx-text',
                          )}
                        >
                          <ShieldCheck className="w-3.5 h-3.5" /> GRANT
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase text-nx-muted block">
                      Reason (Mandatory · Audit Logged) *
                    </label>
                    <textarea
                      rows={2}
                      value={capReason}
                      onChange={(e) => setCapReason(e.target.value)}
                      placeholder="e.g. Temporary withdrawal hold pending chargeback review on order #..."
                      required
                      className="w-full px-3 py-2 rounded-xl bg-nx-bg border border-nx-border text-xs text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-nx-accent"
                    />
                  </div>

                  {capError && (
                    <p role="alert" className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 font-semibold">
                      {capError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={capMutation.isPending}
                    className={cn(
                      'w-full py-2.5 rounded-xl text-white font-black text-xs shadow-sm cursor-pointer disabled:opacity-50',
                      capEffect === 'DENY' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500',
                    )}
                  >
                    {capMutation.isPending
                      ? 'Applying Override...'
                      : `Apply ${capEffect} on ${selectedCap}`}
                  </button>
                </form>
              ) : (
                <p className="text-[11px] text-nx-muted">
                  Capability overrides are <strong className="text-nx-text">SUPER_ADMIN</strong> only (PRD §9.2) — escalate holds or unlocks.
                </p>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={closeInspector}
                className="px-5 py-2.5 rounded-xl bg-nx-surface border border-nx-border text-nx-text font-bold hover:opacity-90 cursor-pointer"
              >
                Close Inspector
              </button>
            </div>
          </div>
        )}
      </AdminModal>
    </div>
  )
}
