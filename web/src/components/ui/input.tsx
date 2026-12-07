import { useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { cn } from '@/lib/utils'

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-11 w-full rounded-xl border border-nx-line bg-nx-bg/60 px-3 text-sm text-nx-text outline-none placeholder:text-nx-muted/70 focus:border-nx-accent',
        className,
      )}
      {...props}
    />
  )
}

export interface PasswordInputProps extends Omit<ComponentProps<'input'>, 'type'> {
  leftIcon?: ReactNode
  containerClassName?: string
  defaultVisible?: boolean
}

export function PasswordInput({
  className,
  leftIcon,
  containerClassName,
  defaultVisible = false,
  ...props
}: PasswordInputProps) {
  const [visible, setVisible] = useState(defaultVisible)

  return (
    <div className={cn('relative', containerClassName)}>
      {leftIcon}
      <Input
        type={visible ? 'text' : 'password'}
        className={cn('pr-10', className)}
        {...props}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        title={visible ? 'Hide password' : 'Show password'}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/80 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  )
}

export interface OtpPinInputProps {
  value: string
  onChange: (value: string) => void
  length?: number
  label?: string
  ariaLabelPrefix?: string
  name?: string
  autoFocus?: boolean
  disabled?: boolean
  showStatus?: boolean
  suggestion?: string
  className?: string
  boxClassName?: string
}

