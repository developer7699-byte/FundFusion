import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Landmark, AlertTriangle } from 'lucide-react'
import { fetchPaymentMethods } from '@/features/customer/payment-methods-adapter'

/**
 * A desk with no settlement account cannot be paid, so the engine never
 * offers it a buy order — `OrderFeedService.availableFor` skips every BUY row
 * when the merchant has no live payment method, and `accept` would refuse one
 * anyway. Without this banner that reads as an empty order book with no
 * explanation, which is the one thing the feed exists to avoid.
 */
export function PayeeRequiredBanner() {
  const { data } = useQuery({ queryKey: ['payment-methods'], queryFn: fetchPaymentMethods })

  // Nothing while the query is in flight: a banner that flashes on every load
  // trains the merchant to ignore it.
  if (data === undefined || data.length !== 0) return null

  return (
    <div className="p-4 rounded-3xl bg-amber-50 dark:bg-[#f7a83b]/10 border border-[#f7a83b]/40 space-y-2.5">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-[#f7a83b] shrink-0 mt-0.5" />
        <div className="space-y-1 min-w-0">
          <p className="text-xs font-black text-slate-900 dark:text-white">
            Link a bank account to accept orders
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
            A payment method is mandatory to accept orders. Customer buy orders stay hidden from
            your order book until you add one — on a buy it is your account that receives the
            rupees.
          </p>
        </div>
      </div>
      <Link
        to="/merchant/payment-methods"
        className="w-full py-2 px-4 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs shadow-md shadow-amber-500/20 active:scale-95 transition-all flex items-center justify-center gap-1.5"
      >
        <Landmark className="w-3.5 h-3.5" />
        <span>Add bank account</span>
      </Link>
    </div>
  )
}
