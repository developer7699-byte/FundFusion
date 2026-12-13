import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BookOpen, Search, ArrowDownLeft, ArrowUpRight, Filter } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { dp2 } from '../customer/wallet-adapter'
import { fetchAdminLedger } from './admin-adapter'
import { AdminLoadError } from './AdminLoadError'

type AccountTypeFilter = 'ALL' | 'AVAILABLE' | 'LOCKED' | 'BONDED' | 'REVENUE' | 'EXTERNAL'

export function AdminLedgerPage() {
  const { transactionId } = useParams()
  const q = useQuery({ queryKey: ['admin', 'ledger'], queryFn: fetchAdminLedger })
  const entries = Array.isArray(q.data) ? q.data : []

  const [accountFilter, setAccountFilter] = useState<AccountTypeFilter>('ALL')
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'CREDIT' | 'DEBIT'>('ALL')
  const [searchQuery, setSearchQuery] = useState(transactionId ?? '')

  const filtered = entries.filter((e) => {
    if (accountFilter !== 'ALL' && e.accountType !== accountFilter) return false
    if (directionFilter !== 'ALL' && e.direction !== directionFilter) return false
    if (searchQuery.trim()) {
      const term = searchQuery.toLowerCase().trim()
      return (
        (e.id ?? '').toLowerCase().includes(term) ||
        (e.transactionId ?? '').toLowerCase().includes(term) ||
        (e.accountId ?? 'platform').toLowerCase().includes(term) ||
        (e.memo ?? '').toLowerCase().includes(term) ||
        (e.idempotency ?? '').toLowerCase().includes(term)
      )
    }
    return true
  })

  if (q.isError) return <AdminLoadError error={q.error} />

  const creditCount = entries.filter((e) => e.direction === 'CREDIT').length
  const debitCount = entries.filter((e) => e.direction === 'DEBIT').length
  const uniqueTxCount = new Set(entries.map((e) => e.transactionId)).size

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-nx-border">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-nx-text flex items-center gap-2.5">
            <BookOpen className="w-6 h-6 text-nx-accent" />
            <span>Double-Entry Ledger &amp; Journal Entries</span>
          </h1>
          <p className="text-xs text-nx-muted mt-0.5">
            Immutable journal postings from PostgreSQL (`ledger_entry` joined to `ledger_transaction`), newest first.
          </p>
        </div>

        <span className="px-3 py-1.5 rounded-full bg-nx-surface border border-nx-border text-xs font-mono text-nx-muted shrink-0 self-start sm:self-auto">
          Showing {filtered.length} of up to 200 most recent ({entries.length} loaded)
        </span>
      </div>

      {/* Summary Counts (integer metrics only — money never summed client-side) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-nx-muted font-bold uppercase text-[10px]">Loaded Postings</span>
          <p className="text-xl font-black text-nx-text font-mono">{q.isPending ? '—' : entries.length}</p>
        </div>
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-nx-accent font-bold uppercase text-[10px]">Distinct Transactions</span>
          <p className="text-xl font-black text-nx-accent font-mono">{q.isPending ? '—' : uniqueTxCount}</p>
        </div>
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-emerald-500 font-bold uppercase text-[10px]">Credit Legs</span>
          <p className="text-xl font-black text-emerald-500 font-mono">{q.isPending ? '—' : creditCount}</p>
        </div>
        <div className="p-4 rounded-2xl bg-nx-card border border-nx-border space-y-1">
          <span className="text-amber-500 font-bold uppercase text-[10px]">Debit Legs</span>
          <p className="text-xl font-black text-amber-500 font-mono">{q.isPending ? '—' : debitCount}</p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center min-w-0">
          <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar max-w-full p-1 rounded-2xl bg-nx-surface border border-nx-border gap-1 text-xs font-bold self-start">
            {(['ALL', 'AVAILABLE', 'LOCKED', 'BONDED', 'REVENUE', 'EXTERNAL'] as const).map((bucket) => (
              <button
                key={bucket}
                type="button"
                onClick={() => setAccountFilter(bucket)}
                className={cn(
                  'px-3 py-1.5 rounded-xl transition-all cursor-pointer text-xs whitespace-nowrap shrink-0',
                  accountFilter === bucket
                    ? 'bg-nx-accent text-white shadow-xs'
                    : 'text-nx-muted hover:text-nx-text',
                )}
              >
                {bucket}
              </button>
            ))}
          </div>

          <div className="flex p-1 rounded-2xl bg-nx-surface border border-nx-border gap-1 text-xs font-bold self-start shrink-0">
            {(['ALL', 'CREDIT', 'DEBIT'] as const).map((dir) => (
              <button
                key={dir}
                type="button"
                onClick={() => setDirectionFilter(dir)}
                className={cn(
                  'px-2.5 py-1.5 rounded-xl transition-all cursor-pointer text-[11px] whitespace-nowrap',
                  directionFilter === dir
                    ? dir === 'CREDIT'
                      ? 'bg-emerald-600 text-white'
                      : dir === 'DEBIT'
                        ? 'bg-amber-600 text-white'
                        : 'bg-nx-accent text-white'
                    : 'text-nx-muted hover:text-nx-text',
                )}
              >
                {dir}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full lg:w-72 shrink-0">
          <Search className="w-4 h-4 text-nx-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search tx ID, account, memo..."
            className="w-full pl-9 pr-4 py-2 rounded-xl bg-nx-card border border-nx-border text-xs font-semibold text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-nx-accent"
          />
        </div>
      </div>

      {/* Ledger Table */}
      <div className="rounded-2xl bg-nx-card border border-nx-border shadow-sm overflow-hidden">
        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr className="border-b border-nx-border text-nx-muted font-bold uppercase text-[10px] tracking-wider bg-nx-surface/60">
                <th scope="col" className="py-3.5 pl-4">Timestamp / Tx ID</th>
                <th scope="col" className="py-3.5">Bucket</th>
                <th scope="col" className="py-3.5">Direction</th>
                <th scope="col" className="py-3.5">Amount</th>
                <th scope="col" className="py-3.5">Account ID</th>
                <th scope="col" className="py-3.5">Memo</th>
                <th scope="col" className="py-3.5 pr-4">Idempotency Key</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nx-border font-medium">
              {q.isPending ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={7} className="p-4">
                      <Skeleton className="h-9 rounded-xl" />
                    </td>
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-nx-muted">
                    <Filter className="w-7 h-7 mx-auto mb-2 opacity-40" />
                    <p className="text-xs font-semibold">No ledger entries match the active filters.</p>
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => {
                  const isCredit = entry.direction === 'CREDIT'
                  return (
                    <tr key={entry.id} className="hover:bg-nx-surface/40 transition-colors">
                      <td className="py-3.5 pl-4 font-mono">
                        <span className="font-bold text-nx-text block">
                          {entry.transactionId ? `${entry.transactionId.slice(0, 12)}…` : '—'}
                        </span>
                        <span className="text-[10px] text-nx-muted">
                          {entry.at ? new Date(entry.at).toLocaleString('en-IN') : '—'}
                        </span>
                      </td>
                      <td className="py-3.5">
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-nx-surface border border-nx-border text-nx-text">
                          {entry.accountType}
                        </span>
                      </td>
                      <td className="py-3.5">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black border',
                            isCredit
                              ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25'
                              : 'bg-amber-500/10 text-amber-500 border-amber-500/25',
                          )}
                        >
                          {isCredit ? (
                            <ArrowDownLeft className="w-3 h-3" />
                          ) : (
                            <ArrowUpRight className="w-3 h-3" />
                          )}
                          {entry.direction}
                        </span>
                      </td>
                      <td className="py-3.5 font-mono font-bold text-nx-text">
                        {isCredit ? '+' : '−'}
                        {dp2(entry.amount ?? '0')} {entry.assetSymbol}
                      </td>
                      <td className="py-3.5 font-mono text-[11px] text-nx-muted">
                        {entry.accountId ? `${entry.accountId.slice(0, 12)}…` : 'PLATFORM'}
                      </td>
                      <td className="py-3.5 text-nx-text max-w-[240px] truncate" title={entry.memo ?? ''}>
                        {entry.memo || '—'}
                      </td>
                      <td className="py-3.5 pr-4 font-mono text-[10px] text-nx-muted">
                        {entry.idempotency || '—'}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
