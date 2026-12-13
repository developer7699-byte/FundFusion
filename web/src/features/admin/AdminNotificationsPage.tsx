import { useState } from 'react'
import { Bell, CheckCheck, ShieldAlert, ArrowLeftRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useNotifications } from '@/lib/notifications'
import { ToastNotification } from '@/components/ui/ToastNotification'

export function AdminNotices() {
  const { notifications, unreadCount, markAllAsRead, markAsRead } = useNotifications()
  const [filter, setFilter] = useState<'ALL' | 'ORDERS' | 'SYSTEM'>('ALL')
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const filtered = notifications.filter((n) => filter === 'ALL' || n.type === filter)

  const handleMarkAll = () => {
    markAllAsRead()
    setToastMessage('All operator notifications marked as read.')
    setTimeout(() => setToastMessage(null), 3000)
  }

  return (
    <div className="space-y-6">
      {toastMessage && <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-nx-border">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-nx-text flex items-center gap-2.5">
            <Bell className="w-6 h-6 text-nx-accent" />
            <span>Operator Notifications &amp; Live Alerts</span>
          </h1>
          <p className="text-xs text-nx-muted mt-0.5">
            Live account security &amp; operational alerts for the signed-in operator (`GET /v1/notifications`).
          </p>
        </div>

        <button
          type="button"
          onClick={handleMarkAll}
          disabled={unreadCount === 0}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold border transition-all cursor-pointer self-start sm:self-auto',
            unreadCount > 0
              ? 'bg-nx-accent text-white border-transparent hover:opacity-90'
              : 'bg-nx-surface text-nx-muted border-nx-border opacity-60 cursor-default',
          )}
        >
          <CheckCheck className="w-4 h-4" />
          <span>{unreadCount > 0 ? `Mark ${unreadCount} Read` : 'All Caught Up'}</span>
        </button>
      </div>

      <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar max-w-full p-1 rounded-2xl bg-nx-surface border border-nx-border gap-1 text-xs font-bold self-start">
        {(['ALL', 'ORDERS', 'SYSTEM'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={cn(
              'px-3.5 py-1.5 rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0',
              filter === tab ? 'bg-nx-accent text-white shadow-xs' : 'text-nx-muted hover:text-nx-text',
            )}
          >
            {tab === 'ALL' ? `All Alerts (${notifications.length})` : tab}
          </button>
        ))}
      </div>

      <div className="rounded-2xl bg-nx-card border border-nx-border shadow-sm overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-nx-muted">
            <Bell className="w-8 h-8 mx-auto mb-2 opacity-40" />
            <p className="text-xs font-semibold">No notifications in this view.</p>
          </div>
        ) : (
          <div className="divide-y divide-nx-border">
            {filtered.map((n) => (
              <div
                key={n.id}
                onClick={() => {
                  if (n.unread) markAsRead(n.id)
                }}
                className={cn(
                  'p-4 sm:p-5 transition-colors flex items-start justify-between gap-3 cursor-pointer',
                  n.unread ? 'bg-nx-accent/5 hover:bg-nx-accent/10' : 'hover:bg-nx-surface/40',
                )}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-nx-surface border border-nx-border flex items-center justify-center shrink-0 text-nx-accent">
                    {n.type === 'SYSTEM' ? <ShieldAlert className="w-4 h-4" /> : <ArrowLeftRight className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-nx-text">{n.title}</span>
                      {n.unread && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-nx-accent text-white">
                          NEW
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-nx-muted leading-relaxed">{n.body}</p>
                  </div>
                </div>
                <span className="text-[11px] font-mono text-nx-muted shrink-0">{n.time}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
