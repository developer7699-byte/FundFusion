import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Coordinates a minimum visual refresh duration with React Query refetching,
 * increments `refreshTick` on completion so balance figures replay an odometer
 * roll animation even on fast local responses, and exposes a brief `justRefreshed` flag.
 */
export function useBalanceRefresh(
  onRefresh: () => Promise<unknown>,
  externalFetching = false,
  minSpinMs = 600,
) {
  const [isAnimating, setIsAnimating] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const [justRefreshed, setJustRefreshed] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  const triggerRefresh = useCallback(async () => {
    if (isAnimating || externalFetching) return
    setIsAnimating(true)
    setJustRefreshed(false)
    if (timerRef.current) window.clearTimeout(timerRef.current)
    try {
      await Promise.all([
        onRefresh().catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, minSpinMs)),
      ])
    } finally {
      setIsAnimating(false)
      setRefreshTick((t) => t + 1)
      setJustRefreshed(true)
      timerRef.current = window.setTimeout(() => {
        setJustRefreshed(false)
      }, 1800)
    }
  }, [isAnimating, externalFetching, minSpinMs, onRefresh])

  return {
    isRefreshing: isAnimating || externalFetching,
    refreshTick,
    justRefreshed,
    triggerRefresh,
  }
}
