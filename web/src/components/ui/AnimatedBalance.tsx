import type { CSSProperties } from 'react'
import { cn } from '@/lib/utils'

const DIGITS = [
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
] as const

const DIGIT_INDEX: Record<string, number> = {
  '0': 0,
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
}

interface AnimatedBalanceProps {
  /** Formatted string to display (e.g. "138.74 USDT"). Kept string-only (PRD §5.1). */
  value: string
  isRefreshing: boolean
  refreshTick: number
  className?: string
  /** Dimensions for the shimmer skeleton bar rendered while refreshing. */
  skeletonClassName?: string
  skeletonTone?: 'amber' | 'neutral'
}

export function AnimatedBalance({
  value,
  isRefreshing,
  refreshTick,
  className,
  skeletonClassName = 'h-[1.2em] w-40',
  skeletonTone = 'amber',
}: AnimatedBalanceProps) {
  if (isRefreshing) {
    return (
      <span
        aria-busy="true"
        aria-label="Refreshing balance"
        className={cn(
          'inline-block align-middle relative overflow-hidden rounded-xl',
          skeletonTone === 'amber'
            ? 'bg-amber-900/12 dark:bg-amber-400/15'
            : 'bg-slate-200/80 dark:bg-slate-700/60',
          skeletonClassName,
        )}
      >
        <span
          className={cn(
            'absolute inset-0 bg-gradient-to-r from-transparent to-transparent animate-shimmer-fast',
            skeletonTone === 'amber'
              ? 'via-white/85 dark:via-amber-300/35'
              : 'via-white/80 dark:via-white/20',
          )}
        />
      </span>
    )
  }

  if (refreshTick === 0) {
    return <span className={cn('inline-flex items-center leading-[1.2em]', className)}>{value}</span>
  }

  return (
    <span key={refreshTick} className={cn('inline-flex items-center leading-[1.2em]', className)}>
      {[...value].map((ch, idx) => {
        const digitIdx = DIGIT_INDEX[ch]
        if (digitIdx !== undefined) {
          return (
            <span
              key={idx}
              className="inline-block h-[1.2em] leading-[1.2em] overflow-hidden shrink-0"
            >
              <span
                className="flex flex-col will-change-transform"
                style={
                  {
                    '--reel-end': `-${(10 + digitIdx) * 1.2}em`,
                    animation: `digit-reel 620ms cubic-bezier(0.16, 1, 0.3, 1) ${Math.min(idx, 10) * 40}ms both`,
                  } as CSSProperties
                }
              >
                {DIGITS.map((digit, rowIdx) => (
                  <span
                    key={rowIdx}
                    aria-hidden={rowIdx !== 10 + digitIdx}
                    className="block h-[1.2em] leading-[1.2em] text-center shrink-0"
                  >
                    {digit}
                  </span>
                ))}
              </span>
            </span>
          )
        }

        return (
          <span
            key={idx}
            className="inline-flex items-center h-[1.2em] leading-[1.2em] animate-balance-pop"
            style={{ animationDelay: `${Math.min(idx, 10) * 25}ms` }}
          >
            {ch === ' ' ? '\u00A0' : ch}
          </span>
        )
      })}
    </span>
  )
}
