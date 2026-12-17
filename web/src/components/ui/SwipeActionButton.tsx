import { useEffect, useRef, useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SwipeActionButtonProps {
  label: string
  disabledLabel?: string
  loadingLabel?: string
  disabled?: boolean
  loading?: boolean
  onComplete: () => void
  className?: string
}

/**
 * Bybit-style interactive slide-to-confirm pill button.
 * Supports mouse drag, touch swipe, tap-to-nudge hint, and keyboard activation.
 */
export function SwipeActionButton({
  label,
  disabledLabel,
  loadingLabel = 'Processing...',
  disabled = false,
  loading = false,
  onComplete,
  className,
}: SwipeActionButtonProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  const startXRef = useRef(0)
  const maxTravelRef = useRef(0)
  const currentOffsetRef = useRef(0)
  const loadingRef = useRef(loading)
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [offsetX, setOffsetX] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [nudging, setNudging] = useState(false)

  useEffect(() => {
    loadingRef.current = loading
  }, [loading])

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    }
  }, [])

  const isLocked = disabled || loading

  const computeMaxTravel = () => {
    const trackWidth = trackRef.current?.clientWidth ?? 0
    const thumbWidth = thumbRef.current?.clientWidth ?? 46
    // Track has 5px padding on each side (p-[5px])
    return Math.max(0, trackWidth - thumbWidth - 10)
  }

  // Reset slider cleanly when label, disabled, or loading changes back to idle
  useEffect(() => {
    if (disabled || !loading) {
      setCompleted(false)
      setOffsetX(0)
      currentOffsetRef.current = 0
    }
  }, [disabled, loading, label])

  const triggerNudge = () => {
    if (isLocked || completed) return
    setNudging(true)
    setOffsetX(16)
    setTimeout(() => {
      setOffsetX(0)
      setNudging(false)
    }, 240)
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isLocked || completed) return
    e.preventDefault()
    const max = computeMaxTravel()
    if (max <= 0) return

    maxTravelRef.current = max
    startXRef.current = e.clientX - currentOffsetRef.current
    draggingRef.current = true
    setIsDragging(true)
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || isLocked || completed) return
    const raw = e.clientX - startXRef.current
    const clamped = Math.max(0, Math.min(maxTravelRef.current, raw))
    currentOffsetRef.current = clamped
    setOffsetX(clamped)
  }

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    setIsDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }

    const max = maxTravelRef.current
    const moved = currentOffsetRef.current

    // Tap without drag -> helpful nudge hint
    if (moved < 6) {
      currentOffsetRef.current = 0
      setOffsetX(0)
      triggerNudge()
      return
    }

    const ratio = max > 0 ? moved / max : 0
    if (ratio >= 0.82) {
      complete(max)
    } else {
      currentOffsetRef.current = 0
      setOffsetX(0)
    }
  }

  /**
   * Finish the gesture and fire.
   *
   * Shared by the drag and the keyboard paths deliberately: the bounce-back
   * used to live only in the drag handler, so a keyboard user whose action
   * failed was left with a slider stuck at "completed" and no way to try
   * again. The control stays put while `loading` is true — a request still
   * in flight has not failed — and otherwise returns to the start so the
   * action can be repeated.
   */
  const complete = (max: number) => {
    currentOffsetRef.current = max
    setOffsetX(max)
    setCompleted(true)
    onComplete()
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    resetTimerRef.current = setTimeout(() => {
      if (!loadingRef.current) {
        setCompleted(false)
        currentOffsetRef.current = 0
        setOffsetX(0)
      }
    }, 650)
  }

  const handleTrackKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (isLocked || completed) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      complete(computeMaxTravel())
    }
  }

  const max = maxTravelRef.current || 1
  const progress = completed || loading ? 1 : Math.min(1, offsetX / max)
  const thumbWidth = thumbRef.current?.clientWidth ?? 46

  return (
    <div
      ref={trackRef}
      role="button"
      tabIndex={isLocked ? -1 : 0}
      aria-disabled={isLocked}
      aria-label={label}
      onKeyDown={handleTrackKeyDown}
      onClick={(e) => {
        // Clicking the track text gently nudges the slider thumb to invite a swipe
        if (e.target !== thumbRef.current && !thumbRef.current?.contains(e.target as Node)) {
          triggerNudge()
        }
      }}
      className={cn(
        'relative w-full h-[54px] rounded-full p-[5px] select-none overflow-hidden transition-colors duration-200 touch-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f7a83b]',
        disabled
          ? 'bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 cursor-not-allowed'
          : 'bg-gradient-to-r from-[#fff6e3] via-[#ffefc9] to-[#fff4da] dark:from-[#191624] dark:via-[#231d14] dark:to-[#191624] border border-[#f7a83b]/55 shadow-md shadow-amber-500/15 cursor-grab active:cursor-grabbing',
        className,
      )}
    >
      {/* Dynamic Golden Fill Progress Trail */}
      {!disabled && (
        <div
          style={{
            width: completed || loading ? '100%' : `${offsetX + thumbWidth + 5}px`,
            opacity: completed || loading ? 1 : 0.28 + progress * 0.65,
          }}
          className={cn(
            'absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#f7a83b] to-[#f59e26] pointer-events-none',
            !isDragging && 'transition-all duration-300 ease-out',
          )}
        />
      )}

      {/* Center Prompt Text */}
      <div
        style={{ opacity: disabled ? 1 : Math.max(0, 1 - progress * 1.65) }}
        className="absolute inset-0 flex items-center justify-center pointer-events-none pl-10 pr-4"
      >
        <span
          className={cn(
            'text-xs sm:text-[13px] font-black tracking-tight flex items-center gap-1 truncate',
            disabled
              ? 'text-slate-400 dark:text-slate-500'
              : 'text-amber-950 dark:text-[#fde09b]',
          )}
        >
          <span>{disabled && disabledLabel ? disabledLabel : loading ? loadingLabel : label}</span>
          {!disabled && !loading && (
            <span className="inline-flex items-center -space-x-1.5 opacity-70">
              <ChevronRight className="w-3.5 h-3.5 stroke-[2.5]" />
              <ChevronRight className="w-3.5 h-3.5 stroke-[2.5]" />
            </span>
          )}
        </span>
      </div>

      {/* Loading Label Centered Over Fill */}
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center gap-2 pointer-events-none z-20 text-slate-950 font-black text-xs sm:text-[13px]">
          <span className="w-3.5 h-3.5 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
          <span>{loadingLabel}</span>
        </div>
      )}

      {/* Draggable Circular/Pill Thumb Knob */}
      {!loading && (
        <div
          ref={thumbRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          style={{ transform: `translate3d(${offsetX}px, 0, 0)` }}
          className={cn(
            'relative z-10 h-[42px] w-[52px] rounded-full flex items-center justify-center shadow-md touch-none',
            !isDragging && 'transition-transform duration-300 ease-out',
            nudging && 'scale-105',
            disabled
              ? 'bg-slate-200 dark:bg-slate-700 text-slate-400 dark:text-slate-500 shadow-none'
              : 'bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 shadow-amber-500/35 ring-2 ring-white/80 dark:ring-[#121829]/80',
          )}
        >
          {completed ? (
            <Check className="w-5 h-5 stroke-[2.8]" />
          ) : (
            <div className="flex items-center -space-x-2">
              <ChevronRight className="w-4 h-4 stroke-[2.8]" />
              <ChevronRight className="w-4 h-4 stroke-[2.8]" />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
