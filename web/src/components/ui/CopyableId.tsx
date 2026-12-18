import { useState } from 'react'
import { cn } from '@/lib/utils'

interface CopyableIdProps {
  /** The short readable code the server owns, e.g. `ORD7K2M9XQPTB`. */
  displayId: string
  /** The row's UUID. Never rendered — copied, so logs and audit rows stay reachable. */
  uuid: string
  className?: string
}

/**
 * A record's display id, with its UUID one click away.
 *
 * The display id is what the eye lands on; the UUID is what support and
 * engineering need for a log grep or an audit row, so it stays copyable
 * rather than visible (round 1 Q4 of the questions page).
 */
export function CopyableId({ displayId, uuid, className }: CopyableIdProps) {
  const [copied, setCopied] = useState(false)

  const copy = () => {
    navigator.clipboard?.writeText(uuid)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={`Copy the full identifier for ${displayId}`}
      title={copied ? 'Copied' : 'Copy the full identifier'}
      className={cn(
        'group inline-flex items-center gap-1.5 rounded font-mono text-nx-text',
        'hover:text-nx-accent focus-visible:outline focus-visible:outline-2',
        'focus-visible:outline-offset-2 focus-visible:outline-nx-accent',
        className,
      )}
    >
      <span>{displayId}</span>
      <span aria-hidden="true" className="text-[10px] text-nx-muted group-hover:text-nx-accent">
        {copied ? '✓' : '⧉'}
      </span>
      <span className="sr-only" role="status">
        {copied ? 'Full identifier copied' : ''}
      </span>
    </button>
  )
}
