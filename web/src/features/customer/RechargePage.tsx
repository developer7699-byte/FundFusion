import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { CheckCircle2, Loader2, AlertTriangle, Clock, Receipt } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { newIdempotencyKey } from '@/lib/idempotency'
import { cn } from '@/lib/utils'
import { ApiError } from '@/lib/api'
import {
  fetchOperators,
  fetchQuote,
  buyRecharge,
  fetchRecharge,
  TERMINAL_STATUSES,
  type RechargeOperator,
  type RechargeOrder,
  type ServiceType,
} from '@/features/recharge/recharge-adapter'
import { dp2, grp2 } from './wallet-adapter'

/**
 * Mobile prepaid and DTH recharge, against the live backend.
 *
 * This replaces the `UtilityFlow` mock for these two services. That screen had
 * four hardcoded operator buttons and computed its USDT figure as
 * `parseFloat(amount) / 91.5`; both are the reason this one exists. The
 * operator list is served by `GET /v1/recharge/operators` so it cannot drift
 * from what A1Topup accepts, and every money figure on screen is a string the
 * server computed.
 */

type Step = 'form' | 'receipt'

/** How long before a typed amount is quoted. Long enough that typing "299"
 *  is one request rather than three. */
const QUOTE_DEBOUNCE_MS = 350

/** A mobile number has one shape nationwide: ten digits, and the first is
 *  never 0–5. A DTH identifier has no such rule — the five brands issue
 *  different lengths and the brand is the authority, so that path only
 *  requires enough characters to be a plausible identifier at all. */
const MOBILE_NUMBER = /^[6-9][0-9]{9}$/
const MIN_DTH_IDENTIFIER = 8

function numberLooksValid(value: string, service: ServiceType): boolean {
  const trimmed = value.trim()
  return service === 'MOBILE'
    ? MOBILE_NUMBER.test(trimmed)
    : trimmed.length >= MIN_DTH_IDENTIFIER && /^[0-9]+$/.test(trimmed)
}

/** Whole rupees only, which is true of both services in scope: no operator
 *  sells a recharge in paise. */
const WHOLE_RUPEES = /^[0-9]+$/

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return settled
}

const TITLE: Record<ServiceType, string> = {
  MOBILE: 'Mobile Recharge',
  DTH: 'DTH Recharge',
}