export function OtpPinInput({
  value,
  onChange,
  length = 6,
  label,
  ariaLabelPrefix = 'Verification code digit',
  name,
  autoFocus = true,
  disabled = false,
  showStatus = false,
  suggestion,
  className,
  boxClassName,
}: OtpPinInputProps) {
  const boxes = useRef<(HTMLInputElement | null)[]>([])
  const groupWrapRef = useRef<HTMLDivElement>(null)
  const [showSuggestion, setShowSuggestion] = useState(false)
  const groupId = label ? `${name || 'otp'}-pin-label` : undefined

  const digitAt = (i: number) => value[i] ?? ''

  const commitDigits = (chars: string[]) => {
    onChange(chars.join('').replace(/\D/g, '').slice(0, length))
  }

  const handleDigitChange = (i: number, raw: string) => {
    const digits = raw.replace(/\D/g, '')
    const arr = Array.from({ length }, (_, k) => value[k] ?? '')

    if (digits === '') {
      arr[i] = ''
      commitDigits(arr)
      return
    }

    // Handle typing a single digit while a digit was already in the box
    const existing = value[i] ?? ''
    if (digits.length === 2 && existing) {
      const nextChar = digits[0] === existing ? digits[1] : digits[1] === existing ? digits[0] : digits[digits.length - 1]
      arr[i] = nextChar
      commitDigits(arr)
      if (i + 1 < length) boxes.current[i + 1]?.focus()
      return
    }

    // Single digit or multi-digit paste / autofill (e.g. 246810)
    const startIdx = digits.length >= length ? 0 : i
    for (let k = 0; k < digits.length && startIdx + k < length; k++) {
      arr[startIdx + k] = digits[k]
    }
    commitDigits(arr)
    boxes.current[Math.min(startIdx + digits.length, length - 1)]?.focus()
  }

  const handleKeyDown = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !value[i] && i > 0) {
      e.preventDefault()
      const arr = Array.from({ length }, (_, k) => value[k] ?? '')
      arr[i - 1] = ''
      commitDigits(arr)
      boxes.current[i - 1]?.focus()
    }
    if (e.key === 'ArrowLeft' && i > 0) boxes.current[i - 1]?.focus()
    if (e.key === 'ArrowRight' && i < length - 1) boxes.current[i + 1]?.focus()
  }

  const isComplete = value.length === length

  return (
    <div className={cn('space-y-2', className)}>
      {(label || showStatus) && (
        <div className="flex items-center justify-between gap-2">
          {label ? (
            <span
              id={groupId}
              className="text-xs font-semibold text-slate-600 dark:text-slate-300"
            >
              {label}
            </span>
          ) : (
            <span />
          )}

          {showStatus && (
            <div className="flex items-center gap-2">
              {value.length > 0 && !disabled && (
                <button
                  type="button"
                  onClick={() => {
                    onChange('')
                    boxes.current[0]?.focus()
                  }}
                  className="text-[11px] font-medium text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  Clear
                </button>
              )}
              <span
                className={cn(
                  'text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full border transition-colors',
                  isComplete
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                    : 'bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border-slate-200/80 dark:border-slate-700/80',
                )}
              >
                {value.length}/{length} {isComplete ? '✓' : ''}
              </span>
            </div>
          )}
        </div>
      )}
      {name && <input type="hidden" name={name} value={value} />}
      <div
        ref={groupWrapRef}
        className="relative"
        onBlur={(e) => {
          if (!groupWrapRef.current?.contains(e.relatedTarget as Node | null)) {
            setShowSuggestion(false)
          }
        }}
      >
        <div
          role="group"
          aria-labelledby={groupId}
          style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }}
          className="grid gap-1.5 sm:gap-2.5"
          onPaste={(e) => {
            e.preventDefault()
            handleDigitChange(0, e.clipboardData.getData('text'))
          }}
        >
          {Array.from({ length }, (_, i) => {
            const filled = Boolean(digitAt(i))
            return (
              <input
                key={i}
                ref={(el) => {
                  boxes.current[i] = el
                }}
                value={digitAt(i)}
                placeholder="•"
                onChange={(e) => handleDigitChange(i, e.target.value)}
                onKeyDown={(e) => handleKeyDown(i, e)}
                onClick={() => {
                  if (suggestion && value.length < length) setShowSuggestion(true)
                }}
                onFocus={(e) => {
                  e.target.select()
                  if (suggestion && value.length < length) setShowSuggestion(true)
                }}
                inputMode="numeric"
                autoComplete={i === 0 ? 'one-time-code' : 'off'}
                autoFocus={autoFocus && i === 0}
                disabled={disabled}
                aria-label={`${ariaLabelPrefix} ${i + 1}`}
                className={cn(
                  'h-12 sm:h-[52px] w-full min-w-0 rounded-xl border text-center text-lg sm:text-xl font-mono font-bold outline-none transition-all duration-150',
                  'placeholder:text-slate-300 dark:placeholder:text-slate-600/80',
                  filled
                    ? 'border-indigo-500/85 bg-white text-slate-900 dark:border-cyan-400/75 dark:bg-[#151f38] dark:text-white shadow-[0_3px_12px_rgba(99,102,241,0.16)] dark:shadow-[0_0_16px_rgba(34,211,238,0.16)]'
                    : 'border-slate-200/90 bg-slate-50/90 text-slate-900 dark:border-indigo-400/25 dark:bg-[#0d1424] dark:text-white shadow-inner hover:border-indigo-400/60 dark:hover:border-cyan-400/45',
                  'focus:scale-[1.04] focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/25 dark:focus:border-cyan-400 dark:focus:ring-cyan-400/25',
                  'disabled:opacity-50 disabled:cursor-not-allowed',
                  boxClassName,
                )}
              />
            )
          })}
        </div>

        {/* Small Floating Tooltip Suggestion on Box Click/Focus */}
        {suggestion && showSuggestion && !disabled && value.length < length && (
          <div className="absolute left-1/2 -translate-x-1/2 top-full mt-2 z-30 animate-in fade-in zoom-in-95 duration-150">
            <div className="mx-auto w-2.5 h-2.5 rotate-45 bg-white dark:bg-slate-800 border-l border-t border-slate-200 dark:border-slate-700 -mb-1.5" />
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange(suggestion.replace(/\D/g, '').slice(0, length))
                setShowSuggestion(false)
                boxes.current[length - 1]?.focus()
              }}
              className="relative px-4 py-1.5 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700 shadow-lg hover:bg-slate-50 dark:hover:bg-slate-700/90 font-mono font-bold text-xs tracking-[0.2em] cursor-pointer transition-colors whitespace-nowrap"
              title="Click to fill code"
            >
              {suggestion}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
