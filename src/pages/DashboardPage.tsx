import {
  ClipboardList,
  ArrowRight,
  FileSpreadsheet,
  Package,
  ReceiptIndianRupee,
  Search,
  Ship,
  Store,
  Wallet,
  Warehouse,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Card, cx } from '../components/ui'
import { useAuth } from '../lib/auth'
import { formatDate, formatNumber, todayISO } from '../lib/format'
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

/** One big, easy-to-press button on the home screen. */
function Tile({
  to,
  icon: Icon,
  title,
  text,
  tone = 'plain',
  soon,
}: {
  to: string
  icon: LucideIcon
  title: string
  text: string
  tone?: 'red' | 'plain'
  soon?: boolean
}) {
  return (
    <Link
      to={to}
      className={cx(
        'group relative flex min-h-36 flex-col justify-between overflow-hidden rounded-3xl p-5 ring-1 transition-all active:scale-[0.98]',
        tone === 'red'
          ? 'bg-gradient-to-br from-brand-500 to-brand-800 text-white ring-brand-400/30 hover:brightness-110'
          : 'bg-zinc-900/80 ring-white/[0.07] hover:bg-zinc-800/80 hover:ring-white/15',
      )}
    >
      {tone === 'red' && <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/10 blur-2xl" />}
      <span
        className={cx(
          'flex h-12 w-12 items-center justify-center rounded-2xl',
          tone === 'red' ? 'bg-white/15' : 'bg-brand-500/15 text-brand-400',
        )}
      >
        <Icon className="h-6 w-6" />
      </span>
      <span className="relative mt-4 block">
        <span className="flex items-center gap-2 text-lg font-semibold">
          {title}
          {soon ? (
            <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-300">
              Soon
            </span>
          ) : (
            <ArrowRight className="h-4 w-4 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-70" />
          )}
        </span>
        <span className={cx('block text-sm', tone === 'red' ? 'text-white/75' : 'text-zinc-400')}>{text}</span>
      </span>
    </Link>
  )
}

interface PlaceTotal {
  location_id: string
  location_name: string
  kind: string
  products: number
  pieces: number
}

export default function DashboardPage() {
  const { profile, perms } = useAuth()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [places, setPlaces] = useState<PlaceTotal[] | null>(null)
  const [incoming, setIncoming] = useState<number | null>(null)

  useEffect(() => {
    if (!supabase || !perms.stock) return
    supabase.rpc('stock_summary').then(({ data }) => setPlaces((data as PlaceTotal[]) ?? []))
    if (perms.manage) {
      supabase
        .from('import_batches')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'incoming')
        .then(({ count }) => setIncoming(count ?? 0))
    }
  }, [perms.stock, perms.manage])

  if (!profile) return null
  const firstName = (profile.full_name || profile.login || '').split(' ')[0]

  function search(e: FormEvent) {
    e.preventDefault()
    if (q.trim()) navigate(`/price?q=${encodeURIComponent(q.trim())}`)
  }

  return (
    <div className="animate-fade-up">
      <p className="text-sm font-medium text-brand-400">
        {weekday()}, {formatDate(todayISO())}
      </p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
        {greeting()}, {firstName} 👋
      </h1>

      {/* Big search: type a model number */}
      <form onSubmit={search} className="relative mt-6">
        <Search className="pointer-events-none absolute left-5 top-1/2 h-6 w-6 -translate-y-1/2 text-zinc-500" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Type model number…"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          className="h-16 w-full rounded-2xl border-0 bg-zinc-900 pl-14 pr-28 text-lg text-white ring-1 ring-white/10 outline-none placeholder:text-zinc-500 focus:ring-2 focus:ring-brand-500"
        />
        <button
          type="submit"
          className="absolute right-2 top-2 bottom-2 rounded-xl bg-brand-500 px-5 font-semibold text-white hover:bg-brand-600"
        >
          Search
        </button>
      </form>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        <Tile to="/price" icon={Search} title="Check price" text="Landing, wholesale & shop prices" tone="red" />
        <Tile to="/sales" icon={ReceiptIndianRupee} title="Enter sale" text="Daily sales of each shop" soon />
        {perms.stock && <Tile to="/stock" icon={Warehouse} title="Stock" text="What is where" />}
        {perms.manage && <Tile to="/count" icon={ClipboardList} title="Count stock" text="Type what is in the shop now" />}
        {perms.manage && <Tile to="/import" icon={FileSpreadsheet} title="Import Excel" text="Shipments & stock lists" />}
        {perms.manage && (
          <Tile
            to="/shipments"
            icon={Ship}
            title="Shipments"
            text={incoming ? `${incoming} on the way` : 'Imports & goods on the way'}
          />
        )}
        {perms.manage && <Tile to="/products" icon={Package} title="Products" text="Edit any item & prices" />}
        {perms.profit && <Tile to="/reports" icon={Wallet} title="Today’s profit" text="Per shop, per day" soon />}
      </div>

      {perms.stock && places && places.length > 0 && (
        <Card className="mt-6">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
            <h2 className="font-semibold">Stock in each place</h2>
            <Link to="/stock" className="text-sm text-brand-400 hover:text-brand-300">
              Open stock →
            </Link>
          </div>
          <ul className="grid divide-y divide-white/[0.06] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-5">
            {places.map((p) => (
              <li key={p.location_id}>
                <Link to={`/stock?place=${p.location_id}`} className="flex items-center gap-3 px-5 py-4 hover:bg-white/[0.03]">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-300">
                    {p.kind === 'godown' ? <Warehouse className="h-5 w-5" /> : <Store className="h-5 w-5" />}
                  </span>
                  <span>
                    <span className="block font-medium">{p.location_name}</span>
                    <span className="tabular block text-sm text-zinc-400">
                      {formatNumber(p.pieces)} pcs · {formatNumber(p.products)} items
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
