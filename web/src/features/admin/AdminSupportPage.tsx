import { useState } from 'react'
import { Headphones, Clock, Send, ShieldAlert, CheckCircle2 } from 'lucide-react'
import { useAdminStore, type AdminSupportTicket } from '@/lib/admin-store'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { cn } from '@/lib/utils'
import { AdminModal } from './AdminModal'
import { AdminFilterTabs, AdminPageHeader, AdminSearchInput, AdminStatCard, AdminStatusPill, AdminToolbar } from './AdminUi'

export function AdminSupport() {
  const { supportTickets, updateSupportTicket } = useAdminStore()
  const [filter, setFilter] = useState<'ALL' | 'OPEN' | 'IN_PROGRESS' | 'RESOLVED'>('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedTicket, setSelectedTicket] = useState<AdminSupportTicket | null>(null)
  const [replyMessage, setReplyMessage] = useState('')
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const filteredTickets = supportTickets.filter((t) => {
    if (filter !== 'ALL' && t.status !== filter) return false
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      return (
        t.user.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q)
      )
    }
    return true
  })

  const handleSendReply = () => {
    if (!selectedTicket || !replyMessage.trim()) return
    updateSupportTicket(selectedTicket.id, 'IN_PROGRESS', replyMessage.trim())
    showToast(`Reply sent to ${selectedTicket.user} (${selectedTicket.email})`)
    setReplyMessage('')
    setSelectedTicket((prev) =>
      prev ? { ...prev, status: 'IN_PROGRESS', lastMessage: `Admin: ${replyMessage.trim()}` } : null
    )
  }

  const handleStatusChange = (status: AdminSupportTicket['status']) => {
    if (!selectedTicket) return
    updateSupportTicket(selectedTicket.id, status)
    setSelectedTicket((prev) => (prev ? { ...prev, status } : null))
    showToast(`Ticket ${selectedTicket.id} status changed to ${status}`)
  }

  const openCount = supportTickets.filter((t) => t.status === 'OPEN').length
  const inProgressCount = supportTickets.filter((t) => t.status === 'IN_PROGRESS').length
  const resolvedCount = supportTickets.filter((t) => t.status === 'RESOLVED').length

  return (
    <div className="space-y-6">
      {toastMessage && (
        <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />
      )}

      {/* Header */}
      <AdminPageHeader
        icon={<Headphones className="w-5 h-5" />}
        tone="sky"
        title="Customer & Desk Support Queue"
        badge={<DemoBadge />}
        subtitle="Simulated ticket queue preview (local store) for inbound inquiries, appeals, and escalations."
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <AdminStatCard
          label="Open Tickets"
          tone="rose"
          icon={<ShieldAlert className="w-4 h-4" />}
          value={openCount}
          subtext={<span className="text-[10px] font-semibold text-rose-500">Needs Response</span>}
        />
        <AdminStatCard
          label="In Progress"
          tone="sky"
          icon={<Clock className="w-4 h-4" />}
          value={inProgressCount}
          subtext={<span className="text-[10px] font-semibold text-sky-500">Under Review</span>}
        />
        <AdminStatCard
          label="Resolved"
          tone="emerald"
          icon={<CheckCircle2 className="w-4 h-4" />}
          value={resolvedCount}
          subtext={<span className="text-[10px] font-semibold text-emerald-500">Closed Tickets</span>}
        />
      </div>

      {/* Filters & Search */}
      <AdminToolbar
        left={
          <AdminFilterTabs
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'ALL', label: 'ALL', count: supportTickets.length },
              { value: 'OPEN', label: 'OPEN', count: openCount },
              { value: 'IN_PROGRESS', label: 'IN PROGRESS', count: inProgressCount },
              { value: 'RESOLVED', label: 'RESOLVED', count: resolvedCount },
            ]}
          />
        }
        right={
          <AdminSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search ticket, email, user..."
            className="w-full"
          />
        }
      />

      {/* Support Tickets Table */}
      <div className="rounded-2xl border border-nx-border bg-nx-card shadow-sm overflow-hidden">
        <div className="border-b border-nx-border bg-nx-surface/60 px-4 sm:px-6 py-3.5 flex items-center justify-between">
          <h2 className="text-sm font-bold text-nx-text">Inbound Tickets</h2>
          <span className="text-xs font-mono text-nx-muted">{filteredTickets.length} tickets found</span>
        </div>

        {filteredTickets.length === 0 ? (
          <div className="p-10 sm:p-12 text-center text-nx-muted">
            <Headphones className="mx-auto h-8 w-8 opacity-40 mb-2" />
            <p className="text-xs font-semibold">No support tickets found matching criteria.</p>
          </div>
        ) : (
          <div className="divide-y divide-nx-border">
            {filteredTickets.map((ticket) => (
              <div
                key={ticket.id}
                onClick={() => setSelectedTicket(ticket)}
                className="p-4 sm:p-5 transition-colors hover:bg-nx-surface/50 cursor-pointer"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-nx-accent">{ticket.id}</span>
                      <span className="font-semibold text-nx-text text-sm">{ticket.subject}</span>
                      <span className={cn(
                        'rounded-full px-2 py-0.5 text-[10px] font-bold border',
                        ticket.priority === 'URGENT'
                          ? 'bg-rose-500/10 text-rose-500 border-rose-500/25'
                          : 'bg-sky-500/10 text-sky-500 border-sky-500/25'
                      )}>
                        {ticket.priority}
                      </span>
                      <span className="rounded-full bg-nx-surface px-2 py-0.5 text-[10px] font-semibold text-nx-muted border border-nx-border">
                        {ticket.category}
                      </span>
                    </div>
                    <p className="text-xs text-nx-muted">
                      From: <span className="font-medium text-nx-text">{ticket.user}</span> ({ticket.email})
                    </p>
                    <p className="text-xs text-nx-muted line-clamp-1 italic">
                      "{ticket.lastMessage}"
                    </p>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                    <AdminStatusPill status={ticket.status} label={ticket.status.replace('_', ' ')} />
                    <span className="text-[11px] font-mono text-nx-muted flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {ticket.createdAt}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Ticket Reply Modal */}
      <AdminModal
        open={!!selectedTicket}
        onClose={() => setSelectedTicket(null)}
        title={selectedTicket?.subject ?? 'Ticket Details'}
        subtitle={
          selectedTicket
            ? `${selectedTicket.id} • ${selectedTicket.user} (${selectedTicket.email})`
            : undefined
        }
        icon={<Headphones className="w-5 h-5 text-sky-500" />}
        iconClassName="bg-sky-500/10 text-sky-500 border border-sky-500/20"
        maxWidth="lg"
      >
        {selectedTicket && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-nx-border bg-nx-surface p-4 space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">Last Message</p>
              <p className="text-xs sm:text-sm text-nx-text leading-relaxed">{selectedTicket.lastMessage}</p>
            </div>

            {/* Quick Status Update */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-nx-muted">Set Status</span>
              <div className="flex flex-wrap gap-1.5">
                {(['OPEN', 'IN_PROGRESS', 'RESOLVED'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => handleStatusChange(status)}
                    className={cn(
                      'rounded-xl px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer',
                      selectedTicket.status === status
                        ? status === 'OPEN'
                          ? 'bg-rose-600 text-white'
                          : status === 'IN_PROGRESS'
                            ? 'bg-sky-600 text-white'
                            : 'bg-emerald-600 text-white'
                        : 'border border-nx-border bg-nx-surface text-nx-muted hover:text-nx-text',
                    )}
                  >
                    {status === 'IN_PROGRESS' ? 'In Progress' : status === 'OPEN' ? 'Open' : 'Resolved'}
                  </button>
                ))}
              </div>
            </div>

            {/* Reply Input */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
                Admin Response to User
              </label>
              <textarea
                rows={3}
                value={replyMessage}
                onChange={(e) => setReplyMessage(e.target.value)}
                placeholder="Type official support desk response..."
                className="w-full rounded-xl border border-nx-border bg-nx-surface p-3 text-xs text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-nx-accent"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSelectedTicket(null)}
                className="w-full sm:w-auto rounded-xl border border-nx-border bg-nx-surface px-4 py-2 text-xs font-bold text-nx-text hover:opacity-85 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleSendReply}
                disabled={!replyMessage.trim()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-nx-accent px-4 py-2 text-xs font-bold text-white shadow-sm hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                Send Reply
              </button>
            </div>
          </div>
        )}
      </AdminModal>
    </div>
  )
}

