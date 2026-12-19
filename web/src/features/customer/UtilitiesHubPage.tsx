import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  Car,
  CreditCard,
  Droplets,
  Flame,
  Receipt,
  Search,
  ShieldCheck,
  Smartphone,
  Tv,
  Wifi,
  X,
  Zap,
} from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/lib/language'
import { dp2, fetchOverview, grp2 } from './wallet-adapter'
import { BillPaymentModal } from './components/BillPaymentModal'

type UtilityServiceId =
  | 'recharge'
  | 'dth'
  | 'electricity'
  | 'broadband'
  | 'gas'
  | 'water'
  | 'fastag'
  | 'creditcard'

type ServiceGroup = 'Live Recharges' | 'Home Bills' | 'Travel & Finance'

interface UtilityServiceCard {
  id: UtilityServiceId
  label: string
  operators: string
  group: ServiceGroup
  tint: string
  iconBg: string
  iconColor: string
  icon: typeof Smartphone
  liveRoute?: string
  tag?: string
}

const UTILITY_SERVICES: UtilityServiceCard[] = [
  {
    id: 'recharge',
    label: 'Mobile Prepaid',
    operators: 'Jio, Airtel, Vi, BSNL',
    group: 'Live Recharges',
    tint: '#f7a83b',
    iconBg: 'bg-amber-50 dark:bg-amber-950/50',
    iconColor: 'text-[#d97706] dark:text-[#ffd166]',
    icon: Smartphone,
    liveRoute: '/customer/utilities/mobile-recharge',
    tag: 'Instant Live',
  },
  {
    id: 'dth',
    label: 'DTH / Cable TV',
    operators: 'Tata Play, Airtel, Dish, Sun',
    group: 'Live Recharges',
    tint: '#8b5cf6',
    iconBg: 'bg-purple-50 dark:bg-purple-950/50',
    iconColor: 'text-purple-600 dark:text-purple-400',
    icon: Tv,
    liveRoute: '/customer/utilities/dth',
    tag: 'Instant Live',
  },
  {
    id: 'electricity',
    label: 'Electricity Bill',
    operators: 'BESCOM, Adani, Tata Power',
    group: 'Home Bills',
    tint: '#eab308',
    iconBg: 'bg-yellow-50 dark:bg-yellow-950/50',
    iconColor: 'text-amber-600 dark:text-amber-400',
    icon: Zap,
  },
  {
    id: 'broadband',
    label: 'Broadband / Wi-Fi',
    operators: 'JioFiber, Airtel Xstream, ACT',
    group: 'Home Bills',
    tint: '#10b981',
    iconBg: 'bg-emerald-50 dark:bg-emerald-950/50',
    iconColor: 'text-emerald-600 dark:text-emerald-400',
    icon: Wifi,
  },
  {
    id: 'gas',
    label: 'Piped Gas (PNG)',
    operators: 'MGL, IGL, Gujarat Gas',
    group: 'Home Bills',
    tint: '#f43f5e',
    iconBg: 'bg-rose-50 dark:bg-rose-950/50',
    iconColor: 'text-rose-600 dark:text-rose-400',
    icon: Flame,
  },
  {
    id: 'water',
    label: 'Water Utility',
    operators: 'DJB, BWSSB, MCGM Mumbai',
    group: 'Home Bills',
    tint: '#06b6d4',
    iconBg: 'bg-cyan-50 dark:bg-cyan-950/50',
    iconColor: 'text-cyan-600 dark:text-cyan-400',
    icon: Droplets,
  },
  {
    id: 'fastag',
    label: 'FASTag Toll',
    operators: 'ICICI, SBI, HDFC, Paytm',
    group: 'Travel & Finance',
    tint: '#14b8a6',
    iconBg: 'bg-teal-50 dark:bg-teal-950/50',
    iconColor: 'text-teal-600 dark:text-teal-400',
    icon: Car,
  },
  {
    id: 'creditcard',
    label: 'Credit Card Bill',
    operators: 'HDFC, SBI, ICICI, Axis Bank',
    group: 'Travel & Finance',
    tint: '#6366f1',
    iconBg: 'bg-indigo-50 dark:bg-indigo-950/50',
    iconColor: 'text-indigo-600 dark:text-indigo-400',
    icon: CreditCard,
  },
]

