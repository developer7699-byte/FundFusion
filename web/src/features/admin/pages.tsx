import { useParams, Link } from 'react-router-dom'
import { Card } from '@/components/ui/card'
import { useAuth } from '@/lib/auth'

import { AdminHome } from './AdminDashboardPage'
import { AdminDisputes } from './AdminDisputesPage'
import { AdminUsers } from './AdminUsersPage'
import { AdminMerchants } from './AdminMerchantsPage'
import { AdminOrders } from './AdminOrdersPage'
import { AdminSettlements } from './AdminSettlementsPage'
import { AdminWallets } from './AdminWalletsPage'
import { AdminAudit } from './AdminAuditPage'
import { AdminLedgerPage } from './AdminLedgerPage'
import { AdminNotices } from './AdminNotificationsPage'
import { AdminSettings } from './AdminSettingsPage'
import { AdminSupport } from './AdminSupportPage'
import { AdminGiftCards } from './AdminGiftCardsPage'

export {
  AdminHome,
  AdminDisputes,
  AdminUsers,
  AdminMerchants,
  AdminOrders,
  AdminSettlements,
  AdminWallets,
  AdminAudit,
  AdminNotices,
  AdminSettings,
  AdminSupport,
  AdminGiftCards,
}

// Detail views mapped cleanly into their respective full views
export function AdminOrderDetail() {
  return <AdminOrders />
}

export function AdminUserDetail() {
  return <AdminUsers />
}

export function AdminLedger() {
  return <AdminLedgerPage />
}

export function AdminProfile() {
  const { user } = useAuth()
  const isSuperAdmin = !!user?.roles.includes('SUPER_ADMIN')
  const hasMfa = !!user?.mfaEnrolledAt
  return (
    <div className="space-y-4">
      <h1 className="text-xl sm:text-2xl font-black tracking-tight text-nx-text">Operator Profile &amp; Session</h1>
      <Card className="rounded-2xl border border-nx-border bg-nx-card p-6 text-sm text-nx-text space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-nx-surface border border-nx-border">
            <span className="text-[10px] font-bold uppercase text-nx-muted block">Operator Account</span>
            <strong className="text-nx-text font-mono mt-1 block">{user?.email ?? '—'}</strong>
          </div>
          <div className="p-3.5 rounded-xl bg-nx-surface border border-nx-border">
            <span className="text-[10px] font-bold uppercase text-nx-muted block">RBAC Role</span>
            <strong className="text-nx-accent mt-1 block">
              {isSuperAdmin ? 'SUPER_ADMIN (Full Operations)' : 'SUPPORT (Read-Only)'}
            </strong>
          </div>
          <div className="p-3.5 rounded-xl bg-nx-surface border border-nx-border">
            <span className="text-[10px] font-bold uppercase text-nx-muted block">TOTP Authenticator (PRD §9.4)</span>
            <strong className={hasMfa ? 'text-emerald-500 mt-1 block' : 'text-rose-500 mt-1 block'}>
              {hasMfa ? 'Enrolled' : 'Not Enrolled'}
            </strong>
          </div>
        </div>
        <p className="text-xs text-nx-muted leading-relaxed">
          Privileged writes require a typed reason recorded in the append-only audit log (`SUPER_ADMIN` only).
        </p>
      </Card>
    </div>
  )
}

export function AdminNote({ title, body }: { title: string; body: string }) {
  const { user } = useAuth()
  const isSuperAdmin = !!user?.roles.includes('SUPER_ADMIN')
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight text-nx-text">{title}</h1>
      <Card className="rounded-2xl border border-nx-border bg-nx-surface p-6 text-sm text-nx-text">
        <p className="text-nx-muted leading-relaxed">{body}</p>
        <div className="mt-4 pt-4 border-t border-nx-border flex items-center justify-between text-xs text-nx-muted">
          <span>Logged Operator: <strong className="text-nx-mint">{user?.email ?? '—'}</strong></span>
          <span className="rounded-full bg-nx-mint/10 px-2.5 py-0.5 font-semibold text-nx-mint border border-nx-border">
            RBAC: {isSuperAdmin ? 'Super Admin' : 'Support Staff'}
          </span>
        </div>
      </Card>
    </div>
  )
}
