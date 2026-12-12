import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  Gift,
  Copy,
  Check,
  CheckCircle2,
  ShieldCheck,
  AlertTriangle,
  Loader2,
  ArrowRight,
  Receipt,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BackButton } from '@/components/ui/BackButton'
import { newIdempotencyKey } from '@/lib/idempotency'
import { cn } from '@/lib/utils'
import {
  fetchCatalogue,
  buyGiftCard,
  fetchMyVouchers,
  revealVoucher,
  PriceChangedError,
  type Catalogue,
  type GiftCardProduct,
  type GiftCardPack,
  type GiftCardOrder,
  type BuyGiftCardInput,
} from '../store/store-adapter'
import { brandAsset } from '../store/brand-assets'

type Step = 'select' | 'confirm' | 'success'

/** The figures a quote carries forward to the next buy attempt — always the
 *  server's own strings, either the catalogue's or whatever the refreshed
 *  catalogue reports after a PRICE_CHANGED. */
type Quote = { priceInr: string; usdt: string }

const CATALOGUE_KEY = ['store', 'catalogue'] as const

const TERMINAL_STATUSES: GiftCardOrder['status'][] = ['COMPLETED', 'FAILED', 'MANUAL_REVIEW']

function groupByCategory(products: GiftCardProduct[]): Array<{ category: string; products: GiftCardProduct[] }> {
  const order: string[] = []
  const byCategory = new Map<string, GiftCardProduct[]>()
  for (const product of products) {
    if (!byCategory.has(product.category)) {
      byCategory.set(product.category, [])
      order.push(product.category)
    }
    byCategory.get(product.category)!.push(product)
  }
  return order.map((category) => ({ category, products: byCategory.get(category)! }))
}

/**
 * The live gift card catalogue at `/customer/gift-cards` — the one URL every
 * link in the app points at, and the one the landing page deep-links. It was
 * a modal hung off the dashboard until the whole-branch review found nothing
 * ever opened it while this URL served a mock that fabricated voucher codes;
 * the engine's catalogue belongs on the canonical route, not beside it.
 */