export function RechargePage({ service }: { service: ServiceType }) {
  const [searchParams] = useSearchParams()
  const prefillOp = searchParams.get('op') ?? ''
  const prefillAmount = searchParams.get('amount') ?? ''

  const tables = useQuery({
    queryKey: ['recharge', 'operators'],
    queryFn: fetchOperators,
    retry: false,
    staleTime: 5 * 60 * 1000,
  })

  const operators = useMemo(
    () => (tables.data?.operators ?? []).filter((o) => o.service === service),
    [tables.data, service],
  )
  const minAmountInr = tables.data?.minAmountInr ?? '10'

  const [operatorCode, setOperatorCode] = useState<string | null>(null)
  const [number, setNumber] = useState('')
  const [amount, setAmount] = useState(() =>
    WHOLE_RUPEES.test(prefillAmount.trim()) ? prefillAmount.trim() : '',
  )
  const [step, setStep] = useState<Step>('form')
  const [order, setOrder] = useState<RechargeOrder | null>(null)
  const [payError, setPayError] = useState<string | null>(null)

  const operator: RechargeOperator | null =
    operators.find((o) => o.code === operatorCode) ?? operators[0] ?? null

  useEffect(() => {
    if (operatorCode || operators.length === 0) return
    if (prefillOp) {
      const q = prefillOp.toLowerCase()
      const matched = operators.find(
        (o) => o.code.toLowerCase() === q || o.name.toLowerCase().includes(q),
      )
      if (matched) {
        setOperatorCode(matched.code)
        return
      }
    }
    setOperatorCode(operators[0].code)
  }, [operators, operatorCode, prefillOp])

  // Reset when the route switches between the two services: a DTH subscriber
  // id typed against a mobile operator is not a number anyone wants sent.
  useEffect(() => {
    setOperatorCode(null)
    setNumber('')
    setAmount(WHOLE_RUPEES.test(prefillAmount.trim()) ? prefillAmount.trim() : '')
    setStep('form')
    setOrder(null)
  }, [service, prefillAmount])

  const amountIsWhole = WHOLE_RUPEES.test(amount.trim())
  const clearsFloor =
    amountIsWhole && BigInt(amount.trim() || '0') >= BigInt(minAmountInr)
  const debouncedAmount = useDebounced(clearsFloor ? amount.trim() : '', QUOTE_DEBOUNCE_MS)

  /**
   * The only source of a USDT figure on this screen. The web has no decimal
   * library on purpose (PRD §5.1), and this is the same `referenceRate()` the
   * purchase route checks `shownUsdt` against — so the figure shown and the
   * figure verified cannot drift.
   */
  const quote = useQuery({
    queryKey: ['recharge', 'quote', debouncedAmount],
    queryFn: () => fetchQuote(debouncedAmount),
    enabled: debouncedAmount !== '',
    retry: false,
    staleTime: 30 * 1000,
  })

  // Idempotency key lifecycle: one key per intent, rotated the moment the
  // intent changes. A customer who mistypes a number, pays, then corrects it
  // must not replay the first key — that would be a second debit for a
  // recharge sent to the wrong phone. A retry of the *same* intent keeps its
  // key, because a POST that timed out in flight may already have locked the
  // funds.
  const intent = `${operator?.code ?? ''}:${number.trim()}:${amount.trim()}`
  const keyRef = useRef<string>(newIdempotencyKey())
  const keyIntentRef = useRef<string | null>(null)
  function keyForIntent(): string {
    if (keyIntentRef.current !== null && keyIntentRef.current !== intent) {
      keyRef.current = newIdempotencyKey()
    }
    keyIntentRef.current = intent
    return keyRef.current
  }

  /**
   * Called once a purchase has resolved, and when the customer starts a fresh
   * one. Without this, topping the same number up by the same amount a second
   * time re-sends the first key: `RechargeService.buy` finds the row and
   * replays the original order, so the receipt reports the FIRST recharge as a
   * fresh success while no second recharge is placed and nothing is debited.
   * Rotating on a changed intent alone cannot catch that, because the intent
   * is identical — it is the resolution that ends the intent's life.
   */
  function rotateKey() {
    keyRef.current = newIdempotencyKey()
    keyIntentRef.current = null
  }

  const pay = useMutation({
    mutationFn: (v: { key: string }) =>
      buyRecharge(
        {
          operatorCode: operator!.code,
          number: number.trim(),
          amountInr: amount.trim(),
          shownUsdt: quote.data!.usdtAmount,
        },
        v.key,
      ),
    onSuccess: (placed) => {
      setOrder(placed)
      setStep('receipt')
      setPayError(null)
      // This intent is spent. The next purchase is a new one even if every
      // field is identical.
      rotateKey()
    },
    onError: (err: Error) => setPayError(err.message),
  })

  const numberValid = operator ? numberLooksValid(number, operator.service) : false
  const canPay =
    !!operator &&
    numberValid &&
    clearsFloor &&
    quote.isSuccess &&
    !pay.isPending

  /** Polls until the vendor settles. A1Topup's callback carries no signature
   *  and is believed about nothing, so a 30-second server sweep calling
   *  `/status` is what resolves this — which is why the wait runs to minutes
   *  and this is a page rather than a blocking modal. */
  const liveOrder = useQuery({
    queryKey: ['recharge', 'order', order?.id],
    queryFn: () => fetchRecharge(order!.id),
    enabled: step === 'receipt' && !!order,
    initialData: order ?? undefined,
    retry: false,
    refetchInterval: (q) => {
      // `data` survives an error — and `initialData` is the PENDING order we
      // just placed — so a status-only interval would poll a failing read
      // every three seconds forever. The error state has to stop it.
      if (q.state.status === 'error') return false
      const status = q.state.data?.status
      return status && !TERMINAL_STATUSES.includes(status) ? 3000 : false
    },
  })

  if (step === 'receipt' && order) {
    return (
      <RechargeReceipt
        order={liveOrder.data ?? order}
        readError={liveOrder.error}
        onAnother={() => {
          setStep('form')
          setOrder(null)
          setNumber('')
          setAmount('')
          rotateKey()
        }}
      />
    )
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/utilities" />
        <div className="flex-1 min-w-0">
          <h1 className="text-base font-black text-slate-900 dark:text-white uppercase truncate">
            {TITLE[service]}
          </h1>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Paid instantly from your USDT balance</p>
        </div>
        <Link
          to="/customer/utilities/recharges"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/40 text-[11px] font-black text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70 transition-colors shrink-0"
        >
          <Receipt className="w-3.5 h-3.5" />
          History
        </Link>
      </div>

      {tables.isError && (
        <p className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-xs font-bold">
          The operator list could not be loaded, so nothing can be recharged
          right now.
        </p>
      )}

      <div className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-4 shadow-sm">
        <div>
          <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-2">
            Select Operator
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {operators.map((op) => (
              <button
                key={op.code}
                type="button"
                onClick={() => setOperatorCode(op.code)}
                className={cn(
                  'py-2.5 px-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer truncate',
                  operator?.code === op.code
                    ? 'border-[#f7a83b] bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300 font-black shadow-2xs'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-amber-300 dark:hover:border-amber-700/60',
                )}
              >
                {op.name}
              </button>
            ))}
          </div>
        </div>

        {operator && (
          <div>
            {/* The label is the operator's own `numberLabel`, never a word
                this screen picks: the five DTH brands each call their
                identifier something different. */}
            <label
              htmlFor="recharge-number"
              className="text-[10px] text-slate-400 font-bold uppercase block mb-1"
            >
              {operator.numberLabel}
            </label>
            <input
              id="recharge-number"
              type="text"
              inputMode="numeric"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              placeholder={operator.service === 'MOBILE' ? '98765 43210' : ''}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-sm font-mono font-bold focus:outline-none focus:border-[#f7a83b]"
            />
            {number.trim() !== '' && !numberValid && (
              <p className="mt-1 text-[11px] font-bold text-rose-500">
                {operator.service === 'MOBILE'
                  ? 'An Indian mobile number is ten digits.'
                  : `That does not look like a ${operator.numberLabel.toLowerCase()}.`}
              </p>
            )}
          </div>
        )}

        <div>
          <label
            htmlFor="recharge-amount"
            className="text-[10px] text-slate-400 font-bold uppercase block mb-1"
          >
            Amount (₹)
          </label>
          <input
            id="recharge-amount"
            type="text"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={`Minimum ₹${minAmountInr}`}
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-lg font-mono font-black focus:outline-none focus:border-[#f7a83b]"
          />
          <div className="flex flex-wrap gap-1.5 pt-2">
            {(service === 'MOBILE' ? ['199', '299', '499', '799'] : ['300', '500', '1000']).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAmount(preset)}
                className={cn(
                  'px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition-colors cursor-pointer',
                  amount.trim() === preset
                    ? 'border-[#f7a83b] bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white',
                )}
              >
                ₹{preset}
              </button>
            ))}
          </div>
          {amount.trim() !== '' && !amountIsWhole && (
            <p className="mt-1 text-[11px] font-bold text-rose-500">
              A recharge is a whole number of rupees.
            </p>
          )}
          {amountIsWhole && !clearsFloor && (
            <p className="mt-1 text-[11px] font-bold text-rose-500">
              The smallest recharge is ₹{minAmountInr}.
            </p>
          )}
        </div>

        {/* Dark Fintech Quote Summary Card (mirrors GiftCardsPage) */}
        <div className="rounded-2xl bg-[#0d1322] text-white p-4 border border-[#f7a83b]/30 shadow-md space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Total USDT to Deduct
              </span>
              <span className="text-lg font-black font-mono text-[#ffd166]">
                {quote.isSuccess ? `${dp2(quote.data.usdtAmount)} USDT` : '—'}
              </span>
            </div>
            <div className="text-right">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Recharge Value
              </span>
              <span className="text-base font-black font-mono text-white">
                {amountIsWhole && clearsFloor ? `₹${grp2(amount.trim())}` : '—'}
              </span>
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] pt-2 border-t border-white/10 text-slate-300 font-mono">
            <span>Indicative Rate</span>
            <span>{quote.isSuccess ? `1 USDT = ₹${quote.data.rateInr}` : 'Enter amount to quote'}</span>
          </div>
          {quote.isError && (
            <p className="text-[11px] font-bold text-amber-400 pt-1">
              Pricing is unavailable right now, so this cannot be paid. Your
              balance is unaffected.
            </p>
          )}
        </div>
      </div>

      {payError && (
        <p className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-xs font-bold">
          {payError}
        </p>
      )}

      <button
        type="button"
        disabled={!canPay}
        onClick={() => pay.mutate({ key: keyForIntent() })}
        className={cn(
          'w-full py-3.5 rounded-2xl font-black text-xs shadow-lg transition-all active:scale-[0.98]',
          canPay
            ? 'bg-gradient-to-r from-[#f7a83b] to-amber-500 text-slate-950 shadow-amber-500/25 hover:brightness-105 cursor-pointer'
            : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed',
        )}
      >
        {pay.isPending ? (
          <span className="inline-flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Paying…
          </span>
        ) : (
          'Pay with USDT'
        )}
      </button>
    </div>
  )
}