const CATEGORIES: Array<'ALL' | ServiceGroup> = [
  'ALL',
  'Live Recharges',
  'Home Bills',
  'Travel & Finance',
]

export function UtilitiesHub() {
  const { t } = useLanguage()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | ServiceGroup>('ALL')
  const [selectedCat, setSelectedCat] = useState<UtilityServiceId>('electricity')
  const [isModalOpen, setIsModalOpen] = useState(false)

  // Deep-link support: /customer/utilities?service=electricity opens the preview directly
  useEffect(() => {
    const param = searchParams.get('service') as UtilityServiceId | null
    if (!param) return
    const match = UTILITY_SERVICES.find((s) => s.id === param)
    if (!match) return
    if (match.liveRoute) {
      navigate(match.liveRoute, { replace: true })
      return
    }
    setSelectedCat(match.id)
    setIsModalOpen(true)
  }, [searchParams, navigate])

  const overviewQuery = useQuery({
    queryKey: ['overview'],
    queryFn: fetchOverview,
    retry: false,
  })
  const availableUsdt = overviewQuery.data?.wallet?.availableUsdt
    ? dp2(overviewQuery.data.wallet.availableUsdt)
    : null
  const liveRate = overviewQuery.data?.usdtInrRate
    ? grp2(overviewQuery.data.usdtInrRate)
    : null

  const liveServices = useMemo(
    () => UTILITY_SERVICES.filter((s) => !!s.liveRoute),
    [],
  )

  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return UTILITY_SERVICES.filter((s) => {
      if (selectedCategory !== 'ALL' && s.group !== selectedCategory) return false
      if (!q) return true
      return (
        s.label.toLowerCase().includes(q) ||
        s.operators.toLowerCase().includes(q) ||
        s.group.toLowerCase().includes(q)
      )
    })
  }, [searchQuery, selectedCategory])

  const openService = (service: UtilityServiceCard) => {
    if (service.liveRoute) {
      navigate(service.liveRoute)
      return
    }
    setSelectedCat(service.id)
    setIsModalOpen(true)
  }

  const closeModal = () => {
    setIsModalOpen(false)
    if (searchParams.has('service')) {
      const next = new URLSearchParams(searchParams)
      next.delete('service')
      setSearchParams(next, { replace: true })
    }
  }

  return (
    <div className="space-y-4 max-w-xl mx-auto w-full pb-2">
      {/* Header (single-line crisp layout, mirrors GiftCardsPage) */}
      <div className="pb-2.5 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BackButton fallback="/customer/dashboard" />
            <div className="min-w-0">
              <h1 className="text-[15px] sm:text-base font-black text-slate-900 dark:text-white whitespace-nowrap tracking-tight leading-tight">
                {t('utils.title')}
              </h1>
              <p className="text-[10.5px] sm:text-[11px] text-slate-500 truncate leading-tight">
                {t('utils.subtitle')}
              </p>
            </div>
          </div>

          <Link
            to="/customer/utilities/recharges"
            className="px-3 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs font-extrabold text-slate-950 bg-gradient-to-r from-[#ffd166] to-[#f7a83b] hover:brightness-105 flex items-center gap-1 transition-all whitespace-nowrap shadow-xs shrink-0 active:scale-95"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>{t('utils.myRecharges')}</span>
          </Link>
        </div>
      </div>

      {/* Search Bar (pinned at top below header) */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search Mobile, DTH, Electricity, FASTag, Gas..."
          className="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#f7a83b]/45 shadow-xs"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Clear search"
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Spotlight Hero Banner (mirrors GiftCardsPage) */}
      <div className="rounded-[26px] bg-gradient-to-br from-[#111524] via-[#1b1812] to-[#0d121f] p-4 sm:p-5 text-white border border-[#f7a83b]/35 shadow-xl shadow-slate-950/10 relative overflow-hidden">
        <div className="absolute -top-12 -right-10 w-40 h-40 rounded-full bg-[#f7a83b]/25 blur-2xl pointer-events-none" />
        <div className="absolute -bottom-10 left-6 w-32 h-32 rounded-full bg-emerald-500/15 blur-2xl pointer-events-none" />
        <div className="relative z-10 flex items-center justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-[#f7a83b]/20 text-[#ffd166] border border-[#f7a83b]/40">
              <Zap className="w-2.5 h-2.5" />
              {t('utils.heroBadge')}
            </span>
            <h2 className="text-[15px] sm:text-base font-black tracking-tight leading-snug">
              {t('utils.heroTitle')}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] font-semibold text-slate-200">
              <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                Mobile &amp; DTH Live
              </span>
              {availableUsdt && (
                <span className="px-2 py-0.5 rounded-lg bg-[#f7a83b]/15 text-[#ffd166] border border-[#f7a83b]/30 font-mono">
                  Bal: {availableUsdt} USDT
                </span>
              )}
              {liveRate && (
                <span className="px-2 py-0.5 rounded-lg bg-white/10 border border-white/10 font-mono">
                  1 USDT ≈ ₹{liveRate}
                </span>
              )}
            </div>
          </div>
          <div className="w-13 h-13 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-[#ffd166] via-[#f7a83b] to-[#d97706] text-slate-950 flex items-center justify-center shadow-lg shadow-amber-500/30 shrink-0 rotate-3 ring-2 ring-white/15">
            <Zap className="w-6 h-6 sm:w-7 sm:h-7 stroke-[2.2]" />
          </div>
        </div>
      </div>

      {/* Featured Live Services (Mobile Prepaid & DTH) */}
      {selectedCategory === 'ALL' && !searchQuery.trim() && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <h2 className="text-[13px] font-black text-slate-900 dark:text-white tracking-tight">
                Live Instant Recharges
              </h2>
            </div>
            <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
              A1Topup Engine
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {liveServices.map((srv) => {
              const Icon = srv.icon
              const quickOps =
                srv.id === 'recharge'
                  ? ['Jio', 'Airtel', 'Vi', 'BSNL']
                  : ['Tata Play', 'Airtel', 'Dish', 'Sun']
              return (
                <div
                  key={`live-${srv.id}`}
                  className="group relative flex flex-col justify-between p-3 rounded-[22px] border border-[#f7a83b]/35 bg-gradient-to-br from-[#f7a83b]/[0.08] via-white to-white dark:from-[#f7a83b]/12 dark:via-[#111827] dark:to-[#111827] hover:border-[#f7a83b]/75 shadow-xs hover:shadow-md hover:shadow-amber-500/10 text-left transition-all duration-200"
                >
                  <button
                    type="button"
                    onClick={() => openService(srv)}
                    className="text-left w-full cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2 w-full">
                      <div
                        className={cn(
                          'w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105',
                          srv.iconBg,
                          srv.iconColor,
                        )}
                      >
                        <Icon className="w-4.5 h-4.5 stroke-[2.2]" />
                      </div>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 whitespace-nowrap">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        LIVE
                      </span>
                    </div>

                    <p className="mt-2.5 text-[12px] font-extrabold text-slate-900 dark:text-white leading-tight">
                      {srv.label}
                    </p>
                  </button>

                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {quickOps.map((op) => (
                      <Link
                        key={op}
                        to={`${srv.liveRoute}?op=${encodeURIComponent(op)}`}
                        className="px-1.5 py-0.5 rounded-md bg-slate-100/90 dark:bg-slate-800/80 hover:bg-[#f7a83b] hover:text-slate-950 text-[9px] font-bold text-slate-600 dark:text-slate-300 transition-colors"
                      >
                        {op}
                      </Link>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => openService(srv)}
                    className="mt-2.5 pt-2 border-t border-[#f7a83b]/15 flex items-center justify-between gap-1 w-full cursor-pointer"
                  >
                    <span className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400">
                      Min ₹10
                    </span>
                    <span className="inline-flex items-center gap-0.5 px-2.5 py-0.5 rounded-full bg-[#f7a83b]/15 text-[10px] font-black text-[#b45309] dark:text-[#ffd166] group-hover:bg-[#f7a83b] group-hover:text-slate-950 transition-colors">
                      Recharge
                      <ArrowRight className="w-2.5 h-2.5" />
                    </span>
                  </button>
                </div>
              )
            })}
          </div>

          {/* One-Tap Popular Mobile Plans */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 space-y-2 shadow-2xs">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-black text-slate-900 dark:text-white">
                Popular Prepaid Packs
              </span>
              <span className="text-[10px] font-semibold text-slate-400">
                1-tap live USDT quote
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { amt: '199', desc: '1.5GB/day · 28d' },
                { amt: '299', desc: '2GB/day + 5G · 28d' },
                { amt: '719', desc: '1.5GB/day · 84d' },
                { amt: '999', desc: 'Unlim 5G · 84d' },
              ].map((pack) => (
                <Link
                  key={pack.amt}
                  to={`/customer/utilities/mobile-recharge?amount=${pack.amt}`}
                  className="p-2 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 hover:border-[#f7a83b] hover:bg-amber-50/60 dark:hover:bg-amber-950/30 transition-all text-left block"
                >
                  <span className="text-xs font-black font-mono text-slate-900 dark:text-white block">
                    ₹{pack.amt}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">
                    {pack.desc}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Category Filter Chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setSelectedCategory(cat)}
            className={cn(
              'px-3.5 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 transition-all cursor-pointer border',
              selectedCategory === cat
                ? 'bg-gradient-to-r from-slate-900 to-slate-800 dark:from-[#ffd166] dark:to-[#f7a83b] text-white dark:text-slate-950 border-transparent shadow-sm'
                : 'bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-[#f7a83b]/40',
            )}
          >
            {cat === 'ALL' ? 'All Services' : cat}
          </button>
        ))}
      </div>

      {/* All Bill & Utility Categories Grid (mirrors GiftCardsPage Brand Grid) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-xs px-0.5">
          <span className="font-black text-slate-900 dark:text-slate-100">
            All Billers &amp; Utilities ({filteredServices.length})
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            {liveServices.length} Live
          </span>
        </div>

        {filteredServices.length === 0 ? (
          <div className="p-8 rounded-3xl bg-white dark:bg-[#111827] border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-2.5">
            <Search className="w-6 h-6 mx-auto text-slate-400" />
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                No matching biller or utility found
              </p>
              <p className="text-[11px] text-slate-400">
                Try clearing your filter or searching another category.
              </p>
            </div>
            {(searchQuery || selectedCategory !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('')
                  setSelectedCategory('ALL')
                }}
                className="px-3.5 py-1.5 rounded-xl bg-slate-900 dark:bg-[#ffd166] text-white dark:text-slate-950 text-[11px] font-extrabold cursor-pointer hover:opacity-90"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {filteredServices.map((srv) => {
              const Icon = srv.icon
              const isLive = !!srv.liveRoute
              return (
                <button
                  key={srv.id}
                  type="button"
                  onClick={() => openService(srv)}
                  className="rounded-3xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-[#f7a83b]/75 shadow-xs hover:shadow-lg hover:shadow-amber-500/10 cursor-pointer hover:-translate-y-0.5 active:scale-[0.98] text-left transition-all duration-200 overflow-hidden flex flex-col justify-between group"
                >
                  <div
                    className="p-3 pb-2.5 flex items-center justify-between gap-1.5 border-b border-slate-100/90 dark:border-white/5"
                    style={{ backgroundColor: `${srv.tint}16` }}
                  >
                    <div
                      className={cn(
                        'w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 shadow-xs ring-1 ring-black/5 transition-transform group-hover:scale-105',
                        srv.iconBg,
                        srv.iconColor,
                      )}
                    >
                      <Icon className="w-5 h-5 stroke-[2]" />
                    </div>

                    {isLive ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        Live
                      </span>
                    ) : (
                      <DemoBadge />
                    )}
                  </div>

                  <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                    <div>
                      <p className="text-xs font-black text-slate-900 dark:text-white leading-tight">
                        {srv.label}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1">
                        {srv.operators}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-1">
                      <span className="text-[10px] font-semibold text-slate-400 truncate">
                        {isLive ? 'Instant USDT' : 'BBPS Preview'}
                      </span>
                      <span className="inline-flex items-center gap-0.5 px-2.5 py-0.5 rounded-full bg-[#f7a83b]/15 text-[10px] font-black text-[#b45309] dark:text-[#ffd166] group-hover:bg-[#f7a83b] group-hover:text-slate-950 transition-colors shrink-0">
                        {isLive ? 'Pay' : 'Preview'}
                        <ArrowRight className="w-2.5 h-2.5" />
                      </span>
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Out-of-v1 Bill Preview Modal (for Electricity, Broadband, Gas, Water, FASTag, Credit Card) */}
      <BillPaymentModal
        isOpen={isModalOpen}
        onClose={closeModal}
        initialCategory={selectedCat}
      />
    </div>
  )
}
