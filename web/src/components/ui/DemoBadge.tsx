import { cn } from '@/lib/utils'

/** Marks a section whose data is client-side demo mock, not the live engine.
 *  Mandated by the 2026-11-28 "keep out-of-PRD UI on mock" decision so the
 *  three states — engine-live, client-mock, testnet-simulated — never blur. */
export function DemoBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-500',
        className,
      )}
      title="Demo data — not served by the live engine"
    >
      Demo
    </span>
  )
}
