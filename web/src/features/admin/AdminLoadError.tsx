import { ShieldAlert } from 'lucide-react'
import { ApiError } from '@/lib/api'

/** Honest refusal/error state for a live admin screen. A 403 (SUPPORT hitting
 *  an admin-only read, or a non-staff user) is surfaced as an access refusal,
 *  never as an empty "all clean" list. */
export function AdminLoadError({ error }: { error: unknown }) {
  const is403 = error instanceof ApiError && error.status === 403
  return (
    <div className="p-10 sm:p-12 text-center rounded-3xl bg-nx-surface border border-nx-border space-y-3">
      <div className="w-12 h-12 rounded-full bg-rose-500/15 text-rose-500 flex items-center justify-center mx-auto">
        <ShieldAlert className="w-6 h-6" />
      </div>
      <h3 className="text-sm font-black text-nx-text">
        {is403 ? 'Admin / staff access required' : "Couldn't load this view"}
      </h3>
      <p className="text-xs text-nx-muted max-w-sm mx-auto">
        {is403
          ? 'Your account does not have the role this screen needs.'
          : 'The live engine read failed. Try again, or check you are signed in.'}
      </p>
    </div>
  )
}
