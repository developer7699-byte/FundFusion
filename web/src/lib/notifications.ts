import { useCallback } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'

export interface AppNotification {
  id: string
  title: string
  body: string
  time: string
  type: 'ORDERS' | 'SYSTEM'
  unread: boolean
}

interface ServerNotification {
  id: string
  type: string
  title: string
  body: string
  readAt: string | null
  createdAt: string
}

interface NotificationsResponse {
  rows: ServerNotification[]
  unreadCount: number
}

/**
 * The notification centre, on the engine (PRD §10).
 *
 * The rows are written inside the transaction that moved the money, so this
 * is a plain read of a durable record — there is nothing to reconcile and no
 * local copy to keep. The old seeded array is gone, including the gift-card
 * row, which advertised a feature PRD §3 excludes from v1.
 *
 * It polls, like every other live screen here. A bell is not a countdown, so
 * the interval is slower than the order screens on purpose.
 */
const POLL_MS = 20_000

/** The engine's vocabulary, mapped onto the two groups the UI renders. */
function group(type: string): AppNotification['type'] {
  return type === 'SETTLEMENT' || type === 'DEPOSIT' || type === 'DISPUTE'
    ? 'ORDERS'
    : 'SYSTEM'
}

function ago(iso: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function toAppNotification(row: ServerNotification): AppNotification {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    time: ago(row.createdAt),
    type: group(row.type),
    unread: row.readAt === null,
  }
}

export function useNotifications() {
  const client = useQueryClient()

  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<NotificationsResponse>('/notifications'),
    refetchInterval: POLL_MS,
  })

  const invalidate = useCallback(() => {
    void client.invalidateQueries({ queryKey: ['notifications'] })
  }, [client])

  const readOne = useMutation({
    mutationFn: (id: string) =>
      api(`/notifications/${id}/read`, { method: 'POST' }),
    onSuccess: invalidate,
  })

  const readAll = useMutation({
    mutationFn: () => api('/notifications/read-all', { method: 'POST' }),
    onSuccess: invalidate,
  })

  const markAsRead = useCallback(
    (id: string) => readOne.mutate(id),
    [readOne],
  )
  const markAllAsRead = useCallback(() => readAll.mutate(), [readAll])

  return {
    notifications: (data?.rows ?? []).map(toAppNotification),
    unreadCount: data?.unreadCount ?? 0,
    markAllAsRead,
    markAsRead,
    /**
     * Kept so the centre's existing control still compiles. The server has
     * no un-read: a notification that has been seen has been seen, and
     * inventing a local toggle would put a state the engine does not hold
     * back on the screen.
     */
    toggleRead: markAsRead,
  }
}
