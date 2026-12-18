import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import {
  fetchAllowlist,
  addAllowlistAddress,
  requestWithdrawal,
  dp2,
  type AllowlistEntry,
  type WithdrawalReceipt,
} from './wallet-adapter'
import { newIdempotencyKey } from '@/lib/idempotency'

/** Compare two non-negative decimal strings without passing through Number(). */
function compareDecimalStrings(a: string, b: string): number {
  const norm = (raw: string) => {
    const [w, f = ''] = raw.trim().split('.')
    return [w.replace(/^0+(?=\d)/, '') || '0', f] as const
  }
  const [aw, af] = norm(a)
  const [bw, bf] = norm(b)
  if (aw.length !== bw.length) return aw.length < bw.length ? -1 : 1
  if (aw !== bw) return aw < bw ? -1 : 1
  const width = Math.max(af.length, bf.length)
  const afp = af.padEnd(width, '0')
  const bfp = bf.padEnd(width, '0')
  return afp === bfp ? 0 : afp < bfp ? -1 : 1
}

function isValidPositiveDecimal(raw: string): boolean {
  const trimmed = raw.trim()
  return /^\d+(\.\d+)?$/.test(trimmed) && compareDecimalStrings(trimmed, '0') > 0
}

/** A newly allowlisted address waits out its cooldown before it may be paid to (PRD §8.4). */
export const isCooling = (usableFrom: string) => new Date(usableFrom).getTime() > Date.now()

const WITHDRAWAL_STATUS_LABEL: Record<string, string> = {
  APPROVED: 'Submitted — sending shortly',
  QUEUED: 'Submitted — queued for review',
  SENT: 'Sent',
  REJECTED: 'Rejected',
}

/** Unknown statuses show the raw value, never an optimistic default. */
export function withdrawalStatusLabel(status: string): string {
  return WITHDRAWAL_STATUS_LABEL[status] ?? `Status: ${status}`
}

/**
 * Everything a withdrawal needs that is not markup: the allowlist, the
 * idempotency key's lifecycle, and the two mutations.
 *
 * Shared rather than copied because the subtle parts are the ones a second
 * copy gets wrong. The key lifecycle below is the clearest example — the
 * engine returns the ORIGINAL withdrawal for a key it has already seen,
 * without comparing amount or address, so a surface that reuses a key across
 * a changed amount silently pays the old one. The customer's screen and the
 * merchant's modal look nothing alike and must still agree about that.
 *
 * Markup stays with each caller: one is a page, the other a modal, and they
 * share no design language.
 */
export function useUsdtWithdrawal(onDone?: () => void, availableUsdt?: string) {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['allowlist'], queryFn: () => fetchAllowlist(), retry: false })

  const [selected, setSelected] = useState<string | null>(null)
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [label, setLabel] = useState('')
  const [amount, setAmount] = useState('')
  const [wCode, setWCode] = useState('')

  // Keep the key across a retry of the same intent, regenerate it when the
  // intent (address/amount) changes and after a success.
  const keyRef = useRef<string>(newIdempotencyKey())
  const keyIntentRef = useRef<string | null>(null)
  const keyFor = (intent: string): string => {
    if (keyIntentRef.current !== null && keyIntentRef.current !== intent) {
      keyRef.current = newIdempotencyKey()
    }
    keyIntentRef.current = intent
    return keyRef.current
  }

  const withdraw = useMutation({
    mutationFn: (v: { address: string; amount: string; code: string; key: string }) =>
      requestWithdrawal({ address: v.address, amount: v.amount, code: v.code }, v.key),
    onSuccess: () => {
      keyRef.current = newIdempotencyKey()
      keyIntentRef.current = null
      setAmount('')
      setWCode('')
      void qc.invalidateQueries({ queryKey: ['wallet'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
      void qc.invalidateQueries({ queryKey: ['activity'] })
      onDone?.()
    },
  })

  const add = useMutation({
    mutationFn: () =>
      addAllowlistAddress({
        address: address.trim(),
        code,
        ...(label.trim() ? { label: label.trim() } : {}),
      }),
    onSuccess: () => {
      setAddress('')
      setCode('')
      setLabel('')
      void qc.invalidateQueries({ queryKey: ['allowlist'] })
    },
  })

  const entries: AllowlistEntry[] = list.data ?? []
  // The destination is only ever an allowlisted, currently usable entry.
  const selectedEntry = entries.find((e) => e.id === selected && !isCooling(e.usableFrom))
  const canSave = address.trim().length > 0 && /^\d{6}$/.test(code) && !add.isPending

  let amountError: string | null = null
  if (amount !== '') {
    if (!isValidPositiveDecimal(amount)) {
      amountError = 'Enter a valid amount greater than 0.'
    } else if (
      availableUsdt !== undefined &&
      availableUsdt !== '' &&
      compareDecimalStrings(amount, availableUsdt) > 0
    ) {
      amountError = `Insufficient balance. Available: ${dp2(availableUsdt)} USDT.`
    }
  }

  const canWithdraw =
    !!selectedEntry &&
    isValidPositiveDecimal(amount) &&
    !amountError &&
    /^\d{6}$/.test(wCode) &&
    !withdraw.isPending

  const submitWithdraw = () => {
    if (!selectedEntry || !canWithdraw) return
    withdraw.mutate({
      address: selectedEntry.address,
      amount: amount.trim(),
      code: wCode,
      key: keyFor(`${selectedEntry.address}|${amount.trim()}`),
    })
  }

  return {
    list,
    entries,
    anyCooling: entries.some((e) => isCooling(e.usableFrom)),
    selected,
    setSelected,
    selectedEntry,
    address,
    setAddress,
    code,
    setCode,
    label,
    setLabel,
    amount,
    amountError,
    /** Guarded so a JavaScript number never has to hold this (PRD §5.1). */
    setAmount: (next: string) => {
      if (/^\d*\.?\d*$/.test(next)) setAmount(next)
    },
    wCode,
    setWCode: (next: string) => setWCode(next.replace(/\D/g, '')),
    add,
    canSave,
    withdraw,
    canWithdraw,
    submitWithdraw,
    receipt: withdraw.data as WithdrawalReceipt | undefined,
  }
}
