import {
  ArrowRight,
  CheckCircle2,
  Circle,
  IndianRupee,
  Package,
  ReceiptIndianRupee,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Card, cx } from '../components/ui'
import { useAuth } from '../lib/auth'
import { formatDate, todayISO } from '../lib/format'
import { supabase } from '../lib/supabase'

function greeting() {
  const h = Number(
    new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()),
  )
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

function weekday() {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone: 'Asia/Kolkata' }).format(new Date())
}

function Stat({
  icon: Icon,
  label,
  value,
  note,
  highlight,
  wide,
}: {
  wide?: boolean
  icon: LucideIcon
  label: string
  value: string
  note: string
  highlight?: boolean
}) {
  return (
    <div
      className={cx(
        'relative overflow-hidden rounded-2xl p-4 ring-1 sm:p-5',
        highlight ? 'col-span-2 bg-ink text-white ring-ink xl:col-span-1' : 'bg-white ring-zinc-200/70',
        wide && 'col-span-2 xl:col-span-1',
      )}
    >
      {highlight && <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-brand-500/30 blur-2xl" />}
      <div className="relative flex items-center justify-between">
        <span className={cx('text-xs sm:text-sm', highlight ? 'text-zinc-300' : 'text-zinc-500')}>{label}</span>
        <span
          className={cx(
            'flex h-8 w-8 items-center justify-center rounded-xl sm:h-9 sm:w-9',
            highlight ? 'bg-brand-500 text-white' : 'bg-zinc-100 text-zinc-600',
          )}
        >
          <Icon className="h-[18px] w-[18px]" />
        </span>
      </div>
      <p className="tabular relative mt-3 text-2xl font-semibold tracking-tight sm:mt-4 sm:text-3xl">{value}</p>
      <p className={cx('relative mt-1 text-xs', highlight ? 'text-zinc-400' : 'text-zinc-400')}>{note}</p>
    </div>
  )
}

interface Step {
  done: boolean
  title: string
  text: string
  to?: string
  soon?: boolean
}

function Checklist({ steps }: { steps: Step[] }) {
  const done = steps.filter((s) => s.done).length
  return (
    <Card>
      <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-4">
        <div>
          <h2 className="font-semibold">Getting started</h2>
          <p className="text-sm text-zinc-500">
            {done} of {steps.length} done
          </p>
        </div>
        <div className="h-2 w-28 overflow-hidden rounded-full bg-zinc-100">
          <div className="h-full rounded-full bg-brand-500" style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
      </div>
      <ul className="divide-y divide-zinc-100">
        {steps.map((s) => {
          const inner = (
            <>
              {s.done ? (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
              ) : (
                <Circle className="h-5 w-5 shrink-0 text-zinc-300" />
              )}
              <span className="min-w-0 flex-1">
                <span className={cx('block text-sm font-medium', s.done ? 'text-zinc-400 line-through' : 'text-zinc-900')}>
                  {s.title}
                </span>
                <span className="block text-xs text-zinc-500">{s.text}</span>
              </span>
              {s.soon ? (
                <Badge>Soon</Badge>
              ) : (
                !s.done && s.to && <ArrowRight className="h-4 w-4 text-zinc-400 transition-transform group-hover:translate-x-0.5" />
              )}
            </>
          )
          return (
            <li key={s.title}>
              {s.to && !s.done && !s.soon ? (
                <Link to={s.to} className="group flex items-center gap-3 px-5 py-3.5 hover:bg-zinc-50">
                  {inner}
                </Link>
              ) : (
                <div className="flex items-center gap-3 px-5 py-3.5">{inner}</div>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

export default function DashboardPage() {
  const { profile } = useAuth()
  const [counts, setCounts] = useState<{ users: number; shops: number } | null>(null)
  const isManager = profile?.role === 'owner' || profile?.role === 'admin'

  useEffect(() => {
    if (!supabase || !isManager) return
    Promise.all([
      supabase.from('profiles').select('id', { count: 'exact', head: true }),
      supabase.from('locations').select('id', { count: 'exact', head: true }).eq('kind', 'shop'),
    ]).then(([u, l]) => setCounts({ users: u.count ?? 0, shops: l.count ?? 0 }))
  }, [isManager])

  if (!profile) return null
  const firstName = (profile.full_name || profile.login || '').split(' ')[0]

  const header = (
    <div className="mb-8">
      <p className="text-sm font-medium text-brand-600">
        {weekday()}, {formatDate(todayISO())}
      </p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
        {greeting()}, {firstName} 👋
      </h1>
    </div>
  )

  if (!isManager) {
    return (
      <div className="animate-fade-up">
        {header}
        <Card className="relative overflow-hidden p-6">
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-brand-100 blur-2xl" />
          <div className="relative">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-500 text-white">
              <ReceiptIndianRupee className="h-6 w-6" />
            </span>
            <h2 className="mt-4 text-lg font-semibold">Daily sales entry</h2>
            <p className="mt-1 text-sm text-zinc-500">
              Entering sales will be available here very soon.
            </p>
          </div>
        </Card>
      </div>
    )
  }

  const steps: Step[] = [
    { done: true, title: 'App online and database connected', text: 'Your website and Supabase are working.' },
    { done: true, title: 'Owner account', text: 'You are logged in as the owner.' },
    {
      done: (counts?.shops ?? 0) > 0,
      title: 'Add your shops',
      text: 'Mumbai shops and other locations — in Settings.',
      to: '/settings',
    },
    {
      done: (counts?.users ?? 0) > 1,
      title: 'Create logins for your team',
      text: 'Admins and staff — in Users & logins.',
      to: profile.role === 'owner' ? '/users' : undefined,
    },
    { done: false, title: 'Add vendors', text: 'Your suppliers in China.', soon: true },
    { done: false, title: 'Import your first vendor Excel', text: 'Products and prices, kept per lot.', soon: true },
    { done: false, title: 'Enter your first sale', text: 'Then see today’s profit here.', soon: true },
  ]

  return (
    <div className="animate-fade-up">
      {header}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Stat icon={Wallet} label="Today’s profit" value="₹ —" note="Shown once sales are entered" highlight />
        <Stat icon={IndianRupee} label="Today’s sales" value="₹ —" note="Shown once sales are entered" />
        <Stat icon={Package} label="Items sold today" value="—" note="Pieces and sets" />
        <Stat wide icon={TrendingUp} label="This month’s profit" value="₹ —" note="From the 1st till today" />
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Checklist steps={steps} />
        <Card className="p-5">
          <h2 className="font-semibold">What’s coming next</h2>
          <ol className="mt-4 space-y-3 text-sm">
            {['Vendors', 'Excel import', 'Products & lot prices', 'Daily sales entry', 'Profit reports & Excel export', 'Full backup'].map(
              (t, i) => (
                <li key={t} className="flex items-center gap-3">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-zinc-100 text-xs font-semibold text-zinc-600">
                    {i + 2}
                  </span>
                  {t}
                </li>
              ),
            )}
          </ol>
        </Card>
      </div>
    </div>
  )
}
