import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { Menu, X } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { TelegramAppIcon, XAppIcon } from '@/components/brand/SocialIcons'
import { ThemeToggle } from '@/components/brand/ThemeToggle'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const links = [
  { to: '/', label: 'Home' },
  { to: '/features', label: 'Features' },
  { to: '/how-it-works', label: 'How it works' },
  { to: '/security', label: 'Security' },
  { to: '/merchant', label: 'Become a merchant' },
  { to: '/help', label: 'Help' },
]

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)
  const location = useLocation()

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12)
    onScroll()
    window.addEventListener('scroll', onScroll)
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => setOpen(false), [location.pathname])

  return (
    <header
      className={cn(
        'sticky top-0 z-40 border-b border-transparent transition',
        scrolled && 'border-nx-line bg-nx-bg/80 backdrop-blur-xl',
      )}
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
        <Link to="/" aria-label="RootP2P home">
          <Logo />
        </Link>
        <nav className="hidden items-center gap-5 xl:gap-6 lg:flex">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.to === '/'}
              className={({ isActive }) =>
                cn(
                  'text-sm font-medium text-nx-muted hover:text-nx-text transition-colors whitespace-nowrap',
                  isActive && 'text-nx-text font-semibold',
                )
              }
            >
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="hidden items-center gap-2.5 lg:flex shrink-0">
          <ThemeToggle />
          <Link to="/login">
            <Button variant="ghost" size="sm" className="rounded-full px-5 font-semibold transition-all hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-400">
              Sign in
            </Button>
          </Link>
          <Link to="/register">
            <Button size="sm" className="rounded-full px-5 font-semibold bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-600 text-white shadow-[0_4px_18px_rgba(99,102,241,0.35)] hover:shadow-[0_6px_24px_rgba(99,102,241,0.55)] hover:scale-[1.03] active:scale-[0.97] transition-all">
              Get started
            </Button>
          </Link>
        </div>
        <div className="flex items-center gap-2 lg:hidden">
          <ThemeToggle />
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-nx-line bg-nx-bg2/90 text-nx-text hover:bg-nx-surface transition-colors cursor-pointer"
          >
            {open ? <X className="h-4.5 w-4.5" /> : <Menu className="h-4.5 w-4.5" />}
          </button>
        </div>
      </div>
      {open && (
        <div className="border-t border-nx-line bg-nx-bg2/95 backdrop-blur-xl px-4 py-4 lg:hidden space-y-1 shadow-xl">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.to === '/'}
              className={({ isActive }) =>
                cn(
                  'block rounded-xl px-3 py-2.5 text-sm font-medium text-nx-muted hover:bg-nx-bg hover:text-nx-text transition-colors',
                  isActive && 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-semibold',
                )
              }
            >
              {l.label}
            </NavLink>
          ))}
          <div className="pt-2.5 border-t border-nx-line/60 my-2">
            <span className="text-[10px] font-bold text-nx-muted uppercase tracking-wider block mb-1.5 px-1">Direct Portals</span>
            <div className="grid grid-cols-3 gap-2 py-0.5">
              <Link to="/customer/dashboard" className="text-center py-2 px-2 rounded-xl bg-nx-bg text-xs font-semibold text-nx-text border border-nx-line">
                Customer
              </Link>
              <Link to="/merchant/dashboard" className="text-center py-2 px-2 rounded-xl bg-nx-bg text-xs font-semibold text-emerald-500 dark:text-emerald-400 border border-emerald-500/20">
                Merchant
              </Link>
              <Link to="/admin/dashboard" className="text-center py-2 px-2 rounded-xl bg-nx-bg text-xs font-semibold text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
                Admin
              </Link>
            </div>
          </div>
          <div className="pt-2 flex flex-col min-[360px]:flex-row gap-2.5 border-t border-nx-line">
            <Link to="/login" className="flex-1">
              <Button variant="ghost" className="w-full rounded-full font-semibold border border-nx-line">
                Sign in
              </Button>
            </Link>
            <Link to="/register" className="flex-1">
              <Button className="w-full rounded-full font-semibold bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-md">
                Get started
              </Button>
            </Link>
          </div>
        </div>
      )}
    </header>
  )
}

export function SiteFooter() {
  return (
    <footer className="border-t border-nx-line bg-nx-bg2">
      <div className="mx-auto grid max-w-6xl grid-cols-2 gap-8 px-4 py-10 sm:py-12 md:grid-cols-3 lg:grid-cols-12">
        <div className="col-span-2 md:col-span-3 lg:col-span-5">
          <Logo />
          <p className="mt-3 text-sm text-nx-muted leading-relaxed max-w-md">
            Next-generation P2P liquidity engine for USDT ⇄ INR swaps. Built for sub-minute settlements, 100% automated escrow security, and instant UPI payment rails.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <a
              href="https://t.me/Rootp2pofficial"
              target="_blank"
              rel="noopener noreferrer"
              title="Join RootP2P on Telegram (@Rootp2pofficial)"
              className="inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-sky-700 dark:text-sky-300 transition-all hover:-translate-y-0.5 whitespace-nowrap"
            >
              <TelegramAppIcon className="w-4 h-4 shrink-0" />
              <span>Telegram</span>
              <span aria-hidden="true" className="text-[10px] opacity-75">↗</span>
            </a>

            <a
              href="https://x.com/ROOTP2P"
              target="_blank"
              rel="noopener noreferrer"
              title="Follow RootP2P on X (@ROOTP2P)"
              className="inline-flex items-center gap-2 rounded-full border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700 px-3 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100 transition-all hover:-translate-y-0.5 whitespace-nowrap"
            >
              <XAppIcon className="w-4 h-4 shrink-0" />
              <span>X / Twitter</span>
              <span aria-hidden="true" className="text-[10px] opacity-75">↗</span>
            </a>
          </div>
        </div>
        {[
          {
            title: 'Product & Portals',
            span: 'lg:col-span-3',
            items: [
              ['/customer/dashboard', 'Customer App'],
              ['/merchant/dashboard', 'Merchant Desk'],
              ['/admin/dashboard', 'Admin Console'],
              ['/features', 'Features'],
              ['/how-it-works', 'How it works'],
              ['/fees', 'Fees'],
            ],
          },
          {
            title: 'Company',
            span: 'lg:col-span-2',
            items: [
              ['/about', 'About'],
              ['/blog', 'Journal'],
              ['/security', 'Security'],
              ['/contact', 'Contact'],
            ],
          },
          {
            title: 'Legal',
            span: 'col-span-2 md:col-span-1 lg:col-span-2',
            items: [
              ['/terms', 'Terms'],
              ['/privacy', 'Privacy'],
              ['/risk-disclosure', 'Risk disclosure'],
              ['/refund-policy', 'Refunds'],
              ['/cookie-policy', 'Cookies'],
            ],
          },
        ].map((col) => (
          <div key={col.title} className={col.span}>
            <p className="text-sm font-semibold text-nx-text">{col.title}</p>
            <ul className="mt-3 space-y-2">
              {col.items.map(([to, label]) => (
                <li key={to}>
                  <Link to={to} className="text-sm text-nx-muted hover:text-nx-text transition-colors">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="border-t border-nx-line px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-xs text-nx-muted">
        © {new Date().getFullYear()} RootP2P · Prototype environment · Simulated balances only
      </p>
    </footer>
  )
}

export function PrototypeBanner() {
  return (
    <div className="bg-nx-accent/15 px-4 py-2 text-center text-xs text-nx-text">
      Prototype mode: every balance, rate, order, and payment event is simulated. No real money moves.
    </div>
  )
}
