import { Link } from 'react-router-dom'
import {
  Wallet,
  ArrowDownToLine,
  Gift,
  Receipt,
  Percent,
  Gamepad2,
  Users,
  MoreHorizontal,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/lib/language'

interface QuickActionGridProps {
  onOpenMore?: () => void
  onAction?: (actionId: string) => void
}

export function QuickActionGrid({ onOpenMore, onAction }: QuickActionGridProps) {
  const { t } = useLanguage()

  const actions = [
    {
      id: 'wallet',
      label: t('dash.wallet') || 'Wallet',
      icon: Wallet,
      to: '/customer/wallet',
    },
    {
      id: 'buy',
      label: t('dash.buy') || 'Buy Crypto',
      icon: ArrowDownToLine,
      to: '/customer/buy',
    },
    {
      id: 'gifts',
      label: t('dash.gifts') || 'Gift Cards',
      icon: Gift,
      to: '/customer/gift-cards',
    },
    {
      id: 'bills',
      label: t('dash.bills') || 'Bills & Utility',
      icon: Receipt,
      actionId: 'bills',
    },
    {
      id: 'offers',
      label: t('dash.offers') || 'Offers',
      icon: Percent,
      actionId: 'offers',
    },
    {
      id: 'gaming',
      label: t('dash.gameTopup') || 'Game Topup',
      icon: Gamepad2,
      badge: 'HOT',
      badgeColor: 'bg-gradient-to-r from-amber-400 to-[#f7a83b] text-slate-950 font-black',
      actionId: 'gaming',
    },
    {
      id: 'community',
      label: t('dash.community') || 'Refer & Earn',
      icon: Users,
      badge: 'Top',
      badgeColor: 'bg-[#f7a83b] text-slate-950 font-black',
      actionId: 'community',
    },
    {
      id: 'more',
      label: t('dash.more') || 'More',
      icon: MoreHorizontal,
      isMore: true,
    },
  ]

  return (
    <div className="w-full py-1">
      <div className="grid grid-cols-4 gap-y-3.5 min-[380px]:gap-y-4 sm:gap-y-4.5 gap-x-1.5 min-[380px]:gap-x-2.5">
        {actions.map((item) => {
          const Icon = item.icon

          const btnContent = (
            <div className="flex flex-col items-center justify-start group cursor-pointer text-center relative min-w-0 w-full">
              <div className="relative mb-2">
                {/* Badge if present */}
                {item.badge && (
                  <span
                    className={cn(
                      'absolute -top-1.5 -right-1.5 text-[8.5px] font-black px-1.5 py-0.5 rounded-full shadow-xs z-10 whitespace-nowrap leading-none',
                      item.badgeColor || 'bg-emerald-500 text-white'
                    )}
                  >
                    {item.badge}
                  </span>
                )}

                <div
                  className={cn(
                    'w-[54px] h-[54px] min-[380px]:w-[60px] min-[380px]:h-[60px] sm:w-16 sm:h-16 rounded-[18px] sm:rounded-[20px] flex items-center justify-center transition-all duration-200 shadow-xs',
                    'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200',
                    'group-hover:bg-slate-100 dark:group-hover:bg-slate-700 group-hover:scale-105 active:scale-95',
                    'border border-slate-200/60 dark:border-slate-700/70'
                  )}
                >
                  <Icon className="w-6 h-6 min-[380px]:w-[26px] min-[380px]:h-[26px] sm:w-7 sm:h-7 stroke-[1.9] group-hover:text-[#f7a83b] transition-colors" />
                </div>
              </div>

              <span className="text-[11px] min-[380px]:text-xs font-semibold text-slate-700 dark:text-slate-300 leading-tight truncate max-w-full px-0.5 group-hover:text-slate-900 dark:group-hover:text-white transition-colors">
                {item.label}
              </span>
            </div>
          )

          if (item.isMore) {
            return (
              <button
                key={item.id}
                type="button"
                onClick={onOpenMore}
                className="focus:outline-none"
                aria-label="View all platform features"
              >
                {btnContent}
              </button>
            )
          }

          if (item.actionId && onAction) {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onAction(item.actionId!)}
                className="focus:outline-none"
                aria-label={item.label}
              >
                {btnContent}
              </button>
            )
          }

          if (item.to) {
            return (
              <Link key={item.id} to={item.to}>
                {btnContent}
              </Link>
            )
          }

          return <div key={item.id}>{btnContent}</div>
        })}
      </div>
    </div>
  )
}