export function GiftCardsPage() {
  const qc = useQueryClient()
  const catalogue = useQuery({
    queryKey: CATALOGUE_KEY,
    queryFn: fetchCatalogue,
    retry: false,
  })

  const [selectedProductId, setSelectedProductId] = useState<number | null>(null)
  const [selectedPackId, setSelectedPackId] = useState<number | null>(null)
  const [step, setStep] = useState<Step>('select')
  const [quote, setQuote] = useState<Quote | null>(null)
  const [priceNotice, setPriceNotice] = useState<string | null>(null)
  const [buyError, setBuyError] = useState<string | null>(null)
  const [order, setOrder] = useState<GiftCardOrder | null>(null)
  const [copied, setCopied] = useState(false)

  // Idempotency key lifecycle, the same shape every other money flow here
  // uses (see `WithdrawFlow` in wallet-flows.tsx). A fresh key per call would
  // turn a retry of a POST that timed out in flight into a second purchase
  // and a second debit; the key is therefore held, rotated when the shopper
  // changes which pack they are buying, and rotated again after a success.
  const keyRef = useRef<string>(newIdempotencyKey())
  const keyPackRef = useRef<number | null>(null)
  function keyFor(packId: number): string {
    if (keyPackRef.current !== null && keyPackRef.current !== packId) {
      keyRef.current = newIdempotencyKey()
    }
    keyPackRef.current = packId
    return keyRef.current
  }
  function rotateKey() {
    keyRef.current = newIdempotencyKey()
    keyPackRef.current = null
  }

  const buy = useMutation({
    mutationFn: (v: { input: BuyGiftCardInput; key: string }) => buyGiftCard(v.input, v.key),
  })

  const products = catalogue.data?.products ?? []
  const groups = useMemo(() => groupByCategory(products), [products])

  const selectedProduct =
    products.find((p) => p.productId === selectedProductId) ?? products[0] ?? null
  const inStockPacks: GiftCardPack[] = selectedProduct?.packs.filter((p) => p.inStock) ?? []
  const selectedPack =
    inStockPacks.find((p) => p.packId === selectedPackId) ?? inStockPacks[0] ?? null

  // Default to the catalogue's first product/pack once it loads. The
  // catalogue is the only source of what is actually offered — nothing here
  // is hardcoded.
  useEffect(() => {
    if (selectedProductId === null && products.length > 0) {
      setSelectedProductId(products[0].productId)
    }
  }, [products, selectedProductId])

  useEffect(() => {
    if (!selectedProduct) return
    const packs = selectedProduct.packs.filter((p) => p.inStock)
    if (packs.length > 0 && !packs.some((p) => p.packId === selectedPackId)) {
      setSelectedPackId(packs[0].packId)
    }
  }, [selectedProduct, selectedPackId])

  const orderId = order?.id ?? null
  const orderStatus = useQuery({
    queryKey: ['store', 'order-status', orderId],
    queryFn: async () => {
      const mine = await fetchMyVouchers()
      return mine.find((o) => o.id === orderId) ?? order!
    },
    enabled: step === 'success' && !!orderId,
    initialData: order ?? undefined,
    refetchInterval: (q) => {
      const status = q.state.data?.status
      return status && !TERMINAL_STATUSES.includes(status) ? 2000 : false
    },
  })
  const currentOrder = orderStatus.data ?? order

  const code = useQuery({
    queryKey: ['store', 'voucher-code', orderId],
    queryFn: () => revealVoucher(orderId!),
    enabled: step === 'success' && currentOrder?.status === 'COMPLETED',
    retry: false,
  })

  const reachability = catalogue.data?.reachability
  // The catalogue prices every pack in one render off one rate fetch (see
  // `CatalogueService.browse()`), so a missing `usdtAmount` on the selected
  // pack means the whole render came back without a trustworthy rate, not
  // that this one pack is special.
  const rateAvailable = selectedPack?.usdtAmount != null
  const canBuy = reachability === 'OK' && rateAvailable

  function reset() {
    setSelectedProductId(null)
    setSelectedPackId(null)
    setStep('select')
    setQuote(null)
    setPriceNotice(null)
    setBuyError(null)
    setOrder(null)
    setCopied(false)
  }

  /**
   * What the "the price changed" screen is allowed to show, and where each
   * figure may come from. Two different refusals land here:
   *
   * - The USDT leg refused (`purchase.service.ts`'s tolerance band). The body
   *   carries both figures, computed together at submit time off one rate.
   *   That pair is the most authoritative thing available; it is used as is.
   * - The rupee leg refused. The body carries the new rupee price and no USDT
   *   figure at all — the engine had not read a rate yet. Keeping the USDT
   *   number already on screen would show a figure the engine cannot produce,
   *   and the confirm tap would be refused a second time on exactly that
   *   stale number. So the catalogue is refreshed and the pack's own priced
   *   pair is taken instead — price and USDT from the same render, never one
   *   of each, and never arithmetic in the browser.
   */
  async function quoteAfterPriceChange(
    packId: number,
    err: PriceChangedError,
    shown: Quote,
  ): Promise<Quote> {
    if (err.newPriceInr && err.newUsdt) {
      return { priceInr: err.newPriceInr, usdt: err.newUsdt }
    }

    await qc.invalidateQueries({ queryKey: CATALOGUE_KEY })
    const fresh = qc.getQueryData<Catalogue>(CATALOGUE_KEY)
    const pack = fresh?.products.flatMap((p) => p.packs).find((p) => p.packId === packId)
    if (pack?.usdtAmount) {
      return { priceInr: pack.priceInr, usdt: pack.usdtAmount }
    }
    return {
      priceInr: err.newPriceInr ?? shown.priceInr,
      usdt: err.newUsdt ?? shown.usdt,
    }
  }

  async function handleBuyTap() {
    if (!selectedPack || !canBuy || !selectedPack.usdtAmount) return
    const pack = selectedPack
    // Narrowed by the guard above: `usdtAmount` is non-null here.
    const shownUsdt = pack.usdtAmount as string
    setBuyError(null)
    try {
      const result = await buy.mutateAsync({
        input: {
          packId: pack.packId,
          // The exact figures the catalogue showed — the server echoes both
          // back against what it computes fresh at submit time, and a 409
          // here means the price genuinely moved in between.
          shownPriceInr: pack.priceInr,
          shownUsdt,
        },
        key: keyFor(pack.packId),
      })
      rotateKey()
      setOrder(result)
      setStep('success')
    } catch (err) {
      if (err instanceof PriceChangedError) {
        // A new price is a new intent, and this key is spent on a refusal.
        rotateKey()
        setQuote(
          await quoteAfterPriceChange(pack.packId, err, {
            priceInr: pack.priceInr,
            usdt: shownUsdt,
          }),
        )
        setPriceNotice(err.message)
        setStep('confirm')
      } else {
        setBuyError(err instanceof Error ? err.message : 'That purchase could not be completed.')
      }
    }
  }

  async function handleConfirmTap() {
    if (!selectedPack || !quote) return
    const pack = selectedPack
    try {
      const result = await buy.mutateAsync({
        input: {
          packId: pack.packId,
          shownPriceInr: quote.priceInr,
          shownUsdt: quote.usdt,
        },
        key: keyFor(pack.packId),
      })
      rotateKey()
      setOrder(result)
      setStep('success')
    } catch (err) {
      if (err instanceof PriceChangedError) {
        rotateKey()
        setQuote(await quoteAfterPriceChange(pack.packId, err, quote))
        setPriceNotice(err.message)
      } else {
        setBuyError(err instanceof Error ? err.message : 'That purchase could not be completed.')
        setStep('select')
      }
    }
  }

  function handleCopy() {
    if (!code.data) return
    const text = code.data.pin ? `${code.data.code}\nPIN: ${code.data.pin}` : code.data.code
    navigator.clipboard?.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="space-y-3.5 max-w-lg mx-auto w-full pb-28">
      {/* Header */}
      <div className="pb-2 border-b border-slate-100 dark:border-slate-800 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BackButton fallback="/customer/dashboard" />
            <div className="w-8 h-8 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Gift className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-black text-slate-900 dark:text-white whitespace-nowrap tracking-tight">
                Gift Cards &amp; Vouchers
              </h1>
              <p className="text-[11px] text-slate-500">Instant delivery, paid in USDT</p>
            </div>
          </div>

          <Link
            to="/customer/gift-cards/orders"
            className="px-2.5 py-1 rounded-xl text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 flex items-center gap-1 transition-all whitespace-nowrap shadow-2xs shrink-0"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>My Vouchers</span>
          </Link>
        </div>
      </div>

      {step === 'success' ? (
        <div className="p-6 text-center space-y-4 rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 shadow-2xs">
          {currentOrder?.status === 'FAILED' ? (
            <>
              <div className="w-16 h-16 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto ring-8 ring-rose-500/10">
                <AlertTriangle className="w-8 h-8" />
              </div>
              <h4 className="text-base font-black text-slate-900 dark:text-white">
                That purchase could not be completed
              </h4>
              <p className="text-xs text-slate-500">
                Nothing is owed — any locked funds are returned automatically.
              </p>
              <Button
                onClick={reset}
                className="w-full py-2.5 rounded-xl font-bold bg-[#22c55e] hover:bg-[#16a34a] text-white"
              >
                Done
              </Button>
            </>
          ) : currentOrder?.status === 'MANUAL_REVIEW' ? (
            <>
              <div className="w-16 h-16 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto ring-8 ring-amber-500/10">
                <AlertTriangle className="w-8 h-8" />
              </div>
              <h4 className="text-base font-black text-slate-900 dark:text-white">
                Your purchase is under review
              </h4>
              <p className="text-xs text-slate-500">Check My Vouchers shortly for an update.</p>
              <Button
                onClick={reset}
                className="w-full py-2.5 rounded-xl font-bold bg-[#22c55e] hover:bg-[#16a34a] text-white"
              >
                Done
              </Button>
            </>
          ) : currentOrder?.status !== 'COMPLETED' ? (
            <>
              <Loader2 className="w-8 h-8 mx-auto animate-spin text-amber-500" />
              <p className="text-xs text-slate-500">Finalising your gift card…</p>
            </>
          ) : code.isError ? (
            <>
              <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto ring-8 ring-emerald-500/10">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <p className="text-xs text-slate-500">
                Your gift card is ready, but the code could not be loaded just now.
              </p>
              <Button
                onClick={reset}
                className="w-full py-2.5 rounded-xl font-bold bg-[#22c55e] hover:bg-[#16a34a] text-white"
              >
                Done
              </Button>
            </>
          ) : code.data ? (
            <>
              <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto ring-8 ring-emerald-500/10">
                <CheckCircle2 className="w-8 h-8" />
              </div>

              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full">
                  Voucher Generated Instantly
                </span>
                <h4 className="text-xl font-black text-slate-900 dark:text-white mt-1">
                  {currentOrder.productName} {currentOrder.packLabel}
                </h4>
                <p className="text-xs text-slate-500">Paid: ₹{currentOrder.priceInr}</p>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                <span className="text-[10px] font-extrabold uppercase text-slate-400 tracking-wider block">
                  Your Digital Code{code.data.pin ? ' / PIN' : ''}
                </span>
                <div className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                  <span className="font-mono text-sm font-black text-slate-900 dark:text-white tracking-wider">
                    {code.data.code}
                    {code.data.pin ? ` · ${code.data.pin}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="p-1.5 rounded-lg bg-emerald-500 text-white hover:bg-emerald-600 transition-colors cursor-pointer flex items-center gap-1 text-xs font-bold"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <p className="text-[10px] text-slate-500 text-left pt-1">
                  Redeem on {currentOrder.productName}'s app or website at checkout.
                </p>
              </div>

              <Button
                onClick={reset}
                className="w-full py-2.5 rounded-xl font-bold bg-[#22c55e] hover:bg-[#16a34a] text-white"
              >
                Done &amp; Save Voucher
              </Button>
            </>
          ) : (
            <>
              <Loader2 className="w-8 h-8 mx-auto animate-spin text-amber-500" />
              <p className="text-xs text-slate-500">Fetching your code securely…</p>
            </>
          )}
        </div>
      ) : step === 'confirm' && selectedProduct && selectedPack && quote ? (
        <div className="p-4 space-y-4 rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 shadow-2xs">
          <div>
            <h4 className="text-sm font-black text-slate-900 dark:text-white">
              Confirm your purchase
            </h4>
            <p className="text-xs text-slate-500">
              {selectedProduct.name} — {selectedPack.label}
            </p>
          </div>

          {priceNotice && (
            <div className="p-3 rounded-2xl bg-amber-400/10 border border-amber-400/20 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <p className="leading-snug">{priceNotice}</p>
            </div>
          )}

          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs">
            <div>
              <span className="text-slate-500 dark:text-slate-400 block text-[10px]">
                Total USDT to Deduct
              </span>
              <span className="text-base font-extrabold text-[#f7a83b] dark:text-[#f7a83b] font-mono">
                {quote.usdt} USDT
              </span>
            </div>
            <div className="text-right">
              <span className="text-[10px] text-slate-400 block">Voucher Value</span>
              <span className="text-sm font-bold text-slate-900 dark:text-white font-mono">
                ₹{quote.priceInr}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
            <span>Once revealed, a gift card code cannot be returned or refunded.</span>
          </p>

          <Button
            onClick={handleConfirmTap}
            disabled={buy.isPending}
            className="w-full py-3 rounded-2xl font-black bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 shadow-md shadow-amber-400/20 text-xs flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {buy.isPending ? (
              <span>Processing…</span>
            ) : (
              <>
                <span>Confirm &amp; Pay</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          {catalogue.isLoading && (
            <p className="text-xs text-slate-500 text-center py-6">Loading gift cards…</p>
          )}

          {catalogue.isError && (
            <p className="text-xs text-slate-500 text-center py-6">
              Could not load the gift card catalogue right now.
            </p>
          )}

          {reachability === 'UNREACHABLE' && (
            <div className="p-3 rounded-2xl bg-rose-400/10 border border-rose-400/20 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
              <p className="leading-snug">Gift cards aren't available to buy right now.</p>
            </div>
          )}

          {catalogue.data && reachability !== 'UNREACHABLE' && (
            <>
              {reachability === 'GRACE' && (
                <div className="p-3 rounded-2xl bg-amber-400/10 border border-amber-400/20 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <p className="leading-snug">
                    Buying is paused while we reconnect to the gift card provider.
                  </p>
                </div>
              )}

              {reachability === 'OK' && selectedPack && !rateAvailable && (
                <div className="p-3 rounded-2xl bg-amber-400/10 border border-amber-400/20 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <p className="leading-snug">
                    Live pricing is temporarily unavailable, so buying is paused for now.
                  </p>
                </div>
              )}

              {buyError && (
                <div className="p-3 rounded-2xl bg-rose-400/10 border border-rose-400/20 text-[11px] text-slate-600 dark:text-slate-300">
                  <p className="leading-snug">{buyError}</p>
                </div>
              )}

              <div className="space-y-3">
                {groups.map((group) => (
                  <div key={group.category}>
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-2">
                      {group.category}
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {group.products.map((product) => {
                        const isSelected = selectedProduct?.productId === product.productId
                        const asset = brandAsset(product.keyword)
                        return (
                          <button
                            key={product.productId}
                            type="button"
                            onClick={() => {
                              setSelectedProductId(product.productId)
                              setSelectedPackId(null)
                            }}
                            className={cn(
                              'p-2.5 rounded-2xl border text-left transition-all cursor-pointer flex items-center gap-2',
                              isSelected
                                ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/30 ring-1 ring-emerald-500/30'
                                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            )}
                          >
                            {asset.logo ? (
                              <img
                                src={asset.logo}
                                alt=""
                                className="w-7 h-7 rounded-lg object-contain shrink-0 bg-white"
                              />
                            ) : (
                              <span
                                className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center text-xs font-black text-white"
                                style={{ backgroundColor: asset.colour }}
                              >
                                {product.name.charAt(0).toUpperCase()}
                              </span>
                            )}
                            <span className="text-xs font-black text-slate-900 dark:text-white truncate">
                              {product.name}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {selectedProduct && (
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-2">
                    Choose a pack
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {inStockPacks.map((pack) => (
                      <button
                        key={pack.packId}
                        type="button"
                        onClick={() => setSelectedPackId(pack.packId)}
                        className={cn(
                          'py-2 px-2 rounded-xl border text-center transition-all cursor-pointer',
                          selectedPack?.packId === pack.packId
                            ? 'border-[#f7a83b] bg-[#f7a83b] text-slate-950 font-black shadow-xs'
                            : 'border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-100 font-bold text-xs'
                        )}
                      >
                        <span className="text-xs font-bold block truncate">{pack.label}</span>
                        <span className="text-[10px] font-mono block">₹{pack.priceInr}</span>
                      </button>
                    ))}
                    {inStockPacks.length === 0 && (
                      <p className="text-[11px] text-slate-500 col-span-2">
                        No packs are currently in stock for this brand.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {selectedPack && (
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block text-[10px]">
                      Total USDT to Deduct
                    </span>
                    <span className="text-base font-extrabold text-[#f7a83b] dark:text-[#f7a83b] font-mono">
                      {selectedPack.usdtAmount ? `${selectedPack.usdtAmount} USDT` : '—'}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 block">Voucher Value</span>
                    <span className="text-sm font-bold text-slate-900 dark:text-white font-mono">
                      ₹{selectedPack.priceInr}
                    </span>
                  </div>
                </div>
              )}

              <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span>Once revealed, a gift card code cannot be returned or refunded.</span>
              </p>

              <Button
                onClick={handleBuyTap}
                disabled={!canBuy || buy.isPending}
                className="w-full py-3 rounded-2xl font-black bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 shadow-md shadow-amber-400/20 text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {buy.isPending ? (
                  <span>Processing…</span>
                ) : (
                  <>
                    <span>Buy {selectedProduct?.name ?? 'Voucher'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </>
                )}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
