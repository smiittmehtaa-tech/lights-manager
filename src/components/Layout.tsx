import { LogOut, Menu } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { roleLabel, useAuth } from '../lib/auth'
import { navFor, type NavItem } from '../lib/nav'
import { Logo } from './Logo'
import { cx } from './ui'

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase()
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-800 font-semibold text-white',
        className ?? 'h-9 w-9 text-sm',
      )}
    >
      {initials(name)}
    </span>
  )
}

function SideLink({ item, onClick }: { item: NavItem; onClick?: () => void }) {
  const Icon = item.icon
  return (
    <NavLink
      to={item.to}
      end={item.to === '/'}
      onClick={onClick}
      className={({ isActive }) =>
        cx(
          'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition-colors',
          isActive ? 'bg-white/[0.08] text-white' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100',
        )
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={cx(
              'absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-brand-500 transition-opacity',
              isActive ? 'opacity-100' : 'opacity-0',
            )}
          />
          <Icon className={cx('h-5 w-5', isActive ? 'text-brand-400' : '')} />
          <span className="flex-1">{item.label}</span>
        </>
      )}
    </NavLink>
  )
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { profile, settings, perms, signOut } = useAuth()
  if (!profile) return null
  const items = navFor(perms)
  return (
    <div className="flex h-full flex-col border-r border-white/[0.06] bg-[#111114]">
      <Link to="/" onClick={onNavigate} className="flex items-center gap-3 px-5 pt-6 pb-7">
        <Logo className="h-12 w-12" />
        <span className="leading-tight">
          <span className="block text-base font-semibold tracking-tight text-white">
            {settings?.business_name ?? 'FL Lights'}
          </span>
          <span className="block text-xs text-zinc-500">Business Manager</span>
        </span>
      </Link>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-3">
        {[...new Set(items.map((i) => i.group))].map((g) => (
          <div key={g} className="space-y-0.5">
            <p className="px-3 pb-1 text-xs font-semibold text-zinc-500">{g}</p>
            {items.filter((i) => i.group === g).map((i) => (
              <SideLink key={i.to} item={i} onClick={onNavigate} />
            ))}
          </div>
        ))}
      </nav>

      <div className="m-3 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/[0.05]">
        <Link to="/account" onClick={onNavigate} className="flex items-center gap-3">
          <Avatar name={profile.full_name || profile.login || '?'} />
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-sm font-medium text-white">{profile.full_name || profile.login}</span>
            <span className="block text-xs text-zinc-400">
              {profile.is_main_owner ? 'Main owner' : roleLabel[profile.role]}
            </span>
          </span>
        </Link>
        <button
          onClick={signOut}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl py-2 text-sm text-zinc-400 transition-colors hover:bg-white/5 hover:text-white"
        >
          <LogOut className="h-4 w-4" /> Log out
        </button>
      </div>
    </div>
  )
}

export default function Layout() {
  const { profile, perms } = useAuth()
  const [drawer, setDrawer] = useState(false)
  const location = useLocation()
  useEffect(() => setDrawer(false), [location.pathname])
  if (!profile) return null

  const items = navFor(perms)
  const current = items.find((i) => (i.to === '/' ? location.pathname === '/' : location.pathname.startsWith(i.to)))
  const mobileItems = items.filter((i) => i.short)

  return (
    <div className="min-h-dvh lg:pl-64 print:min-h-0 print:pl-0">
      {/* PC: side menu */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block print:hidden">
        <Sidebar />
      </aside>

      {/* Phone: slide-in menu */}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/70" onClick={() => setDrawer(false)} />
          <div className="animate-fade-up absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-2xl">
            <Sidebar onNavigate={() => setDrawer(false)} />
          </div>
        </div>
      )}

      {/* Phone: top bar */}
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/[0.06] bg-[#0b0b0d]/90 px-4 py-2.5 backdrop-blur lg:hidden print:hidden">
        <Link to="/">
          <Logo className="h-9 w-9" />
        </Link>
        <span className="flex-1 truncate text-lg font-semibold tracking-tight">{current?.label ?? 'FL Lights'}</span>
        <Link to="/account" aria-label="My account">
          <Avatar name={profile.full_name || profile.login || '?'} className="h-9 w-9 text-xs" />
        </Link>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 pb-28 pt-6 sm:px-6 lg:px-10 lg:pb-12 lg:pt-10 print:max-w-none print:p-0">
        <Outlet />
      </main>

      {/* Phone: bottom bar */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-white/[0.06] bg-[#111114]/95 backdrop-blur lg:hidden print:hidden">
        <div className="mx-auto flex max-w-md">
          {mobileItems.map((i) => {
            const Icon = i.icon
            const main = i.to === '/sales'
            return (
              <NavLink
                key={i.to}
                to={i.to}
                end={i.to === '/'}
                className={({ isActive }) =>
                  cx('flex flex-1 flex-col items-center gap-1 py-2.5 text-xs font-medium', isActive ? 'text-brand-400' : 'text-zinc-400')
                }
              >
                {main ? (
                  <span className="-mt-6 flex h-13 w-13 items-center justify-center rounded-full bg-brand-500 text-white shadow-lg shadow-brand-500/30 ring-4 ring-[#111114]">
                    <Icon className="h-6 w-6" />
                  </span>
                ) : (
                  <Icon className="h-6 w-6" />
                )}
                <span className={cx(main && '-mt-1')}>{i.short}</span>
              </NavLink>
            )
          })}
          <button
            onClick={() => setDrawer(true)}
            className="flex flex-1 flex-col items-center gap-1 py-2.5 text-xs font-medium text-zinc-400"
          >
            <Menu className="h-6 w-6" />
            More
          </button>
        </div>
      </nav>
    </div>
  )
}
