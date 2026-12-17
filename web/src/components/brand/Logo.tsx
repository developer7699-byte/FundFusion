import { cn } from '@/lib/utils'

export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <div className={cn('group flex items-center gap-2.5 select-none shrink-0', className)}>
      <div className="relative flex items-center justify-center shrink-0">
        <svg
          width="36"
          height="36"
          viewBox="0 0 36 36"
          fill="none"
          className="relative drop-shadow-[0_4px_12px_rgba(79,70,229,0.28)] transition-transform duration-200 group-hover:scale-[1.03]"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="rp-tile-bg" x1="2" y1="2" x2="34" y2="34" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#4F46E5" />
              <stop offset="55%" stopColor="#4338CA" />
              <stop offset="100%" stopColor="#1E1B4B" />
            </linearGradient>
            <linearGradient id="rp-leg-mint" x1="16" y1="18" x2="26" y2="28" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#6EE7B7" />
              <stop offset="100%" stopColor="#10B981" />
            </linearGradient>
          </defs>

          {/* Precision squircle tile */}
          <rect width="36" height="36" rx="10" fill="url(#rp-tile-bg)" />
          <rect
            x="0.75"
            y="0.75"
            width="34.5"
            height="34.5"
            rx="9.25"
            stroke="#FFFFFF"
            strokeOpacity="0.18"
            strokeWidth="1.2"
          />

          {/* Root stem + loop (crisp white even-odd cutout) */}
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M10 10.75C10 9.7835 10.7835 9 11.75 9H19.45C23.15 9 25.55 11.15 25.55 14.45C25.55 17.75 23.15 19.9 19.45 19.9H13.8V25.25C13.8 26.2165 13.0165 27 12.05 27H11.75C10.7835 27 10 26.2165 10 25.25V10.75ZM13.8 12.35V16.55H19.05C20.7 16.55 21.75 15.72 21.75 14.45C21.75 13.18 20.7 12.35 19.05 12.35H13.8Z"
            fill="#FFFFFF"
          />

          {/* P2P forward liquidity branch leg */}
          <path
            d="M17.25 20.55C16.82 19.9 17.29 19.05 18.06 19.05H21.3C21.66 19.05 22 19.24 22.19 19.55L25.92 25.5C26.32 26.15 25.85 27 25.08 27H21.82C21.45 27 21.11 26.81 20.92 26.49L17.25 20.55Z"
            fill="url(#rp-leg-mint)"
          />
        </svg>
      </div>

      {!compact && (
        <div className="leading-none">
          <p className="text-[17px] font-black tracking-[-0.03em] text-nx-text flex items-baseline">
            <span>Root</span>
            <span className="bg-gradient-to-r from-indigo-500 via-violet-500 to-emerald-400 bg-clip-text text-transparent">
              P2P
            </span>
          </p>
          <p className="mt-1 text-[9px] font-bold tracking-[0.16em] uppercase text-nx-muted">
            P2P Liquidity
          </p>
        </div>
      )}
    </div>
  )
}