/**
 * What the customer looks at while the operator makes up its mind.
 *
 * Deliberately a page they can leave, not a blocking modal. The wait runs to
 * minutes — the vendor documents about one, and two sandbox orders were still
 * pending four minutes in — and a modal over that reads as a hang. The worst
 * outcome available here is a customer who believes it broke and recharges a
 * second time.
 */
function RechargeReceipt({
  order,
  readError,
  onAnother,
}: {
  order: RechargeOrder
  readError: unknown
  onAnother: () => void
}) {
  if (readError) {
    // Only a 404 means the order is genuinely not there. Everything else — a
    // 503, a dropped connection — is a failed *read* of an order that is
    // perfectly fine, and the customer's USDT is held against it. Telling them
    // it does not exist, seconds after they paid, is the worst thing this
    // screen could say.
    const missing = readError instanceof ApiError && readError.status === 404
    return (
      <div className="max-w-lg mx-auto w-full p-5 rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-center space-y-3">
        <AlertTriangle className="w-10 h-10 mx-auto text-amber-500" />
        <h2 className="text-base font-black text-slate-900 dark:text-white">
          {missing ? 'That recharge does not exist' : 'This recharge could not be loaded'}
        </h2>
        <p className="text-xs text-slate-500">
          {missing
            ? 'Check your recharge history for the order you are looking for.'
            : 'Your recharge is unaffected and any held funds stay held — only this screen failed to read it. Open your recharge history to see where it got to.'}
        </p>
        <Link
          to="/customer/utilities/recharges"
          className="block w-full py-2.5 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-bold"
        >
          View my recharges
        </Link>
      </div>
    )
  }

  const settled = TERMINAL_STATUSES.includes(order.status)
  const succeeded = order.status === 'COMPLETED'
  const failed = order.status === 'FAILED'

  return (
    <div className="max-w-lg mx-auto w-full space-y-4 pb-4">
      <div className="p-5 rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-center space-y-3 shadow-2xs">
        {!settled && (
          <>
            <div className="w-14 h-14 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-500 mx-auto flex items-center justify-center">
              <Clock className="w-7 h-7" />
            </div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              In progress
            </h2>
            {/* The held funds are named as held. They have left the spendable
                balance and have not been spent; saying nothing would read as
                money that simply went missing. */}
            <p className="text-xs text-slate-500">
              {dp2(order.usdtAmount)} USDT is held while the operator confirms
              this. It usually takes a few minutes.
            </p>
            <p className="text-[11px] text-slate-400">
              You can leave this screen — we will notify you when it lands.
            </p>
          </>
        )}

        {succeeded && (
          <>
            <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-500 mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Recharge successful
            </h2>
            {order.operatorRef && (
              <p className="text-[11px] text-slate-500 font-mono">
                Operator reference: {order.operatorRef}
              </p>
            )}
          </>
        )}

        {failed && (
          <>
            <div className="w-14 h-14 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-500 mx-auto flex items-center justify-center">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Recharge failed
            </h2>
            <p className="text-xs text-slate-500">
              {dp2(order.usdtAmount)} USDT has been refunded to your available
              balance.
            </p>
            {/* `errorCode` only. The vendor overloads its own reference field
                with reasons that can name our float or our IP; the server
                withholds those and this screen must not reintroduce them. */}
            {order.errorCode && (
              <p className="text-[11px] text-slate-400 font-mono">
                {order.errorCode}
              </p>
            )}
          </>
        )}

        {order.status === 'MANUAL_REVIEW' && (
          <>
            <div className="w-14 h-14 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-500 mx-auto flex items-center justify-center">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Being checked by our team
            </h2>
            <p className="text-xs text-slate-500">
              {dp2(order.usdtAmount)} USDT stays held until someone has looked
              at this. Nothing further is needed from you.
            </p>
          </>
        )}

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-left space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className="text-slate-400">Amount</span>
            <span className="font-mono font-bold">₹{grp2(order.amountInr)}</span>
          </div>
          <div className="flex justify-between text-[11px]">
            <span className="text-slate-400">{order.operatorName}</span>
            <span className="font-mono font-bold">{order.number}</span>
          </div>
        </div>
      </div>

      <Link
        to="/customer/utilities/recharges"
        className="block w-full py-2.5 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-bold text-center"
      >
        View my recharges
      </Link>

      <button
        type="button"
        onClick={onAnother}
        className="w-full py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-600 dark:text-slate-400 cursor-pointer"
      >
        Make another recharge
      </button>
    </div>
  )
}
